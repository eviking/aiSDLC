// IMPLEMENTATION-003 / TEST-004, TEST-008. Replay browser observations offline.
import assert from "node:assert/strict";
import { refreshMeter } from "./graph-browser.mjs";

const snapshot = (seq) => ({
  id: "fixture",
  seq,
  steps: [
    { stepExecutionId: "exec-0", status: seq % 2 ? "running" : "retrying" },
  ],
});
const rendered = (seq) => ({
  seq,
  node: {},
  key: JSON.stringify(["fixture", "step", "exec-0"]),
  state: snapshot(seq).steps[0].status,
  color: seq % 2 ? "rgb(21, 87, 173)" : "rgb(104, 49, 170)",
});
const start = () => {
  const meter = refreshMeter();
  meter.notify(2);
  meter.receive(snapshot(2), 10);
  return meter;
};

const meter = start();
const first = rendered(2);
meter.receive(snapshot(2), 14);
assert.equal(meter.frame(2, first, 16), false);
assert.throws(() => meter.finish(1), /Missing render at 2/);
assert.equal(meter.frame(2, first, 32), true);
meter.notify(3);
meter.notify(4);
meter.receive(snapshot(4), 400, first.node);
const repeated = rendered(4);
for (const stale of [first, { ...first, seq: 4 }]) {
  assert.equal(meter.frame(4, stale, 410), false);
  assert.equal(meter.frame(4, stale, 430), false);
}
assert.equal(meter.frame(4, repeated, 440), false);
assert.equal(meter.frame(4, repeated, 456), true);
assert.deepEqual(meter.finish(3), {
  notifications: 3,
  received: 2,
  rendered: 2,
  duplicates: 1,
  coalesced: 1,
  samples: [22, 56],
});

for (const mismatch of [
  { seq: 1 },
  { key: '["other","step","exec-0"]' },
  { key: '["fixture","step","exec-1"]' },
  { state: "running" },
  { color: "rgb(21, 87, 173)" },
  { node: null },
]) {
  const delayed = start();
  const view = rendered(2);
  const wrong = { ...view, ...mismatch };
  assert.equal(delayed.frame(2, wrong, 15), false);
  assert.equal(delayed.frame(2, wrong, 31), false);
  assert.throws(() => delayed.finish(1), /Missing render at 2/);
  delayed.frame(2, view, 600);
  delayed.frame(2, view, 616);
  assert.deepEqual(delayed.finish(1).samples, [606]);
}

const dropped = start();
dropped.notify(3);
dropped.receive(snapshot(3), 210);
const last = rendered(3);
dropped.frame(3, last, 220);
dropped.frame(3, last, 236);
assert.throws(() => dropped.finish(2), /Missing render at 2/);
meter.notify(5);
assert.throws(() => meter.finish(4), /Incomplete delivery/);
meter.receive(snapshot(5), 700);
assert.throws(() => meter.finish(4), /Missing render at 5/);

// IMPLEMENTATION-005 / TEST-009. Invalid receipts remain fatal across paints.
const valid = snapshot(2);
for (const invalid of [
  null,
  { ...valid, steps: "PRIVATE-steps" },
  { ...valid, steps: [null, ...valid.steps] },
  { ...valid, steps: [{}] },
  { ...valid, steps: [{ stepExecutionId: "exec-0", status: "PRIVATE-state" }] },
  ...[1, 2.5, 3, "2", "PRIVATE-seq", Number.MAX_SAFE_INTEGER + 1].map(
    (seq) => ({ ...valid, seq }),
  ),
]) {
  for (const painted of [false, true]) {
    const check = start();
    const view = rendered(2);
    check.frame(2, view, 20);
    if (painted) check.frame(2, view, 36);
    assert.equal(check.receive(invalid, 50), undefined);
    assert.equal(check.frame(2, view, 66), true);
    assert.throws(() => check.finish(1), { message: "Invalid benchmark receipt" });
  }
}
