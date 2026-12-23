import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
process.env.DATA = fs.mkdtempSync("/tmp/projects-");
process.env.AUTH_MODE = "local";
const { analyze, projectWorkflow, repositoryName, configure } =
  await import("../projects.ts");
const { seed, plan } = await import("../workflow.ts");
const { config, set, tx, ensureProjectScope } = await import("../store.ts");
test("GitHub repository input stays on github.com", () => {
  for (const name of [
    "owner/repo",
    "https://github.com/owner/repo.git",
    "git@github.com:owner/repo.git",
  ])
    assert.equal(repositoryName(name), "owner/repo");
  for (const bad of [
    "https://evil.example/a/b",
    "https://github.com/owner/../repo",
    "file:///tmp/repo",
    "repo",
    "a/../b",
    "a/b?token=bad",
  ])
    assert.throws(() => repositoryName(bad));
});
test("project analysis suggests scoped specialist agents without running source or reading symlinks", () => {
  const dir = fs.mkdtempSync("/tmp/repo-");
  for (const [file, body] of Object.entries({
    "api/routes.ts": "",
    "migrations/v1.sql": "",
    "src/app.tsx": "",
    "tests/a.test.ts": "",
    "package.json":
      '{"dependencies":{"react":"1"},"scripts":{"test":"do not run"}}',
    ".github/workflows/test.yml": "jobs:\n  unit:\n    name: Unit tests\n",
  })) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), body);
  }
  fs.symlinkSync("/tmp", path.join(dir, "linked"));
  const info = analyze(dir);
  assert.equal(info.files, 6);
  assert.ok(info.stacks.includes("react"));
  assert.deepEqual(info.workflows, [
    { file: "test.yml", jobs: ["Unit tests"] },
  ]);
  const repo = { name: "org/project", id: 1, analysis: info };
  const d = projectWorkflow(seed, repo);
  const flow = plan(d);
  for (const role of ["frontend", "persistence", "platform", "api"]) {
    for (const stage of ["refine", "verify"])
      assert.ok(flow.find((s) => s.task === stage).members.includes(role));
  }
  assert.ok(
    d.profiles.every(
      (p) =>
        p.definitions.includes("org/project") &&
        p.instructions.includes("TypeScript"),
    ),
  );
  assert.ok(!seed.profiles.some((p) => p.id === "frontend"));
  const request = {
    workflow: "test.yml",
    required: ["Unit tests"],
    tasks: [info.runner],
    authorize: true,
  };
  assert.equal(configure(repo, request).draftOnly, false);
  assert.equal(configure(repo, { ...request, workflow: "" }).draftOnly, true);
  assert.throws(() => configure(repo, { ...request, authorize: false }));
  assert.throws(() => configure(repo, { ...request, required: [] }));
  assert.throws(() => configure(repo, { ...request, workflow: "unknown.yml" }));
});
test("project publishing and drafts are isolated by project ID", async (t) => {
  const { server } = await import("../api.ts");
  tx(() => {
    ensureProjectScope(101, "tester");
    ensureProjectScope(102, "tester");
    set("projects", [{ id: 101 }, { id: 102 }], "tester");
  });
  server.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await new Promise((resolve) => server.once("listening", resolve));
  const base =
    "http://127.0.0.1:" + server.address().port + "/api/v1/workflows";
  const d = structuredClone(seed);
  d.version = "99";
  d.profiles[0].instructions = "Only project one";
  const submit = async (action, revision) =>
    fetch(base + "/" + d.id + "/" + action + "?project=101", {
      method: action === "draft" ? "PUT" : "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ definition: d, revision }),
    });
  assert.equal((await submit("draft", 0)).status, 200);
  assert.equal(config("draft.102"), null);
  assert.equal((await submit("publish", 1)).status, 200);
  assert.equal(config("versions.101").at(-1).version, "99");
  assert.notEqual(config("versions.102").at(-1).version, "99");
  assert.notEqual(config("versions").at(-1).version, "99");
  assert.equal((await fetch(base + "?project=999")).status, 403);
});

test("publication pushes a delivery branch, reuses its draft and rejects base drift", async () => {
  const { ensurePullRequest } = await import("../github.ts");
  const { execFileSync } = await import("node:child_process");
  const cwd = fs.mkdtempSync("/tmp/branch-");
  const cmd = (...args) =>
    execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
  cmd("init", "-q", "-b", "main");
  cmd("init", "-q", "--bare", "remote.git");
  const commit = () =>
    cmd(
      "-c",
      "user.name=Fixture",
      "-c",
      "user.email=test@example.invalid",
      "commit",
      "--allow-empty",
      "-qm",
      "fixture",
    );
  commit();
  const baseSha = cmd("rev-parse", "HEAD");
  commit();
  const repo = { name: "test/example", branch: "main", id: 1234 },
    branch = "aisdlc/fixture";
  const git = {
    GIT_CONFIG_COUNT: "1",
    GIT_CONFIG_KEY_0: "url.file://" + cwd + "/remote.git.insteadOf",
    GIT_CONFIG_VALUE_0: "https://github.com/test/example.git",
  };
  let pull,
    created = 0,
    base = baseSha;
  const api = async (route, body) => {
    if (route === "/commits/main") return { sha: base };
    if (route.startsWith("/pulls?")) return pull ? [pull] : [];
    assert.equal(route, "/pulls");
    assert.equal(body.draft, true);
    assert.equal(body.head, branch);
    created++;
    return (pull = {
      id: 7,
      number: 7,
      draft: true,
      state: "open",
      head: { ref: branch, repo, sha: cmd("rev-parse", "HEAD") },
      base: { ref: "main", repo, sha: base },
    });
  };
  const publish = (previous?) =>
    ensurePullRequest(
      {
        repo,
        branch,
        sha: cmd("rev-parse", "HEAD"),
        baseSha,
        ready: false,
        previous,
        title: "Add feature",
        body: "details",
      },
      cwd,
      new AbortController().signal,
      { api, git },
    );
  assert.equal((await publish()).pull.prNumber, 7);
  assert.equal((await publish()).pull.prNumber, 7);
  const previous = pull.head.sha;
  commit();
  pull.head.sha = cmd("rev-parse", "HEAD");
  await publish(previous);
  assert.equal(
    cmd("--git-dir=remote.git", "rev-parse", "refs/heads/" + branch),
    pull.head.sha,
  );
  assert.equal(created, 1);
  base = "changed";
  await assert.rejects(publish(), /Base branch changed/);
});
