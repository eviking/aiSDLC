import { requireDeliveryPlan, validateDeliverable } from "./delivery.ts";
import { Ajv } from "ajv";
import fs from "node:fs";
import YAML from "yaml";
const ajv = new Ajv({ allErrors: true });
export const schema = (name) =>
  JSON.parse(fs.readFileSync("schemas/" + name + ".json", "utf8"));
const valid = ajv.compile(schema("workflow")),
  report = ajv.compile<any>(schema("discipline-report-v1"));
export const seed = YAML.parse(fs.readFileSync("seed.yaml", "utf8"));
import { disciplines, instructions, standards } from "./disciplines.ts";
export function catalog(d) {
  return d.profiles.map((p) => ({
    model: "default",
    tools: p.role === "implementation" ? "workspace-write" : "read-only",
    timeout: d.defaults.agentTimeoutSeconds,
    inputSchema: "context-v1",
    outputSchema: "discipline-report-v1",
    ...p,
    baselineVersion: 1,
    instructions: instructions(p),
  }));
}
export function check(ok, msg = "Invalid input", status = 422) {
  if (!ok) throw Object.assign(Error(msg), { status });
}
export function plan(d) {
  check(valid(d), JSON.stringify(valid.errors));
  const profiles = catalog(d),
    pending = d.stages.filter((s) => s.enabled !== false),
    sorted = [],
    anc = new Map();
  for (const list of [profiles, d.stages])
    check(new Set(list.map((x) => x.id)).size === list.length, "Duplicate ID");
  for (const p of profiles)
    check(
      (Object.hasOwn(disciplines, p.role) ||
        d.profiles.find((x) => x.id === p.id).instructions?.trim()) &&
        (p.tools === "read-only" || p.role === "implementation"),
      "profiles." + p.id + " instructions or permissions",
    );
  while (pending.length) {
    const i = pending.findIndex((s) =>
      (s.dependsOn || []).every((k) => anc.has(k)),
    );
    check(
      i >= 0,
      "Cycle or disabled/missing dependency affecting " +
        pending.map((s) => s.id),
    );
    const s = pending.splice(i, 1)[0],
      a = sorted.filter((x) =>
        s.dependsOn?.some((k) => k === x.id || anc.get(k).includes(x)),
      );
    anc.set(s.id, a);
    const need = (ok) =>
      check(
        ok,
        "stages." + s.id + " invalid configuration or missing prerequisite",
      );
    const has = (kind, task?) =>
      a.some((x) => x.kind === kind && (!task || x.task === task) && !x.when);
    if (s.when)
      need(
        a.some((x) => x.id === s.when.stage) &&
          ["agent", "agentGroup", "deterministic"].includes(s.kind) &&
          !["implement", "release-readiness"].includes(s.task),
      );
    const members =
      s.kind === "agent"
        ? [s.profile]
        : s.kind === "agentGroup"
          ? s.profiles
          : [];
    need(
      members &&
        members.every((id) =>
          profiles.some((p) => p.id === id && p.enabled !== false),
        ),
    );
    if (!s.kind.startsWith("agent")) need(!s.task);
    if (s.kind.startsWith("agent")) {
      need(members.length && s.task);
      if (s.task === "implement")
        need(
          s.kind === "agent" &&
            a.some(
              (x) => x.kind === "humanGate" && x.subject === "specification",
            ) &&
            profiles.find((p) => p.id === s.profile).tools ===
              "workspace-write",
        );
      if (s.task === "verify") need(has("deterministic"));
      if (s.task === "release-readiness")
        need(s.kind === "agent" && has("policyGate"));
    }
    if (s.kind === "merge")
      need(has("agentGroup", "refine") || has("agent", "refine"));
    if (s.kind === "humanGate")
      need(
        s.requiredRole &&
          (s.subject === "specification"
            ? has("merge")
            : s.subject &&
              (d.schemaVersion === "2.0"
                ? has("policyGate")
                : has("agent", "release-readiness"))),
      );
    if (s.kind === "deterministic")
      need(s.taskSet && has("agent", "implement"));
    if (s.kind === "policyGate")
      need(
        s.policy &&
          (has("agentGroup", "verify") || has("agent", "verify")) &&
          (!s.onRework ||
            a.some((x) => x.task === "implement" && x.id === s.onRework)),
      );
    if (s.kind === "ci")
      need(
        s.provider &&
          s.operation &&
          (s.operation.startsWith("publish")
            ? has("deterministic")
            : a.some(
                (x) =>
                  x.kind === "humanGate" && x.subject === "candidate-revision",
              ) && a.some((x) => x.operation === "publish-draft-and-observe")),
      );
    sorted.push({ ...s, members });
  }
  for (const k of ["merge", "policyGate"])
    check(
      sorted.filter((s) => s.kind === k).length === 1,
      "Exactly one " + k + " required",
    );
  for (const subject of ["specification", "candidate-revision"])
    check(
      sorted.filter((s) => s.subject === subject).length === 1,
      "Exactly one " + subject + " approval required",
    );
  check(
    sorted.filter((s) => s.task === "implement").length === 1 &&
      sorted.some(
        (s) => s.kind === "humanGate" && s.subject === "candidate-revision",
      ),
    "Require one implementation and release gate",
  );
  if (d.schemaVersion === "2.0") {
    requireDeliveryPlan(sorted, profiles, anc);
    addProductReview(sorted);
    return sorted;
  }
  const roleOf = (id) => profiles.find((p) => p.id === id)?.role;
  const required = standards
    .filter((x) => x.role !== "release-engineering")
    .map((x) => x.role);
  for (const [kind, phase] of [
    ["merge", "refine"],
    ["policyGate", "verify"],
  ]) {
    const upstream = anc.get(sorted.find((s) => s.kind === kind).id);
    const participants = upstream
      .filter((s) => s.task === phase && !s.when)
      .flatMap((s) => s.members.map(roleOf));
    for (const role of required)
      check(
        participants.includes(role),
        phase + " requires independent " + role + " input",
      );
  }
  for (const s of sorted.filter((s) => s.task === "release-readiness"))
    check(
      roleOf(s.profile) === "release-engineering",
      "Release Engineering must assess readiness",
    );
  return sorted;
}
export function addProductReview(stages) {
  const index = stages.findIndex((s) => s.subject === "specification");
  const gate = stages[index];
  const profile = stages.find((s) => s.task === "prd").profile;
  let id = "product-review";
  while (stages.some((s) => s.id === id)) id += "-next";
  stages.splice(index, 0, {
    id,
    kind: "agent",
    task: "reconcile",
    profile,
    members: [profile],
    dependsOn: gate.dependsOn,
  });
  gate.dependsOn = [id];
}
export function validateReport(o, c) {
  check(
    report(o) &&
      o.subjectDigest === c.subjectDigest &&
      o.role === c.role &&
      o.phase === c.phase,
    "Malformed or stale report",
  );
  for (const f of o.findings)
    check(
      f.requirementRefs.every((id) =>
        [...o.requirements, ...(c.spec?.requirements || [])].some(
          (r) => r.id === id,
        ),
      ) && f.evidenceRefs.every((id) => c.evidence.includes(id)),
      "Unknown reference",
    );
  if (c.assigned?.length) {
    const rows = o.assessments || [];
    check(
      rows.length === c.assigned.length &&
        c.assigned.every((x) => rows.some((a) => a.id === x.id)),
      "Missing or duplicated standard assessment",
    );
    for (const a of rows) {
      check(
        a.rationale.trim() &&
          a.evidenceRefs.every((id) => c.evidence.includes(id)),
        "Invalid standard rationale or reference",
      );
      if (a.outcome === "pass")
        check(
          ["diff", "checks"].every((name) =>
            a.evidenceRefs.includes(c.evidenceMap[name]),
          ),
          "Pass requires candidate diff and checks",
        );
    }
  }
  if (c.delivery) validateDeliverable(o, c);
  return o;
}
export const levels = ["info", "low", "medium", "high", "critical"];
export function blockers(reports, policy, exceptions = [], sha = null) {
  return reports.flatMap((o) => [
    ...[...(o.assessments || []), ...(o.requirementChecks || [])]
      .filter((a) => a.outcome !== "pass")
      .map((a) => a.id + " " + a.outcome + " " + a.rationale),
    ...(["verify", "release-readiness", "implement"].includes(o.phase)
      ? o.questions || []
      : []),
    ...(o.verdict === "pass" ? [] : [o.role + " " + o.verdict]),
    ...o.findings
      .filter(
        (f) =>
          f.status === "open" &&
          !(
            f.severity !== "critical" &&
            exceptions.some(
              (e) =>
                e.sha === sha &&
                e.finding === f.id &&
                e.role === o.role &&
                Date.parse(e.expires) > Date.now(),
            )
          ) &&
          levels.indexOf(f.severity) >=
            Math.min(3, levels.indexOf(policy.threshold)),
      )
      .map(
        (f) =>
          f.id +
          " " +
          f.summary +
          (f.evidenceRefs.length ? "" : " (unverified)"),
      ),
  ]);
}
