import { test } from "node:test";
import assert from "node:assert/strict";
import { blockers, plan, seed, validateReport } from "../workflow.ts";
test("disabled role, impossible gate and non-ancestor expression rejected", () => {
  for (const change of [
    (d) => (d.profiles[0].enabled = false),
    (d) => (d.stages[2].dependsOn = []),
    (d) => (d.stages[0].when = { stage: "checks", status: "succeeded" }),
  ]) {
    const d = structuredClone(seed);
    change(d);
    assert.throws(() => plan(d));
  }
});
test("thresholds, evidence, scoped exception and stale subjects", () => {
  const f = {
    id: "one",
    status: "open",
    severity: "high",
    evidenceRefs: [],
    summary: "risk",
  };
  const reports = [{ verdict: "pass", role: "security", findings: [f] }],
    policy = { threshold: "high" };
  const exceptions = [
    {
      role: "security",
      finding: "one",
      sha: "candidate",
      expires: "2099-01-01",
    },
  ];
  assert.match(blockers(reports, policy)[0], /unverified/);
  assert.equal(blockers(reports, policy, exceptions, "candidate").length, 0);
  assert.equal(blockers(reports, policy, exceptions, "other").length, 1);
  f.severity = "critical";
  assert.equal(blockers(reports, policy, exceptions, "candidate").length, 1);
  assert.throws(() =>
    validateReport({ subjectDigest: "wrong" }, { subjectDigest: "right" }),
  );
});
