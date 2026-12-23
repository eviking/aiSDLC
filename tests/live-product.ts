import assert from "node:assert/strict";
import fs from "node:fs";
assert.equal(process.env.LIVE_SMOKE, "yes");
process.env.DATA = fs.mkdtempSync("/tmp/aisdlc-live-");
process.env.AUTH_MODE = "local";
const { init, tick } = await import("../worker.ts");
const { probe } = await import("../adapters.ts");
const { playground } = await import("../playground.ts");
const { get, start, tx, uuid, config } = await import("../store.ts");
await init();
await probe();
const r = tx(() =>
  start(
    { task: "Add support for multiplication of two numbers" },
    "tester",
    uuid(),
    playground,
    config("playgroundBase"),
  ),
);
await tick();
const after = get(r.id);
const step = after.steps[0];
console.log(
  after.status,
  step?.provider,
  step?.error,
  JSON.stringify(step?.report)?.slice(0, 650),
);
assert.equal(step.provider, "codex");
assert.equal(step.status, "succeeded");
assert.match(JSON.stringify(step.report), /multipl/i);
