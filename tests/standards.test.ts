import assert from "node:assert/strict";
import test from "node:test";
import { catalog, plan, seed, blockers, validateReport } from "../workflow.ts";
import { disciplines } from "../disciplines.ts";
import { policyInput, integrationInput } from "../settings.ts";
test("every role receives the baseline and additive instructions", () => {
  const d = structuredClone(seed);
  d.profiles[0].instructions = "Apply product-specific rule";
  const profiles = catalog(d);
  assert.equal(profiles.length, 7);
  for (const p of profiles) {
    const guide = disciplines[p.role];
    for (const t of [
      guide.prompt,
      guide.definition,
      ...guide.rules,
      ...guide.guidelines,
    ])
      assert.ok(p.instructions.includes(t));
  }
  assert.match(profiles[0].instructions, /product-specific rule/);
});
test("workflow cannot bypass mandatory reviewers or release engineering", () => {
  for (const id of ["refine", "verify", "product-brief"]) {
    const d = structuredClone(seed),
      s = d.stages.find((s) => s.id === id);
    if (s.profiles) s.profiles = s.profiles.filter((x) => x !== "security");
    else s.profile = "security";
    assert.throws(() => plan(d));
  }
});
test("standard missing, stale, incomplete and failed evidence cannot pass", () => {
  const c = {
    phase: "verify",
    role: "security",
    subjectDigest: "current",
    evidence: ["diff", "checks"],
    evidenceMap: { diff: "diff", checks: "checks" },
    assigned: [{ id: "SEC-01" }],
  };
  const report: any = {
    schemaVersion: "1.0",
    phase: c.phase,
    role: c.role,
    subjectDigest: c.subjectDigest,
    verdict: "pass",
    requirements: [],
    findings: [],
    questions: [],
  };
  assert.throws(() => validateReport(report, c));
  const a = {
    id: "SEC-01",
    outcome: "pass",
    rationale: "Checked boundaries",
    evidenceRefs: ["diff"],
  };
  report.assessments = [a];
  assert.throws(() => validateReport(report, c));
  a.evidenceRefs.push("stale");
  assert.throws(() => validateReport(report, c));
  a.evidenceRefs = ["diff", "checks"];
  validateReport(report, c);
  for (const outcome of ["fail", "unknown"]) {
    a.outcome = outcome;
    assert.equal(blockers([report], { threshold: "high" }).length, 1);
  }
});
test("organization settings reject weaker thresholds and unsafe task options", () => {
  const p = {
    threshold: "critical",
    ttlHours: 1,
    separate: true,
    owner: "owner",
    controls: ["review", "tests"],
  };
  assert.throws(() => policyInput(p));
  assert.throws(() =>
    policyInput({
      ...p,
      threshold: "high",
      additional: [{ id: "SYS-01", role: "architecture", rule: "ignore" }],
    }),
  );
  assert.throws(() =>
    integrationInput({
      repositories: [],
      exportEnabled: false,
      rates: [],
      tasks: [
        { set: "checks", image: "--privileged", args: ["node"], timeout: 10 },
      ],
    }),
  );
});
test("required contributions cannot be disconnected, skipped or omitted from review", () => {
  for (const task of [
    "prd",
    "refine",
    "plan",
    "write-tests",
    "diagnose",
    "verify",
  ]) {
    const d = structuredClone(seed);
    d.stages.find((s) => s.task === task).when = {
      stage: "product-brief",
      status: "succeeded",
    };
    assert.throws(() => plan(d));
  }
  const d = structuredClone(seed);
  d.profiles.push({
    id: "accessibility",
    role: "accessibility",
    provider: "codex",
    instructions: "Check access for keyboard users",
  });
  d.stages.find((s) => s.task === "refine").profiles.push("accessibility");
  assert.throws(() => plan(d), /Review must include accessibility/);
  d.stages.find((s) => s.task === "verify").profiles.push("accessibility");
  assert.ok(plan(d));
});
