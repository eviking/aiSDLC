import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
process.env.DATA = fs.mkdtempSync("/tmp/aisdlc-");
process.env.DEMO_MS = "10";
const { init, tick } = await import("../worker.ts");
const { get, start, tx, uuid, config, decide } = await import("../store.ts");
const { plan, seed } = await import("../workflow.ts");
await init();
test("cycles rejected", () => {
  const d = structuredClone(seed);
  d.stages[0].dependsOn = ["publish"];
  assert.throws(() => plan(d));
});
for (const scenario of [
  "pass",
  "rework",
  "blocked",
  "checks",
  "conflict",
  "environment",
])
  test(scenario, async () => {
    const id = tx(() =>
      start(
        { task: "addition", scenario },
        "tester",
        uuid(),
        { demo: true, id: "fixture" },
        config("base"),
      ),
    ).id;
    for (let i = 0; i < 40; i++) {
      const r = get(id);
      if (r.status === "waiting_approval") {
        const g = r.gates.at(-1);
        assert.throws(() =>
          tx(() => decide(r, g, { digest: "bad" }, "tester")),
        );
        if (!r.sha) assert.equal(r.steps.length, 9);
        if (r.sha && scenario === "environment") {
          assert.equal(r.cycle, 0);
          assert.equal(r.environmentRetries.length, 1);
          assert.equal(r.environmentRetries[0].revision, r.sha);
          assert.equal(r.checks.attempt, 2);
          assert.equal(r.checks.pass, true);
          assert.equal(r.failure, null);
          assert.equal(
            r.steps.filter((x) => x.phase === "implement").length,
            1,
          );
        }
        if (g.questions.length) {
          assert.throws(
            () =>
              tx(() =>
                decide(
                  r,
                  g,
                  { digest: g.digest, outcome: "approve", reason: "  " },
                  "tester",
                ),
              ),
            /Accept or edit/,
          );
          assert.equal(get(id).status, "waiting_approval");
        }
        tx(() =>
          decide(
            r,
            g,
            {
              digest: g.digest,
              outcome: "approve",
              reason: "include negatives",
              answers: g.decisions?.map((x) => x.recommendation),
            },
            "tester",
          ),
        );
      } else if (r.status === "queued") await tick();
      else {
        assert.equal(
          r.status,
          scenario === "blocked" ? "needs_attention" : "succeeded",
          r.error,
        );
        assert.equal(
          r.cycle,
          scenario === "blocked"
            ? 2
            : ["checks", "rework"].includes(scenario)
              ? 1
              : 0,
        );
        return;
      }
    }
    assert.fail();
  });
test("user PRD → joined experts → code failure → one combined review packet → unanimous approval", async () => {
  const id = tx(() =>
    start(
      { task: "addition", scenario: "journey" },
      "author",
      uuid(),
      { demo: true, id: "fixture" },
      config("base"),
    ),
  ).id;
  for (let i = 0; i < 50; i++) {
    const r = get(id);
    if (r.status === "waiting_approval") {
      const g = r.gates.at(-1);
      if (r.sha) break;
      assert.equal(r.spec.contributions.length, 6);
      assert.ok(r.spec.prd.kmos[0].measurement);
      tx(() => decide(r, g, { digest: g.digest, outcome: "approve" }, "human"));
    } else if (r.status === "queued") await tick();
    else assert.fail(r.error || r.status);
  }
  const r = get(id),
    steps = (phase, cycle) =>
      r.steps.filter((s) => s.phase === phase && s.cycle === cycle);
  assert.equal(r.status, "waiting_approval");
  assert.equal(r.cycle, 2);
  const read = (id) =>
    JSON.parse(
      fs.readFileSync(
        process.env.DATA +
          "/objects/" +
          r.artifacts.find((a) => a.id === id).digest,
        "utf8",
      ),
    );
  for (const s of steps("refine", 0))
    assert.deepEqual(read(s.context).productBrief, r.productBrief);
  assert.equal(steps("verify", 0).length, 0);
  assert.equal(steps("diagnose", 0)[0].report.diagnosis.cause, "code");
  const feedback = r.artifacts
    .filter((a) => a.name === "feedback")
    .map((a) => read(a.id));
  assert.equal(feedback.length, 2);
  assert.match(feedback[0].reasons.join(" "), /sum.js/);
  assert.equal(feedback[1].reviews.length, 6);
  assert.equal(
    feedback[1].reviews.filter((x) => x.report.verdict !== "pass").length,
    2,
  );
  for (const cycle of [0, 1, 2]) {
    assert.equal(steps("plan", cycle).length, 1);
    assert.equal(steps("implement", cycle).length, 1);
    assert.ok(steps("write-tests", cycle)[0].report.tests.length);
    for (const name of [
      "technical-plan",
      "technical-debt",
      "change-set",
      "checks",
    ])
      assert.ok(r.artifacts.some((a) => a.cycle === cycle && a.name === name));
  }
  assert.ok(
    steps("verify", 1).every((s) => s.ended <= steps("plan", 2)[0].started),
  );
  assert.deepEqual(
    read(steps("implement", 2)[0].context).feedbackPacket,
    feedback[1],
  );
  assert.equal(steps("verify", 2).length, 6);
  assert.ok(
    steps("verify", 2).every(
      (s) =>
        s.report.subjectDigest === r.sha &&
        s.report.verdict === "pass" &&
        s.report.requirementChecks.length,
    ),
  );
  assert.equal(r.checks.results.length, 4);
  const { all } = await import("../store.ts");
  const events = all(
    "select body from events where run=? order by seq",
    id,
  ).map((row) => JSON.parse(row.body));
  assert.equal(
    events.filter(
      (e) => e.type === "handoff.sent" && e.payload.to === "implementation",
    ).length,
    2,
  );
  assert.equal(
    events.filter((e) => e.type === "handoff.received").length,
    r.steps.filter((s) => s.context).length,
  );
});
test("persistent environment failure stops after one clean retry", async () => {
  const id = tx(() =>
    start(
      { task: "addition", scenario: "persistent-environment" },
      "author",
      uuid(),
      { demo: true, id: "fixture" },
      config("base"),
    ),
  ).id;
  for (let i = 0; i < 18; i++) {
    const r = get(id);
    if (r.status === "waiting_approval") {
      const gate = r.gates.at(-1);
      tx(() =>
        decide(r, gate, { digest: gate.digest, outcome: "approve" }, "human"),
      );
    } else if (r.status === "queued") await tick();
    else break;
  }
  const r = get(id);
  assert.equal(r.status, "needs_attention");
  assert.match(r.error, /environment/);
  assert.equal(r.environmentRetries.length, 1);
  assert.equal(r.checks.attempt, 2);
  assert.equal(r.cycle, 0);
  assert.ok(!r.steps.some((s) => s.phase === "verify"));
});
test("Product groups multiple sources and cannot omit, reuse or duplicate issues", async () => {
  const { validateDeliverable } = await import("../delivery.ts");
  const c = { phase: "reconcile", openItems: [{ id: 1 }, { id: 2 }] };
  const review = (decisions) =>
    validateDeliverable(
      {
        decisions,
        requirements: [],
        questions: [],
        findings: [],
        verdict: "pass",
      },
      c,
    );
  const row = {
    topic: "Signed inputs",
    recommendation: "Accept both signs",
    rationale: "Credits and debits",
    sources: [1, 2],
  };
  review([row]);
  for (const sources of [[1], [1, 1], [1, 3]])
    assert.throws(() => review([{ ...row, sources }]));
  assert.throws(() =>
    review([
      { ...row, sources: [1] },
      { ...row, topic: "signed inputs?", sources: [2] },
    ]),
  );
});
