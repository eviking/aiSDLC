// TEST-002. Expected labels and sRGB values independent of the renderer.
import assert from "node:assert/strict";

export const palette = [
  ["not started", "475569"],
  ["running", "1557ad"],
  ["waiting for approval", "874600"],
  ["retrying", "6831aa"],
  ["succeeded", "126338"],
  ["failed", "ad182d"],
  ["skipped", "465879"],
  ["interrupted", "943900"],
  ["cancelled", "623a56"],
  ["changes requested", "9a2158"],
  ["sent to Product", "164c79"],
  ["plan reused", "156054"],
  ["approved", "10633f"],
  ["rejected", "a0182b"],
  ["expired", "8b390e"],
  ["superseded", "554582"],
  ["abstained", "58547b"],
  ["unavailable", "50545b"],
  ["unknown", "42464d"],
];
const cases = [
  ["running", 1],
  ["waiting_approval", 2],
  ["retrying", 3],
  ["succeeded", 4],
  ["failed", 5],
  ["skipped", 6],
  ["interrupted", 7],
  ["cancelled", 8],
  ["succeeded", 9],
  ["failed", 10],
  ["succeeded", 11],
  ["future_state", 18],
  ["succeeded", 12, "approve"],
  ["failed", 13, "reject"],
  ["failed", 14, "expired"],
  ["failed", 15, "superseded"],
  ["failed", 16, "abstain"],
  ["waiting_approval", 2, null],
];
export function presentation(run) {
  const stages = Array.from({ length: 5 }, (_, i) => ({
    id: "stage-" + i,
    dependsOn: i === 0 ? [] : i === 3 ? ["stage-1", "stage-2"] : ["stage-0"],
  }));
  const gates = [];
  const steps = cases.map(([status, token, outcome], i) => {
    const stage = stages[Math.floor(i / 5)].id;
    const stepExecutionId = "exec-" + i;
    if (outcome !== undefined)
      gates.push({
        id: "gate-" + i,
        role: "reviewer-" + i,
        stage,
        stepExecutionId,
        digest: "a".repeat(64),
        questions: [],
        expires: "2030-01-01T00:00:00Z",
        subject: "PRIVATE-subject-" + i + "!",
        ...(outcome ? { outcome, actor: "PRIVATE-actor-" + i + "!" } : {}),
      });
    return {
      stage,
      stepExecutionId,
      status,
      kind: outcome === undefined ? "agent" : "humanGate",
      role: i === 3 ? "role-" + "long".repeat(24) : "role-" + i,
      attempt: (i % 5) + 1,
      cycle: 0,
      ...(token === 10 ? { routedTo: "Product" } : {}),
      ...(token === 11 ? { reusedAt: 1 } : {}),
      report:
        i === 11
          ? undefined
          : {
              verdict: token === 9 ? "blocked" : "pass",
              findings: [{ summary: "PRIVATE-finding-" + i + "!" }],
              text: "PRIVATE-report-" + i + "!",
            },
    };
  });
  gates.unshift({ id: "independent", role: "reviewer", stage: "stage-3" });
  return { ...run, status: "waiting_approval", stages, steps, gates };
}
export const expected = [...cases.map(([, token]) => token), 17];
assert.deepEqual(new Set([0, ...expected]), new Set(palette.keys()));
