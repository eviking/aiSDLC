// TEST-001..004,006. Historical fork/join, retries, legacy gates and live recovery.
import assert from "node:assert/strict";
import fs from "node:fs";
import { colors, project, graphHTML, nodeDetail } from "../public/graph.js";
import { watchRun } from "../public/run-live.js";
const esc = (x) =>
  String(x)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll('"', "&quot;");
const step = (id, status, stage = "left", attempt = 1) => ({
  stepExecutionId: id,
  stage,
  status,
  attempt,
  cycle: 0,
  role: "agent",
  report: { verdict: "pass", findings: [], text: "SECRET-" + id },
});
const stage = (id, ...dependsOn) => ({ id, dependsOn });
const run = {
  id: "past",
  workflow: { version: "1.0" },
  index: 3,
  seq: 5,
  status: "waiting_approval",
  stages: [
    stage("root"),
    stage("left", "root"),
    stage("right", "root"),
    stage("join", "left", "right"),
    stage("later", "missing"),
  ],
  steps: [
    step("a", "failed"),
    step("b", "succeeded", "left", 2),
    step("c", "interrupted", "right"),
    step("d", "waiting_approval", "join"),
  ],
  gates: [
    {
      id: "one",
      role: "reviewer",
      subject: "SECRET-design",
      stepExecutionId: "d",
    },
    { id: "two", subject: "SECRET-release", outcome: "approve" },
  ],
  artifacts: [
    { id: "doc", name: "SECRET-file", producer: { stepExecutionId: "a" } },
    { id: "other", runId: "foreign", producer: { stepExecutionId: "a" } },
  ],
};
const original = structuredClone(run);
const model = project(run);
assert.deepEqual(project(structuredClone(run)), model);
assert.deepEqual(
  model.rows.map((r) => r.parents),
  [[], ["root"], ["root"], ["left", "right"], [], []],
);
assert(model.rows[3].current && model.rows[4].missing);
assert.deepEqual(
  [...model.nodes.keys()].map(JSON.parse),
  ["a", "b", "c", "d", "two"].map((id) => [
    "past",
    id === "two" ? "gate" : "step",
    id,
  ]),
);
const nodes = [...model.nodes.values()];
assert.deepEqual(
  nodes.map((n) => n.state),
  ["failed", "succeeded", "interrupted", "waiting for approval", "approved"],
);
assert.equal(nodes[3].gate.id, "one");
assert.deepEqual(
  nodes[0].files.map((a) => a.id),
  ["doc"],
);
for (const n of nodes) {
  const detail = nodeDetail(n, esc);
  if (n.step) assert(detail.includes("SECRET-" + n.step.stepExecutionId));
  if (n.gate) assert(detail.includes(n.gate.subject));
  if (n !== nodes[0]) assert.doesNotMatch(detail, /SECRET-file/);
}
const html = graphHTML(run, model, esc);
assert.doesNotMatch(html, /SECRET/);
assert.equal(html.match(/data-node=/g).length, 5);
assert.match(html, /Workflow · 1.0/);
assert.match(html, /reviewer/);
assert.deepEqual(run, original);
const queued = { ...run, status: "queued", steps: [], gates: [] };
assert.match(graphHTML(queued, project(queued), esc), /No executions recorded/);
const hostile = {
  ...run,
  steps: [
    step("x", "constructor"),
    step("y", "failed"),
    step("y", "running"),
    { ...step("z", "running"), runId: "foreign" },
  ],
  stages: [stage('<img src=x onerror="alert()">')],
  gates: [{ id: "g", stepExecutionId: "y", subject: "javascript:evil" }],
};
const bad = project(hostile);
assert.equal(bad.nodes.size, 2);
assert([...bad.nodes.values()][1].ambiguous);
assert.doesNotMatch(graphHTML(hostile, bad, esc), /<img|javascript:|href=/);
const css = fs.readFileSync("public/app.css", "utf8");
for (const state of [
  "not started",
  "running",
  "waiting for approval",
  "retrying",
  "succeeded",
  "failed",
  "skipped",
  "interrupted",
  "cancelled",
  "changes requested",
  "sent to Product",
  "unknown",
]) {
  const snapshot = {
    ...queued,
    steps: [step("x", state === "unknown" ? "future" : state)],
  };
  const view = project(snapshot);
  assert.equal([...view.nodes.values()][0].state, state);
  const i = Object.keys(colors).indexOf(state);
  assert(css.includes(".gs" + i + " {\n  background: " + colors[state]));
  assert(
    graphHTML(snapshot, view, esc).split("gs" + i + '">' + state + "</span>")
      .length >= 3,
  );
  const [r, g, b] = colors[state]
    .slice(1)
    .match(/../g)
    .map((h) => parseInt(h, 16) / 255)
    .map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
  assert(1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05) >= 4.5);
}
const large = {
  ...run,
  stages: Array.from({ length: 100 }, (_, i) => stage(String(i))),
  steps: Array.from({ length: 1001 }, (_, i) =>
    step(String(i), "running", String(i % 100)),
  ),
  gates: Array.from({ length: 100 }, (_, i) => ({
    id: "g" + i,
    stepExecutionId: String(i),
  })),
};
assert.equal(
  graphHTML(large, project(large), esc).match(/data-node=/g).length,
  1001,
);
const flush = () => new Promise((resolve) => setImmediate(resolve));
const requests = [],
  seen = [],
  received = [],
  sources = [];
const opts = {
  read: (path) =>
    new Promise((resolve, reject) => requests.push({ path, resolve, reject })),
  stream: (path) => {
    const s = {
      path,
      close() {
        this.closed = true;
      },
    };
    sources.push(s);
    return s;
  },
  apply: (r) => seen.push(r.seq),
  append: (e) => received.push(e.sequence),
  delayed: () => seen.push("delay"),
  denied: () => seen.push("deny"),
};
const live = watchRun("past", opts);
live.refresh();
requests.shift().resolve(run);
await flush();
const event = (i) =>
  sources[0].onmessage({
    data: JSON.stringify({ sequence: i, runId: "past" }),
  });
event(6);
event(6);
event(7);
event(8);
assert.equal(requests.length, 1);
requests.shift().resolve({ ...run, seq: 6 });
await flush();
assert.equal(requests.length, 1);
requests.shift().resolve({ ...run, seq: 8 });
await flush();
assert.deepEqual(received, [6, 7, 8]);
live.refresh();
requests.shift().resolve(run);
await flush();
assert.deepEqual(seen, [5, 6, 8]);
sources[0].onerror();
requests.shift().resolve({ ...run, seq: 9 });
await flush();
assert(sources[0].closed);
live.refresh();
live.failure({ status: 403 });
requests.shift().resolve({ ...run, seq: 10 });
await flush();
event(11);
assert.deepEqual(seen, [5, 6, 8, "delay", 9, "deny"]);
const old = watchRun("past", opts);
old.refresh();
old.close();
requests.shift().resolve(run);
await flush();
assert.equal(seen.at(-1), "deny");
const timers = new Map();
const saved = [globalThis.setInterval, globalThis.clearInterval];
globalThis.setInterval = (fn, ms) => {
  assert(!timers.has(ms), "duplicate subscription");
  timers.set(ms, fn);
  return ms;
};
globalThis.clearInterval = (ms) => timers.delete(ms);
try {
  const poll = watchRun("past", { ...opts, stream: null });
  poll.refresh();
  requests.shift().resolve(run);
  await flush();
  timers.get(1000)();
  requests.shift().reject({ status: 410 });
  await flush();
  requests.shift().resolve({ ...run, removed: 5, steps: [] });
  await flush();
  timers.get(1000)();
  assert.match(requests[0].path, /cursor=5$/);
  requests.shift().reject({ status: 404 });
  await flush();
  assert.equal(timers.size, 0);
  assert.deepEqual(seen.slice(-4), [5, "delay", 5, "deny"]);
  // TEST-009. Expiry must consume a post-expiry authorized snapshot.
  for (const scenario of [
    "ordinary",
    "repeated",
    "zero",
    "overlap",
    "retry",
    "close",
    "deny",
    "fallback",
  ]) {
    let visible;
    const watcher = watchRun("past", {
      ...opts,
      apply(snapshot) {
        visible = snapshot;
        opts.apply(snapshot);
      },
      stream: scenario === "fallback" ? opts.stream : null,
    });
    const accept = async (seq, extra = {}) => {
      assert.equal(requests.length, 1);
      assert.equal(requests[0].path, "runs/past");
      requests.shift().resolve({ ...run, seq, ...extra });
      await flush();
    };
    watcher.refresh();
    await accept(scenario === "zero" ? 0 : 3);
    if (scenario === "fallback") {
      sources.at(-1).onerror();
      assert(sources.at(-1).closed);
      await accept(3);
    }
    const expire = async (cursor) => {
      assert.equal(timers.size, 2);
      const tick = timers.get(1000)();
      assert.equal(requests[0].path, "runs/past/events?cursor=" + cursor);
      if (scenario === "overlap") {
        watcher.refresh();
        watcher.refresh();
      }
      requests.shift().reject({ status: 410 });
      await tick;
      assert.equal(seen.at(-1), "delay");
      if (scenario === "overlap") {
        await accept(cursor || 6);
        assert.equal(seen.at(-1), "delay");
      }
      assert.equal(timers.size, 0);
      assert.equal(requests.length, 1);
    };
    await expire(0);
    if (scenario === "zero") {
      requests.shift().reject({ status: 410 });
      await flush();
      assert.equal(requests.length, 0, "detail expiry must not recurse");
      watcher.refresh();
      await accept(0);
      assert.equal(seen.at(-1), "delay");
      assert.equal(timers.size, 0);
      watcher.refresh();
    }
    if (scenario === "close" || scenario === "deny") {
      if (scenario === "close") watcher.close();
      else watcher.failure({ status: 403 });
      await accept(9);
      assert.equal(seen.at(-1), scenario === "close" ? "delay" : "deny");
      assert.equal(timers.size, 0);
      continue;
    }
    if (scenario === "retry") {
      requests.shift().reject({ status: 503 });
      await flush();
      assert.equal(timers.size, 0);
      watcher.refresh();
      await accept(2);
      assert.equal(seen.at(-1), "delay");
      assert.equal(timers.size, 0);
      watcher.refresh();
    }
    await accept(9);
    assert.equal(seen.at(-1), 9);
    await expire(9);
    // TEST-011. Keep the rejected cursor across invalid manual retries.
    let resume = 12;
    if (scenario === "repeated") {
      for (const [seq, extra] of [
        [9, {}],
        ...[-1, 1.5, Number.MAX_SAFE_INTEGER + 1, 11].map((removed) => [
          10,
          { removed, steps: [] },
        ]),
      ]) {
        const before = seen.length;
        await accept(seq, extra);
        assert.deepEqual(seen.slice(before), ["delay"]);
        assert.equal(visible.seq, 9);
        assert.equal(timers.size, 0);
        assert.equal(requests.length, 0);
        watcher.refresh();
      }
      resume = 10;
      await accept(resume, { removed: resume, steps: [] });
      assert.deepEqual(visible.steps, []);
      assert.equal(timers.size, 2);
    } else await accept(resume);
    assert.equal(seen.at(-1), resume);
    const tick = timers.get(1000)();
    assert.equal(requests[0].path, "runs/past/events?cursor=" + resume);
    requests.shift().resolve({ events: [] });
    await tick;
    watcher.close();
    assert.equal(timers.size, 0);
  }
} finally {
  [globalThis.setInterval, globalThis.clearInterval] = saved;
}
