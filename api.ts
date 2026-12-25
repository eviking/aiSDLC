import { inspectProject, projectWorkflow, configure } from "./projects.ts";
import {
  savedPlan,
  classify,
  recordObligations,
  escalate,
  planningConcerns,
} from "./governance.ts";
import { playground, demoTask } from "./playground.ts";
import http from "node:http";
import fs from "node:fs";
import YAML from "yaml";
import { createRemoteJWKSet, jwtVerify } from "jose";
import {
  root,
  uuid,
  now,
  json,
  hash,
  one,
  all,
  sql,
  tx,
  get,
  save,
  emit,
  artifact,
  localEnvironmentFailure,
  retryChecks,
  audit,
  config,
  set,
  start,
  ensureProjectScope,
  decide,
} from "./store.ts";
import { disciplines, standards } from "./disciplines.ts";
import { currentPolicy } from "./store.ts";
import { integrationInput, policyInput } from "./settings.ts";
import { addProductReview, plan, catalog, check } from "./workflow.ts";
import {
  providerIds,
  providerConfig,
  saveProvider,
  refreshProvider,
} from "./providers.ts";
import { providers } from "./adapters.ts";
import { github, webhook } from "./github.ts";
const env = process.env,
  local = env.AUTH_MODE === "local",
  defaultRepos = [
    {
      id: "sample",
      name: "Scripted walkthrough · signed addition only",
      demo: true,
      branch: "main",
    },
    ...JSON.parse(env.REPOSITORIES || "[]"),
  ];
tx(() => {
  for (const repo of config("repositories") ?? defaultRepos.slice(1))
    ensureProjectScope(repo.id, "bootstrap");
  if (local) ensureProjectScope(playground.id, "bootstrap");
});
const jwks = env.JWKS_URL && createRemoteJWKSet(new URL(env.JWKS_URL));
async function identity(req) {
  if (local) return "local-admin";
  check(
    jwks && req.headers.authorization?.startsWith("Bearer "),
    "OIDC bearer token required",
    401,
  );
  try {
    return (
      await jwtVerify(req.headers.authorization.slice(7), jwks, {
        issuer: env.OIDC_ISSUER,
        audience: env.OIDC_AUDIENCE,
        requiredClaims: ["exp", "sub"],
      })
    ).payload.sub;
  } catch {
    check(false, "Invalid token", 401);
  }
}
function permissions(actor: string) {
  const users = config("users"),
    user = users[actor],
    admin =
      local ||
      actor === env.ADMIN_SUB ||
      user?.roles?.includes("administrator");
  const can = (role) => admin || user?.roles?.includes(role),
    requireRole = (role) => check(can(role), "Requires " + role, 403),
    access = (repo) => admin || user?.repositories?.includes(repo.id);
  check(admin || user?.roles?.length, "Unauthorized", 403);
  return { users, can, requireRole, access, admin };
}
const parse = (s) => YAML.parse(s, { maxAliasCount: 10 });
export function metrics(runs) {
  const done = runs.filter((r) => r.completed),
    steps = runs.flatMap((r) => r.steps),
    agents = steps.filter((s) => s.sessionId),
    gates = runs.flatMap((r) => r.gates).filter((g) => g.at),
    links = runs.flatMap((r) => r.links);
  const assessed = runs.filter((r) =>
    r.steps.some((s) => s.phase === "policyGate"),
  );
  return {
    runs: runs.length,
    completed: done.length,
    leadSeconds: done.map(
      (r) => (Date.parse(r.completed) - Date.parse(r.created)) / 1000,
    ),
    approvalWaitSeconds: gates.map(
      (g) => (Date.parse(g.at) - Date.parse(g.created)) / 1000,
    ),
    firstPass: {
      passed: assessed.filter(
        (r) =>
          !r.cycle &&
          r.steps.some(
            (s) => s.phase === "policyGate" && s.status === "succeeded",
          ),
      ).length,
      assessed: assessed.length,
    },
    cost: {
      estimatedUSD: agents.reduce((v, s) => v + (s.estimatedUSD || 0), 0),
      estimated: agents.filter((s) => s.estimatedUSD != null).length,
      unknown: agents.filter((s) => s.estimatedUSD == null).length,
    },
    usage: agents.map(({ role, model, attempt, usage }) => ({
      role,
      model,
      attempt,
      usage: usage || null,
    })),
    findings: steps.flatMap(
      (s) =>
        s.report?.findings.map((f) => [s.role, f.severity, f.status]) || [],
    ),
    ciFailures: links.filter((l) => l.status === "failure").length,
    attribution: {
      confirmed: links.filter(
        (l) => l.commitSha && l.confidence === "confirmed",
      ).length,
      changes: links.filter((l) => l.commitSha).length,
    },
  };
}
const viewerAssets = new Map([
  ["/graph.js", "public/graph.js"],
  ["/run-live.js", "public/run-live.js"],
  ["/output.js", "public/output.js"],
  [
    "/vendor/highlight.js",
    "node_modules/@highlightjs/cdn-assets/es/highlight.min.js",
  ],
  [
    "/vendor/markdown.js",
    "node_modules/markdown-it/dist/browser/markdown-it.esm.min.mjs",
  ],
  ["/vendor/prettier.js", "node_modules/prettier/standalone.mjs"],
]);
for (const name of ["babel", "estree", "typescript", "postcss", "html", "yaml"])
  viewerAssets.set(
    "/vendor/" + name + ".js",
    "node_modules/prettier/plugins/" + name + ".mjs",
  );
export const server = http.createServer(async (req, res) => {
  const requestId = uuid(),
    method = req.method,
    post = method === "POST";
  res.setHeader("X-Request-Id", requestId);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; frame-ancestors 'none'; base-uri 'none'",
  );
  res.setHeader("Cache-Control", "no-store");
  function reply(data, status = 200) {
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(json(data));
  }
  try {
    const url = new URL(req.url, "http://localhost"),
      path = url.pathname,
      q = url.searchParams;
    if (viewerAssets.has(path)) {
      res.setHeader("Content-Type", "text/javascript; charset=utf-8");
      return res.end(fs.readFileSync(viewerAssets.get(path)));
    }
    if (path === "/favicon.ico") {
      res.writeHead(204);
      return res.end();
    }
    if (["/", "/app.js", "/app.css"].includes(path)) {
      res.setHeader(
        "Content-Type",
        path === "/"
          ? "text/html; charset=utf-8"
          : path.endsWith("js")
            ? "text/javascript"
            : "text/css",
      );
      return res.end(
        fs.readFileSync("public" + (path === "/" ? "/index.html" : path)),
      );
    }
    const healthy = Date.now() - config("heartbeat") < 10000;
    if (["/healthz", "/readyz"].includes(path))
      return reply(
        { worker: healthy },
        path === "/readyz" && !healthy ? 503 : 200,
      );
    check(path.startsWith("/api/v1/"), "Unknown path", 404);
    const [kind, id, action, sub] = path.slice(8).split("/");
    let raw = Buffer.alloc(0);
    for await (const bytes of req) {
      check(raw.length + bytes.length <= 2e6, "Body too large", 413);
      raw = Buffer.concat([raw, bytes]);
    }
    if (post && kind === "webhooks" && id === "github")
      return reply({
        accepted: webhook(
          req.headers["x-github-delivery"],
          req.headers["x-hub-signature-256"],
          raw,
        ),
      });
    if (local)
      check(
        ["localhost", "127.0.0.1", "[::1]"].includes(
          req.headers.host?.replace(/:\d+$/, ""),
        ),
        "Local host only",
        403,
      );
    if (method !== "GET")
      check(
        req.headers["content-type"] === "application/json" &&
          (!req.headers.origin ||
            new URL(req.headers.origin).host === req.headers.host),
        "JSON from same origin required",
        403,
      );
    const actor = await identity(req);
    const { users, can, requireRole, access, admin } = permissions(actor);
    const body = raw.length ? JSON.parse(raw.toString()) : {},
      key = req.headers["idempotency-key"];
    const limit = Math.min(500, Math.max(1, Number(q.get("limit") || 100))),
      offset = Math.max(0, Number(q.get("offset")));
    const page = (items) => items.slice(offset, offset + limit);
    const list = () =>
      all("select body from runs order by rowid desc")
        .map((x) => JSON.parse(x.body))
        .filter((r) => access(r.repo));
    const projects = config("projects") || [];
    const repos = [
      ...projects,
      defaultRepos[0],
      ...(config("repositories") ?? defaultRepos.slice(1)),
      ...(local ? [playground] : []),
    ];
    if (kind === "projects") {
      requireRole("administrator");
      check(post, "Use the repository connection form.");
      if (id === "inspect") {
        const scan = await inspectProject(body);
        const definition = projectWorkflow(config("versions").at(-1), scan);
        const ticket = uuid();
        tx(() =>
          set(
            "scan." + actor,
            { scan, ticket, definition, expires: Date.now() + 1800000 },
            actor,
          ),
        );
        return reply({ scan, ticket, profiles: definition.profiles });
      }
      check(id === "connect", "Unknown project operation");
      return tx(() => {
        const proposal = config("scan." + actor);
        check(
          proposal &&
            proposal.ticket === body.ticket &&
            proposal.expires > Date.now(),
          "Analysis expired. Scan the project again.",
          409,
        );
        const { scan, definition } = proposal,
          repo = configure(scan, body);
        const existing = config("projects") || [];
        check(
          !(config("repositories") ?? defaultRepos.slice(1)).some(
            (x) => x.id === repo.id,
          ),
          "Remove the manual installation entry for this repository first.",
        );
        const k = "versions." + repo.id,
          versions = config(k);
        if (!versions) set(k, [definition], actor);
        else if (body.regenerate) {
          check(
            !config("draft." + repo.id),
            "Publish the existing project draft before regenerating agents.",
            409,
          );
          set(
            "draft." + repo.id,
            {
              definition: { ...definition, version: "scan-" + Date.now() },
              revision: 1,
            },
            actor,
          );
        }
        set(
          "projects",
          [repo, ...existing.filter((p) => p.id !== repo.id)],
          actor,
        );
        set("scan." + actor, null, actor);
        return reply({ id: repo.id });
      });
    }
    const project = q.get("project");
    if (project)
      check(
        repos.some((p) => !p.demo && String(p.id) === project && access(p)),
        "Unknown project",
        403,
      );
    const suffix = project ? "." + project : "";
    const versions = config("versions" + suffix),
      draft = config("draft" + suffix);
    if (kind === "workflows") {
      if (method === "GET") {
        const d = draft?.definition || versions.at(-1);
        return reply({
          versions: page(versions),
          draft,
          yaml: YAML.stringify(d),
          profiles: catalog(versions.at(-1)),
          disciplines,
        });
      }
      requireRole("workflow-editor");
      const d = body.yaml
        ? parse(body.yaml)
        : body.definition || draft?.definition;
      check(d?.id && (!id || id === d.id), "Definition ID mismatch");
      if (action === "validate")
        return reply({
          definition: d,
          plan: plan(d),
          profiles: catalog(d),
          yaml: YAML.stringify(d),
          digest: hash(d),
        });
      return tx(() => {
        check(
          (config("draft" + suffix)?.revision || 0) === (body.revision || 0),
          "Draft changed",
          409,
        );
        if (action === "publish" && post) {
          plan(d);
          const current = config("versions" + suffix);
          check(
            !current.some((x) => x.id === d.id && x.version === d.version),
            "Version already published",
            409,
          );
          set("versions" + suffix, [...current, d], actor);
          set("draft" + suffix, null, actor);
          return reply({ digest: hash(d) });
        }
        check(
          (post && !id) || (method === "PUT" && action === "draft"),
          "Invalid method",
        );
        const v = { definition: d, revision: (body.revision || 0) + 1 };
        set("draft" + suffix, v, actor);
        reply(v);
      });
    }
    if (kind === "integrations") {
      requireRole("administrator");
      if (post)
        return tx(() => {
          const v = integrationInput(body);
          check(
            !v.repositories.some((x) => projects.some((p) => p.id === x.id)),
            "Duplicate connected repository",
          );
          check(
            (config("settingsVersion") || 0) === body.version,
            "Settings changed, reload before saving",
            409,
          );
          for (const repo of v.repositories) ensureProjectScope(repo.id, actor);
          for (const k of ["repositories", "taskSets", "exportEnabled"])
            set(k, v[k], actor);
          set("prices", { version: body.version + 1, models: v.models }, actor);
          set("settingsVersion", body.version + 1, actor);
          reply({ saved: true });
        });
      return reply({
        version: config("settingsVersion") || 0,
        repositories: repos.filter(
          (r) => !r.demo && !r.playground && !r.analysis,
        ),
        taskSets: config("taskSets") ?? JSON.parse(env.TASK_SETS || "{}"),
        prices: config("prices") ?? JSON.parse(env.PRICES || "null"),
        exportEnabled: config("exportEnabled") ?? !!env.EXPORT_ENABLED,
      });
    }
    if (kind === "model-providers") {
      requireRole("administrator");
      check(post && providerIds.includes(id), "Unknown provider", 404);
      return reply(
        action === "refresh"
          ? await refreshProvider(id, actor)
          : saveProvider(id, body, actor),
      );
    }
    if (kind === "providers") {
      const visible = repos.filter(access);
      if (post) {
        requireRole("administrator");
        const repo = visible.find((x) => x.id === body.repo);
        check(repo);
        if (!repo.demo && !repo.playground)
          await github(repo, new AbortController().signal);
        return reply({ connected: true });
      }
      return reply({
        actor,
        nativeNode: local && process.platform === "darwin",
        local,
        providers,
        connections: providerIds.map(providerConfig),
        repositories: visible,
        demoTask,
        worker: healthy,
        exportEnabled: config("exportEnabled") ?? !!env.EXPORT_ENABLED,
        policy: currentPolicy(),
        standards,
        admin,
      });
    }
    if (kind === "admin" || kind === "policies") {
      if (kind === "admin" || post) requireRole("administrator");
      if (post)
        return tx(() => {
          if (kind === "policies") {
            const previous = config("policy");
            check(
              body.version === previous.version,
              "Policy changed, reload before saving",
              409,
            );
            const policy = {
              ...policyInput(body),
              version: previous.version + 1,
            };
            set("policy." + policy.version, policy, actor);
            set("policy", policy, actor);
          } else {
            check(
              Number.isInteger(body.days) &&
                body.days >= 1 &&
                body.users &&
                typeof body.users === "object",
            );
            for (const [sub, entry] of Object.entries<any>(body.users))
              check(
                sub.trim() &&
                  Array.isArray(entry.roles) &&
                  entry.roles.every((r) => typeof r === "string" && r.trim()) &&
                  Array.isArray(entry.repositories),
                "Invalid user access",
              );
            set("days", body.days, actor);
            set("users", body.users, actor);
          }
          reply({ saved: true });
        });
      if (kind === "policies") return reply(currentPolicy());
      return reply({
        users,
        days: config("days"),
        worker: healthy,
        queue: one(
          "select count(*) n from runs where json_extract(body,'$.status')='queued'",
        ).n,
        leases: all("select id,lease from runs where owner is not null"),
        export: all("select tries,count(*) n from outbox group by tries"),
        deliveries: one("select count(*) n from deliveries").n,
        audit: all(
          "select * from audit order by n desc limit ? offset ?",
          limit,
          offset,
        ).map((a) => ({ ...a, record: JSON.parse(a.record) })),
      });
    }
    if (kind === "metrics") return reply(metrics(list()));
    if (kind === "approvals") {
      if (!id)
        return reply(
          page(
            list()
              .filter(
                (r) =>
                  r.status === "waiting_approval" && can(r.gates.at(-1).role),
              )
              .map((r) => ({ ...r.gates.at(-1), runId: r.id, task: r.task })),
          ),
        );
      check(post && ["decisions", "review"].includes(action));
      return tx(() => {
        const r = list().find((r) => r.gates.some((g) => g.id === id));
        check(r, "Unknown gate", 404);
        const g = r.gates.find((g) => g.id === id);
        requireRole(g.role);
        if (action === "review") {
          requireRole("run-operator");
          check(
            r.workflow.schemaVersion === "2.0" &&
              r.status === "waiting_approval" &&
              g === r.gates.at(-1) &&
              !g.outcome &&
              g.subject === "specification" &&
              !g.decisions &&
              g.digest === body.digest &&
              r.stages[r.index]?.subject === "specification",
            "Review unavailable or decision stale",
            409,
          );
          addProductReview(r.stages);
          g.outcome = "superseded";
          g.actor = actor;
          g.at = now();
          r.steps.at(-1).status = "skipped";
          r.status = "queued";
          audit(actor, "product.review.requested", id, g.digest, {
            runId: r.id,
          });
          emit(r, "product.review.requested", { gate: id, actor });
          save(r);
          return reply(r);
        }
        decide(r, g, body, actor);
        reply(r);
      });
    }
    if (kind === "runs" && post && (!id || action === "fork")) {
      requireRole("run-operator");
      const parent = id && get(id);
      if (id) check(parent && access(parent.repo), "Unknown parent", 404);
      const repo = repos.find((x) => x.id === (body.repo ?? parent?.repo.id));
      check(repo && access(repo), "Repository denied", 403);
      const input = parent
        ? {
            task: parent.task,
            workflow: parent.workflow.id,
            version: parent.workflow.version,
            ...body,
            parent: id,
          }
        : body;
      check(
        !repo.demo || input.task === demoTask,
        "This walkthrough only demonstrates signed addition. Select a live repository for custom tasks.",
      );
      const base = repo.playground
        ? config("playgroundBase")
        : repo.demo
          ? config("base")
          : (
              await (
                await github(repo, new AbortController().signal)
              ).api("/commits/" + encodeURIComponent(repo.branch))
            ).sha;
      check(base, "Start worker first", 503);
      return reply(
        tx(() => start(input, actor, key, repo, base)),
        201,
      );
    }
    if (kind === "runs" && !id)
      return reply(
        page(list()).map((r) => ({
          id: r.id,
          status: r.status,
          task: r.task,
          repo: r.repo,
          created: r.created,
          workflow: r.workflow.id,
          version: r.workflow.version,
          roles: r.profiles.map((p) => p.role),
          cycle: r.cycle,
          ci: r.ci,
          pull: r.pull,
          stage: r.stages[r.index],
          index: r.index,
          total: r.stages.length,
        })),
      );
    const session = kind === "agent-sessions" ? id : null;
    check(kind === "runs" || session, "Unknown route", 404);
    const r = get(
      session
        ? one(
            "select run from events where json_extract(body,'$.producer.sessionId')=?",
            id,
          )?.run || ""
        : id,
    );
    check(r && access(r.repo), "Unknown run", 404);
    if (!action)
      return reply({
        ...r,
        resumableObligations: savedPlan(r),
        retryChecks: localEnvironmentFailure(r),
      });
    if (action === "exceptions" && post) {
      requireRole("approver");
      return tx(() => {
        const current = get(id);
        check(
          current.status === "needs_attention" &&
            current.stages[current.index]?.kind === "policyGate" &&
            current.sha === body.sha,
          "Stale candidate",
          409,
        );
        check(
          body.owner?.trim() &&
            body.reason?.trim() &&
            Date.parse(body.expires) > Date.now() &&
            actor !== current.actor,
          "Independent approval, owner, reason and expiry required",
        );
        check(
          current.steps.some(
            (s) =>
              s.phase === "verify" &&
              s.cycle === current.cycle &&
              s.role === body.role &&
              s.report?.findings.some(
                (f) => f.id === body.finding && f.severity !== "critical",
              ),
          ),
          "Unknown or critical finding",
        );
        const exception = {
          id: uuid(),
          role: body.role,
          finding: body.finding,
          owner: body.owner,
          reason: body.reason,
          expires: body.expires,
          sha: body.sha,
          actor,
        };
        current.exceptions ??= [];
        current.exceptions.push(exception);
        current.status = "queued";
        delete current.error;
        audit(actor, "exception", id, null, exception);
        emit(current, "exception.approved", exception);
        save(current);
        reply(exception);
      });
    }
    if (action === "events" || action === "stream") {
      const rawCursor = req.headers["last-event-id"] ?? q.get("cursor") ?? "0";
      check(typeof rawCursor === "string" && /^\d+$/.test(rawCursor));
      let cursor = Number(rawCursor);
      check(Number.isSafeInteger(cursor) && cursor >= 0);
      check(cursor >= (r.removed || 0), "Resync from run snapshot", 410);
      const clauses = ["run=?", "seq>?"],
        args = [];
      for (const [field, value] of [
        ["producer.sessionId", session],
        ["producer.role", q.get("role")],
        ["type", q.get("type")],
      ])
        if (value) {
          clauses.push("json_extract(body,'$." + field + "')=?");
          args.push(value);
        }
      const read = () =>
        all(
          "select seq,body from events where " +
            clauses.join(" and ") +
            " order by seq limit ?",
          r.id,
          cursor,
          ...args,
          limit,
        );
      if (action === "events") {
        const rows = read();
        return reply({
          events: rows.map((e) => JSON.parse(e.body)),
          cursor: rows.at(-1)?.seq || cursor,
        });
      }
      res.writeHead(200, {
        "Content-Type": "text/event-stream",
        "X-Accel-Buffering": "no",
      });
      res.write(": connected\n\n");
      let ticks = 0;
      let checking = false;
      const timer = setInterval(async () => {
        if (checking || res.destroyed || res.writableEnded) return;
        checking = true;
        try {
          if (++ticks >= 240 || res.writableLength > 1e6) return res.end();
          if (!local) {
            if ((await identity(req)) !== actor || res.destroyed)
              return res.end();
            if (!permissions(actor).access(r.repo)) return res.end();
          }
          for (const e of read()) {
            cursor = e.seq;
            res.write("id: " + cursor + "\ndata: " + e.body + "\n\n");
          }
          if (ticks % 40 === 0) res.write(": heartbeat\n\n");
        } catch {
          res.end();
        } finally {
          checking = false;
        }
      }, 250);
      res.on("close", () => clearInterval(timer));
      return;
    }
    if (action === "artifacts") {
      if (!sub) return reply(page(r.artifacts));
      const a = r.artifacts.find((a) => a.id === sub);
      check(a && !r.removed, "Missing artifact", 404);
      const bytes = fs.readFileSync(root + "/objects/" + a.digest);
      check(hash(bytes.toString()) === a.digest, "Digest mismatch");
      tx(() => audit(actor, "download", a.id, null, a.digest));
      res.setHeader(
        "Content-Disposition",
        'attachment; filename="' + a.id + '.txt"',
      );
      res.setHeader("Content-Type", "text/plain");
      return res.end(bytes);
    }
    requireRole("run-operator");
    check(post && ["resume", "cancel"].includes(action), "Unknown action", 404);
    tx(() => {
      const current = get(id);
      if (action === "cancel") {
        check(
          ["queued", "running", "waiting_approval", "needs_attention"].includes(
            current.status,
          ),
          "Already terminal",
          409,
        );
        current.status = "cancelled";
        for (const s of current.steps)
          if (["running", "waiting_approval"].includes(s.status))
            s.status = "cancelled";
        sql("update runs set owner=null,lease=0 where id=?", id);
      } else {
        check(
          current.status === "needs_attention" &&
            !/budget/i.test(current.error),
          "Cannot resume",
          409,
        );
        const previous = current.steps.at(-1);
        if (localEnvironmentFailure(current))
          retryChecks(current, previous, actor);
        if (
          current.error === "Resolve plan concerns before proceeding" &&
          previous?.phase === "plan" &&
          previous.report
        ) {
          const items = savedPlan(current);
          current.risk ??= classify(current.repo, current.task);
          if (body.reuse)
            check(
              items && body.reuse === previous.stepExecutionId,
              "Saved plan is stale",
              409,
            );
          if (items && body.reuse === previous.stepExecutionId) {
            recordObligations(current, items, previous.output);
            current.technicalPlan = previous.report.technicalPlan;
            const ref = artifact(
              current,
              "technical-plan",
              current.technicalPlan,
            );
            previous.reusedAt = now();
            emit(current, "plan.reused", {
              original: previous.stepExecutionId,
              ref,
              actor,
              items,
            });
            audit(actor, "plan.reused", id, previous.stepExecutionId, items);
            current.index++;
          } else {
            escalate(
              current,
              previous,
              planningConcerns(previous.report, current.policy),
            );
            emit(current, "planning.escalated", {
              report: previous.output,
              actor,
            });
          }
        }
        current.status = "queued";
        delete current.error;
      }
      emit(current, "run." + current.status, { actor });
      audit(actor, action, id, r.status, current.status);
      save(current);
      reply(current);
    });
  } catch (e) {
    const code =
      e.status ||
      (e instanceof SyntaxError || e.name === "YAMLParseError" ? 400 : 500);
    reply(
      {
        error: {
          code,
          message: code === 500 ? "Internal error" : e.message,
          requestId,
        },
      },
      code,
    );
  }
});
if (import.meta.main)
  server.listen(Number(env.PORT || 8787), env.BIND || "127.0.0.1", () =>
    console.log("aiSDLC listening", server.address()),
  );
