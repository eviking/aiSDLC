import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
process.env.DATA = fs.mkdtempSync("/tmp/gov-");
process.env.DEMO_MS = "5";
const { init, tick } = await import("../worker.ts");
const { agents } = await import("../adapters.ts");
const { get, start, tx, uuid, config, decide } = await import("../store.ts");
const { classify, savedPlan } = await import("../governance.ts");
await init();
test("risk can increase but cannot be forced low", () => {
  assert.equal(
    classify({ playground: true }, "divide two numbers").level,
    "local",
  );
  assert.equal(
    classify({ playground: true }, "delete credentials").level,
    "elevated",
  );
  assert.equal(classify({}, "feature").level, "standard");
  assert.throws(() => classify({}, "change payments", "local"));
});
test("saved plan reuse requires explicit approval of release timing and no blocking technical issue", () => {
  const r = {
    repo: { playground: true },
    status: "needs_attention",
    error: "Resolve plan concerns before proceeding",
    index: 0,
    stages: [{ task: "plan" }],
    approved: {
      digest: "abc",
      resolution: "Record recovery owner before release",
    },
    steps: [
      {
        phase: "plan",
        status: "failed",
        report: {
          technicalPlan: "plan",
          subjectDigest: "abc",
          verdict: "pass",
          questions: ["Who will own recovery?"],
          findings: [
            {
              summary: "Name recovery owner before release",
              recommendedAction: "Document before adoption",
              status: "open",
              severity: "high",
              requirementRefs: ["REL-1"],
            },
          ],
        },
      },
    ],
  };
  assert.equal(savedPlan(r)?.length, 1);
  r.steps[0].report.questions.push("What should division by zero do?");
  assert.equal(savedPlan(r), undefined);
});
test("planning ambiguity goes through Product and approval once, human evidence waits for release", async (t) => {
  const original = agents.fake.start;
  let plans = 0;
  t.mock.method(agents.fake, "start", async (c, ...args) => {
    const report = await original(c, ...args);
    if (c.phase === "plan") {
      if (!plans++) report.questions = ["Should negative amounts be allowed?"];
      else {
        assert.match(c.approved.resolution, /original/);
        assert.match(c.approved.resolution, /signed values/);
        report.releaseObligations = [
          {
            category: "recovery",
            action: "Name recovery owner",
            requirementRefs: [c.spec.requirements[0].id],
          },
        ];
      }
    }
    return report;
  });
  const id = tx(() =>
    start(
      { task: "addition", scenario: "pass" },
      "author",
      uuid(),
      { demo: true, id: "fixture" },
      config("base"),
    ),
  ).id;
  for (let i = 0; i < 32; i++) {
    const r = get(id);
    if (r.status === "queued") {
      await tick();
      continue;
    }
    if (r.status === "succeeded") {
      assert.equal(plans, 2);
      assert.equal(r.steps.filter((s) => s.phase === "prd").length, 1);
      assert.equal(r.steps.filter((s) => s.phase === "implement").length, 1);
      assert.equal(r.gates.at(-1).evidence[0].revision, r.sha);
      return;
    }
    assert.equal(r.status, "waiting_approval", r.error);
    const g = r.gates.at(-1);
    const b = {
      outcome: "approve",
      digest: g.digest,
      reason: "original",
      answers: g.clarification ? ["Include signed values"] : [],
    };
    if (r.sha) {
      assert.ok(r.checks.pass);
      assert.equal(g.obligations.length, 1);
      assert.throws(
        () => tx(() => decide(r, g, b, "reviewer")),
        /owner and supporting/,
      );
      b.evidence = [{ owner: "test team", evidence: "restore report 42" }];
    }
    tx(() => decide(r, g, b, "reviewer"));
  }
  assert.fail("did not finish");
});
