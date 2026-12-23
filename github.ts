import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createHmac, timingSafeEqual, createSign } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import { check } from "./workflow.ts";
import { one, sql, tx, json, audit } from "./store.ts";
import { run } from "./adapters.ts";
export function webhook(id, sig, raw) {
  const secret = process.env.GH_WEBHOOK_SECRET;
  check(secret && id, "Webhook disabled", 403);
  const expected = Buffer.from(
      "sha256=" + createHmac("sha256", secret).update(raw).digest("hex"),
    ),
    actual = Buffer.from(sig || "");
  check(
    expected.length === actual.length && timingSafeEqual(expected, actual),
    "Invalid signature",
    403,
  );
  const b = JSON.parse(raw);
  return sql(
    "insert or ignore into deliveries values(?,?)",
    id,
    json({
      repository: b.repository?.id,
      sha: b.after || b.workflow_run?.head_sha || b.pull_request?.head?.sha,
      action: b.action,
      attempt: b.workflow_run?.run_attempt,
    }),
  ).changes;
}
export async function github(repo, signal, write = false) {
  check(
    /^[a-zA-Z0-9_-]+\/[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/.test(repo.name),
    "Invalid GitHub repository",
  );
  let auth: string;
  const desktop = repo.auth === "cli";
  if (desktop) {
    check(process.env.AUTH_MODE === "local", "GitHub CLI requires local mode");
    try {
      auth = (
        await promisify(execFile)(
          "gh",
          ["auth", "token", "--hostname", "github.com"],
          { signal, timeout: 10000 },
        )
      ).stdout.trim();
    } catch {
      throw Object.assign(
        Error("Sign in with gh auth login on the local host first."),
        { status: 422 },
      );
    }
    check(auth, "No GitHub sign-in found");
  } else {
    check(
      process.env.GH_APP_ID && process.env.GH_PRIVATE_KEY,
      "Set up the GitHub App or use a local GitHub CLI sign-in.",
    );
    const time = Math.floor(Date.now() / 1000),
      encode = (o) => Buffer.from(json(o)).toString("base64url");
    const token =
      encode({ alg: "RS256", typ: "JWT" }) +
      "." +
      encode({ iat: time - 60, exp: time + 480, iss: process.env.GH_APP_ID });
    auth =
      token +
      "." +
      createSign("RSA-SHA256")
        .update(token)
        .sign(process.env.GH_PRIVATE_KEY.replaceAll("\\n", "\n"), "base64url");
  }
  async function api(path, body?, method = body ? "POST" : "GET") {
    for (let i = 0; ; i++) {
      const res = await fetch(
        "https://api.github.com" +
          (path.startsWith("/app/") || path === "/graphql"
            ? path
            : "/repos/" + repo.name + path),
        {
          headers: {
            Authorization: "Bearer " + auth,
            Accept: "application/vnd.github+json",
          },
          method,
          body: json(body),
          signal: AbortSignal.any([signal, AbortSignal.timeout(18000)]),
          redirect: "error",
        },
      );
      if (
        method === "GET" &&
        i < 3 &&
        [429, 502, 503, 403].includes(res.status)
      ) {
        await wait(1000 * 2 ** i + Math.random() * 500, null, { signal });
        continue;
      }
      check(res.ok, "GitHub " + res.status + " " + path, 502);
      return res.status === 204 ? {} : res.json();
    }
  }
  if (!desktop) {
    const installation = await api("/app/installations/" + repo.installation);
    check(
      installation.account.login.toLowerCase() ===
        repo.name.split("/")[0].toLowerCase(),
      "Installation owner mismatch",
    );
    auth = (
      await api("/app/installations/" + repo.installation + "/access_tokens", {
        repository_ids: repo.id ? [repo.id] : undefined,
        repositories: repo.id ? undefined : [repo.name.split("/")[1]],
        permissions: {
          contents: write ? "write" : "read",
          pull_requests: write ? "write" : "read",
          actions: write && repo.dispatch ? "write" : "read",
          checks: "read",
        },
      })
    ).token;
  }
  const metadata = await api("");
  check(
    (!repo.id || metadata.id === repo.id) &&
      metadata.full_name.toLowerCase() === repo.name.toLowerCase(),
    "Repository mismatch",
  );
  if (write && desktop)
    check(
      metadata.permissions?.push,
      "The signed-in GitHub account needs push access",
    );

  return {
    api,
    metadata,
    git: {
      GIT_CONFIG_COUNT: "3",
      GIT_CONFIG_KEY_1: "http.followRedirects",
      GIT_CONFIG_VALUE_1: "false",
      GIT_CONFIG_KEY_2: "core.hooksPath",
      GIT_CONFIG_VALUE_2: "/dev/null",
      GIT_CONFIG_KEY_0: "http.https://github.com/.extraheader",
      GIT_CONFIG_VALUE_0:
        "Authorization: Basic " +
        Buffer.from("x-access-token:" + auth).toString("base64"),
    },
  };
}
export function correlate(runs, sha) {
  const matches = runs.filter(
    (x) =>
      x.head_sha === sha &&
      ["pull_request", "push", "workflow_dispatch"].includes(x.event),
  );
  check(matches.length <= 1, "Ambiguous Actions runs");
  return matches[0];
}
async function once(key, fn) {
  check(
    sql("insert or ignore into operations values(?,'pending',null)", key)
      .changes,
    "Uncertain operation. Reconcile in GitHub",
  );
  const result = await fn();
  tx(() => {
    sql(
      "update operations set status='done',data=? where k=?",
      json({ id: result.id }),
      key,
    );
    audit("worker", "github", key, null, result.id);
  });
  return result;
}
export async function ensurePullRequest(
  { repo, sha, baseSha, branch, previous, ready, title, body },
  dir,
  signal,
  { api, git },
) {
  check(
    /^aisdlc\/[a-zA-Z0-9_-]+$/.test(branch) && /^[0-9a-f]{40}$/.test(sha),
    "Invalid delivery revision or branch",
  );
  const owner = repo.name.split("/")[0];
  const base = await api("/commits/" + encodeURIComponent(repo.branch));
  check(
    base.sha === baseSha,
    "Base branch changed. Start a new run against the latest revision.",
  );
  const url = "https://github.com/" + repo.name + ".git";
  if (!ready) {
    const remote = await run(
      ["git", "ls-remote", url, "refs/heads/" + branch],
      dir,
      signal,
      git,
    );
    if (!remote.startsWith(sha)) {
      check(
        !remote || remote.startsWith(previous || "!"),
        "Unexpected remote revision",
      );
      await run(
        ["git", "push", url, sha + ":refs/heads/" + branch],
        dir,
        signal,
        git,
      );
    }
  }
  async function current() {
    const prs = await api(
      "/pulls?state=all&head=" + encodeURIComponent(owner + ":" + branch),
    );
    check(prs.length <= 1, "Ambiguous PR");
    return prs[0];
  }
  let pr = await current();
  if (!pr && !ready)
    pr = await once(repo.id + "/" + branch + "/draft", () =>
      api("/pulls", {
        title,
        head: branch,
        base: repo.branch,
        draft: true,
        body,
      }),
    );
  function verify(p) {
    check(
      p?.state === "open" &&
        p.head.repo?.id === repo.id &&
        p.head.sha === sha &&
        p.head.ref === branch &&
        p.base.ref === repo.branch &&
        p.base.repo?.id === repo.id &&
        p.base.sha === baseSha &&
        (ready || p.draft),
      "PR changed or closed",
    );
  }
  verify(pr);
  const pull = {
    prNumber: pr.number,
    repositoryId: repo.id,
    headSha: sha,
    url: "https://github.com/" + repo.name + "/pull/" + pr.number,
    draft: pr.draft,
  };
  return { pr, pull, current, verify };
}
export async function observe(r, dir, signal, send) {
  const { repo, sha } = r,
    branch = "aisdlc/" + r.id,
    ready = r.stages[r.index].operation.startsWith("mark"),
    { api, git } = await github(repo, signal, true);
  const key = r.id + "/" + sha;
  let { pr, pull, current, verify } = await ensurePullRequest(
    {
      repo,
      sha,
      baseSha: r.baseSha,
      branch,
      ready,
      previous: r.publishedSha || r.previous,
      title:
        r.task.trim().split(/\r?\n/)[0].slice(0, 150) || "Task " + r.taskId,
      body:
        "## Requested change\n" +
        r.task +
        "\n\n## Verification\nLocal checks passed before draft creation. See the latest branch checks and delivery history for subsequent revisions.\n\nDelivery run `" +
        r.id +
        "`.",
    },
    dir,
    signal,
    { api, git },
  );
  send("github.pull_request", pull);
  if (repo.draftOnly) {
    check(
      !ready,
      "Draft-only project. Configure hosted checks before marking ready.",
    );
    return { ...pull, status: "draft", testedSha: null };
  }
  if (repo.dispatch && !ready) {
    check(
      repo.dispatch.files.includes(repo.workflow) &&
        repo.dispatch.refs.includes(branch.split("/")[0] + "/*"),
      "Dispatch outside allowlist",
    );
    const op = key + "/dispatch";
    if (!one("select k from operations where k=?", op)) {
      await once(op, () =>
        api(
          "/actions/workflows/" +
            encodeURIComponent(repo.workflow) +
            "/dispatches",
          {
            ref: branch,
            inputs: { task_id: r.taskId },
            return_run_details: true,
          },
        ),
      );
    }
  }
  for (let i = 0; i < 60; i++) {
    const observed = (
      await api(
        "/actions/workflows/" +
          encodeURIComponent(repo.workflow) +
          "/runs?head_sha=" +
          sha,
      )
    ).workflow_runs;
    const a = correlate(
      observed.filter((x) =>
        repo.dispatch
          ? x.event === "workflow_dispatch" && x.head_branch === branch
          : x.event !== "workflow_dispatch",
      ),
      sha,
    );
    if (a) {
      const link = {
        ...pull,
        host: "github.com",
        repositoryId: repo.id,
        headSha: sha,
        baseSha: r.baseSha,
        prNumber: pr.number,
        mergeSha: pr.merge_commit_sha,
        actionsRunId: a.id,
        runAttempt: a.run_attempt,
        status: a.conclusion,
        confidence: "supported",
      };
      send("ci.status.changed", link);
      if (a.status === "completed") {
        const jobs = await api(
          "/actions/runs/" +
            a.id +
            "/attempts/" +
            a.run_attempt +
            "/jobs?per_page=100",
        );
        if (a.conclusion === "failure" && !ready)
          return {
            ...link,
            failedJobs: jobs.jobs
              .filter((j) => j.conclusion === "failure")
              .map((j) => ({
                id: j.id,
                name: j.name,
                steps: j.steps
                  ?.filter((s) => s.conclusion === "failure")
                  .map((s) => s.name),
              })),
          };
        const checks = await api(
          "/commits/" + sha + "/check-runs?per_page=100",
        );
        check(
          a.conclusion === "success" &&
            jobs.total_count === jobs.jobs.length &&
            jobs.jobs.length &&
            jobs.jobs.every((j) => j.conclusion === "success") &&
            repo.required.length &&
            repo.required.every((name) =>
              checks.check_runs.some(
                (c) =>
                  c.name === name &&
                  c.conclusion === "success" &&
                  jobs.jobs.some((j) => j.check_run_url === c.url),
              ),
            ),
          "Required checks failed or missing",
        );
        pr = await current();
        verify(pr);
        check(
          !ready ||
            (r.ci.actionsRunId === a.id && r.ci.runAttempt === a.run_attempt),
          "CI attempt changed since approval",
        );
        if (ready && pr.draft)
          await once(key + "/ready", async () => {
            const result = await api("/graphql", {
              query:
                "mutation($id:ID!){markPullRequestReadyForReview(input:{pullRequestId:$id}){pullRequest{id}}}",
              variables: { id: pr.node_id },
            });
            check(
              result.data?.markPullRequestReadyForReview,
              "Ready mutation failed",
            );
            return result.data.markPullRequestReadyForReview.pullRequest;
          });
        if (ready) {
          const p = await current();
          verify(p);
          check(!p.draft, "Still draft");
          link.draft = false;
          send("github.pull_request", { ...pull, draft: false });
        }
        return {
          ...link,
          testedSha: a.event === "push" ? sha : null,
          jobs: jobs.jobs.map((j) => j.id),
        };
      }
    }
    await wait(10000, null, { signal });
  }
  throw Error("Actions timeout");
}
