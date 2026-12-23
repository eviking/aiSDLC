import { classify, releaseEvidence, recordObligations } from "./governance.ts";
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import { bindProviders } from "./providers.ts";
import { seed, plan, check, catalog } from "./workflow.ts";
export const root = process.env.DATA || ".data",
  uuid = randomUUID,
  now = () => new Date().toISOString(),
  json = JSON.stringify;
fs.mkdirSync(root + "/objects", { recursive: true, mode: 0o700 });
export const db = new DatabaseSync(root + "/db", { timeout: 5000 });
const migration = fs.readFileSync("001.sql", "utf8");
for (let i = 0; ; i++) {
  try {
    db.exec(migration);
    break;
  } catch (e) {
    if (e.errcode !== 5 || i >= 20) throw e;
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
  }
}
export const one = (q, ...a): any => db.prepare(q).get(...a),
  all = (q, ...a): any[] => db.prepare(q).all(...a),
  sql = (q, ...a) => db.prepare(q).run(...a);
export function tx(fn) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const v = fn();
    db.exec("COMMIT");
    return v;
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}
export const hash = (v) =>
  createHash("sha256")
    .update(typeof v === "string" ? v : json(v))
    .digest("hex");
export function clean(s) {
  for (const [k, v] of Object.entries(process.env))
    if (/SECRET|TOKEN|PASSWORD|PRIVATE|API_KEY/.test(k) && v?.length > 5)
      s = s.replaceAll(v, "[masked]");
  return s.replace(
    /(?:gh[pousr]_|sk-|github_pat_)[\w-]+|(?:bearer |password=|token=)[\w.+/-]+/gi,
    "[masked]",
  );
}
export const config = (k) =>
  JSON.parse(one("select v from config where k=?", k)?.v || "null");
export function audit(actor, action, target, before, after) {
  const record = json({
    actor,
    action,
    target,
    beforeDigest: hash(before ?? null),
    afterDigest: hash(after ?? null),
    timestamp: now(),
    previous: one("select hash from audit order by n desc limit 1")?.hash,
  });
  sql("insert into audit(record,hash) values(?,?)", record, hash(record));
}
export function set(k, v, actor) {
  audit(actor, "configure", k, config(k), v);
  sql("insert or replace into config values(?,?)", k, json(v));
}
import { standards } from "./disciplines.ts";
export const currentPolicy = () => ({
  ...config("policy"),
  standards: [...standards, ...(config("policy").additional || [])],
});
export const initial = {
  threshold: "high",
  owner: "engineering",
  version: 1,
  ttlHours: 24,
  separate: false,
  controls: ["tests", "review", "ci"],
};
tx(() => {
  if (!config("versions")) {
    set("versions", [seed], "bootstrap");
    set("policy", initial, "bootstrap");
    set("users", {}, "bootstrap");
    set("days", 30, "bootstrap");
  } else if (
    !config("versions").some(
      (d) => d.id === seed.id && d.version === seed.version,
    )
  ) {
    set("versions", [...config("versions"), seed], "seed-upgrade");
  }
});
export function ensureProjectScope(id, actor) {
  const k = "versions." + id;
  if (!config(k)) set(k, [config("versions").at(-1)], actor);
}
export const get = (id) =>
  JSON.parse(one("select body from runs where id=?", id)?.body || "null");
export const save = (r) =>
  sql("update runs set body=? where id=?", json(r), r.id);
export function emit(r, type, payload = {}, producer = { kind: "controller" }) {
  const sequence = ++r.seq,
    eventId = uuid(),
    body = clean(
      json({
        schemaVersion: "1.0",
        runId: r.id,
        eventId,
        sequence,
        type,
        timestamp: now(),
        producer,
        payload,
        correlation: { taskId: r.taskId, repositoryId: r.repo.id },
        redaction: { applied: true, policyVersion: "1" },
      }),
    );
  sql("insert into events values(?,?,?)", r.id, sequence, body);
  if (config("exportEnabled") ?? process.env.EXPORT_ENABLED)
    sql("insert into outbox(id,body) values(?,?)", eventId, body);
}
export function artifact(r, name, value, producer = { kind: "controller" }) {
  const content = clean(typeof value === "string" ? value : json(value)),
    digest = hash(content),
    path = root + "/objects/" + digest;
  if (!fs.existsSync(path)) fs.writeFileSync(path, content, { mode: 0o600 });
  const a = {
    schemaVersion: "1.0",
    id: uuid(),
    name,
    digest,
    producer,
    cycle: r.cycle,
    revision: r.sha || r.baseSha,
    mediaType: typeof value === "string" ? "text/plain" : "application/json",
    classification: "internal",
  };
  r.artifacts.push(a);
  emit(r, "artifact.created", a, producer);
  return a.id;
}
export function start(input, actor, key, repo, baseSha) {
  check(typeof key === "string" && key.length, "Idempotency-Key required");
  const k = json([actor, key]),
    prior = one("select body from runs where actorKey=?", k);
  if (prior) {
    const old = JSON.parse(prior.body);
    check(old.request === hash(input), "Key reused", 409);
    return old;
  }
  const versions =
      (!repo.demo && config("versions." + repo.id)) || config("versions"),
    d = input.version
      ? versions.find(
          (x) => x.id === input.workflow && x.version === input.version,
        )
      : versions.at(-1);
  check(
    d && input.task?.trim() && input.task.length <= 8000,
    "Task and published workflow required",
  );
  const stages = plan(d);
  if (repo.analysis)
    check(
      d.schemaVersion === "2.0" &&
        stages.some((x) => x.operation === "publish-draft-and-observe"),
      "GitHub projects require a draft publication stage",
    );
  if (repo.playground)
    check(
      d.schemaVersion === "2.0",
      "Local calculator requires a delivery workflow",
    );
  if (!repo.demo)
    check(
      stages.every(
        (s) =>
          repo.playground ||
          s.kind !== "ci" ||
          repo.operations.includes(s.operation),
      ) &&
        d.profiles.every(
          (p) =>
            p.enabled === false || ["codex", "claude"].includes(p.provider),
        ) &&
        stages.at(-1).operation === "mark-ready-and-confirm",
      "Live workflow requires authorized CI and live model providers",
    );
  const r = {
    id: uuid(),
    taskId: uuid(),
    request: hash(input),
    task: clean(input.task),
    risk: classify(repo, input.task, input.risk),
    actor,
    repo,
    baseSha,
    scenario: repo.demo ? input.scenario : null,
    workflow: d,
    digest: hash(d),
    profiles: bindProviders(catalog(d), repo.demo),
    prices: config("prices") || JSON.parse(process.env.PRICES || "null"),
    taskSets: repo.tasks
      ? { [stages.find((s) => s.kind === "deterministic").taskSet]: repo.tasks }
      : repo.demo
        ? {}
        : config("taskSets") || undefined,
    stages,
    policy: repo.playground
      ? {
          ...currentPolicy(),
          controls: currentPolicy().controls.filter((x) => x !== "ci"),
        }
      : currentPolicy(),
    created: now(),
    status: "queued",
    seq: 0,
    cycle: 0,
    index: 0,
    steps: [],
    artifacts: [],
    gates: [],
    links: [],
    parent: input.parent,
  };
  if (r.risk.level === "elevated")
    recordObligations(
      r,
      [
        {
          category: "risk",
          action:
            "Identify the risk owner and cite the independent assessment, negative tests and recovery evidence for this revision.",
          requirementRefs: [],
        },
      ],
      "risk",
    );
  sql("insert into runs(id,body,actorKey) values(?,?,?)", r.id, json(r), k);
  emit(r, "run.queued");
  save(r);
  audit(actor, "start", r.id, null, r.digest);
  return r;
}
export function localEnvironmentFailure(r, step = r.steps.at(-1)) {
  const o = step?.report;
  return Boolean(
    r.sha &&
    step?.phase === "diagnose" &&
    r.stages[r.index]?.task === "diagnose" &&
    step.cycle === r.cycle &&
    o?.diagnosis?.cause === "environment" &&
    o.subjectDigest === r.sha &&
    o.verdict === "pass" &&
    !o.questions.length &&
    r.failure?.revision === r.sha &&
    r.checks?.sha === r.sha &&
    r.checks.pass === false,
  );
}
export function retryChecks(r, step, actor) {
  check(
    localEnvironmentFailure(r, step),
    "Test diagnosis or revision changed",
    409,
  );
  const index = r.stages.findIndex((s) => s.kind === "deterministic");
  check(index >= 0 && index < r.index, "Missing local test stage");
  const entry = {
    revision: r.sha,
    cycle: r.cycle,
    actor,
    diagnosis: step.output,
    at: now(),
  };
  r.environmentRetries ??= [];
  r.environmentRetries.push(entry);
  step.routedTo = "Local test runner";
  r.index = index;
  r.status = "queued";
  delete r.error;
  emit(r, "tests.environment.retry", entry);
}
export function rewind(r, reasons) {
  emit(r, "rework.requested", { reasons, sha: r.sha });
  if (r.cycle >= r.workflow.defaults.maxReworkCycles) {
    r.status = "needs_attention";
    r.error = "Rework budget exhausted";
    emit(r, "budget.exceeded");
    return;
  }
  r.reasons = reasons;
  r.feedback = {
    revision: r.sha,
    cycle: r.cycle,
    reasons,
    source: r.stages[r.index]?.id,
    checks: r.checks,
    diagnosis: r.steps.findLast(
      (s) => s.cycle === r.cycle && s.report?.diagnosis,
    )?.report.diagnosis,
    reviews: r.steps
      .filter(
        (s) =>
          s.phase === "verify" &&
          s.cycle === r.cycle &&
          s.status === "succeeded",
      )
      .map((s) => ({ member: s.member, report: s.report })),
  };
  if (r.workflow.schemaVersion === "2.0") {
    const packet = artifact(r, "feedback", r.feedback);
    emit(r, "handoff.sent", {
      from: r.feedback.source,
      to: "implementation",
      artifact: packet,
      cycle: r.cycle,
      reasons,
    });
  }
  if (r.ci?.headSha) r.publishedSha = r.ci.headSha;
  r.technicalPlan = null;
  r.implementation = null;
  r.testBundle = null;
  r.failure = null;
  r.previous = r.sha;
  r.cycle++;
  r.index = r.stages.findIndex(
    (x) =>
      x.task === (r.workflow.schemaVersion === "2.0" ? "plan" : "implement"),
  );
  r.sha = null;
  r.checks = null;
  r.ci = null;
  r.diff = null;
  r.status = "queued";
}
export function decide(r, g, b, user) {
  check(
    r.status === "waiting_approval" &&
      g === r.gates.at(-1) &&
      !g.outcome &&
      b.digest === g.digest &&
      Date.parse(g.expires) > Date.now(),
    "Stale approval",
    409,
  );
  check(
    !r.policy.separate || r.actor !== user,
    "Independent approver required",
    403,
  );
  check(
    ["approve", "reject", "changes", "abstain"].includes(b.outcome) &&
      (["approve", "abstain"].includes(b.outcome) || b.reason?.trim()),
    "Decision and reason required",
  );
  let responses;
  if (b.outcome === "approve" && g.decisions?.length) {
    check(
      Array.isArray(b.answers) &&
        b.answers.length === g.decisions.length &&
        g.decisions.every(
          (_, i) => typeof b.answers[i] === "string" && b.answers[i].trim(),
        ),
      "Accept or edit every Product recommendation before approving.",
    );
    responses = g.decisions.map((d, i) => ({
      topic: d.topic,
      answer: clean(b.answers[i].trim()),
      edited: b.answers[i].trim() !== d.recommendation.trim(),
    }));
  } else if (b.outcome === "approve" && g.questions.length)
    check(
      typeof b.reason === "string" && b.reason.trim(),
      "Enter a resolution covering the open items before approving.",
    );
  const decision = {
    actor: user,
    outcome: b.outcome,
    responses,
    evidence:
      b.outcome === "approve"
        ? releaseEvidence(g, b.evidence, clean)
        : undefined,
    reason: [
      responses?.map((x) => x.topic + " — " + x.answer).join("\n"),
      clean(b.reason || ""),
    ]
      .filter(Boolean)
      .join("\n"),
    at: now(),
  };
  audit(user, b.outcome, g.id, g.digest, decision);
  emit(r, "approval.decided", { ...decision, id: g.id });
  if (b.outcome !== "abstain") {
    Object.assign(g, decision);
    r.steps.at(-1).status = b.outcome === "approve" ? "succeeded" : "failed";
    if (b.outcome === "changes" && r.sha) rewind(r, [decision.reason]);
    else if (b.outcome === "approve") {
      r.index++;
      r.status = "queued";
      if (!r.sha)
        r.approved = {
          digest: g.digest,
          resolution: [
            g.clarification ? r.approved.resolution : "",
            decision.reason,
          ]
            .filter(Boolean)
            .join("\n"),
          responses: [
            ...(g.clarification ? r.approved.responses || [] : []),
            ...(responses || []),
          ],
        };
    } else r.status = "failed";
  }
  save(r);
}
