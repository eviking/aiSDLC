import { readFileSync } from "node:fs";
import { palette, presentation, expected } from "./graph-states.mjs";
// TEST-003/004/005/006. Run the application handlers against a minimal DOM.
// Native keyboard dispatch, geometry and paint are checked in the browser job.
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
registerHooks({
  resolve(name, context, next) {
    if (name === "./output.js")
      return {
        shortCircuit: true,
        url:
          "data:text/javascript," +
          encodeURIComponent(
            "export const code=String,prose=String,output=String,detail=String,artifactView=String",
          ),
      };
    return next(name, context);
  },
});
const elements = new Map(),
  closed = [];
function element(selector) {
  const el = {
    dataset: {},
    innerHTML: "",
    offsetTop: 0,
    offsetHeight: 50,
    addEventListener(type, fn) {
      if (type === "close") closed.push(fn);
    },
    querySelector: (s) => (s === "output" ? null : elements.get(s)),
    querySelectorAll: (s) => (s === "[data-node]" ? buttons : []),
    closest(s) {
      if (s === "[data-node]" && this.dataset.node) return this;
      if (s === "[data-a]" && this.dataset.a) return this;
    },
    remove() {
      elements.delete(selector);
    },
    replaceChildren() {
      this.innerHTML = "";
      if (selector === "section") elements.get("#workflowGraph").innerHTML = "";
    },
    insertAdjacentHTML(_, html) {
      this.innerHTML += html;
    },
    setAttribute() {},
    focus() {
      document.activeElement = this;
    },
    scrollIntoView() {},
    showModal() {
      this.open = true;
    },
    close() {
      if (this.open) {
        this.open = false;
        closed.forEach((fn) => fn());
      }
    },
  };
  elements.set(selector, el);
  return el;
}
for (const s of [
  "section",
  "dialog",
  "button",
  "header",
  "nav",
  "footer",
  "output",
  "#workflowGraph",
  ".graphScroll",
  ".graphCanvas",
  ".graphLinks",
  "#nodeDetail",
  "body",
])
  element(s);
const get = (s) => elements.get(s);
get("header").insertAdjacentHTML = () => element("#runStatus");
const buttons = [];
globalThis.document = {
  querySelector: get,
  querySelectorAll: () => [],
  activeElement: get("body"),
};
globalThis.window = {};
globalThis.location = { hash: "#Runs/test" };
globalThis.cancelAnimationFrame = () => {};
globalThis.requestAnimationFrame = () => 1;
let broken = false;
globalThis.ResizeObserver = class {
  constructor() {
    if (broken) throw Error("PRIVATE-render");
  }
  observe() {}
  disconnect() {}
};
const sources = [];
globalThis.EventSource = class {
  constructor(url) {
    this.url = url;
    sources.push(this);
  }
  close() {
    this.closed = true;
  }
};
let status = 200;
const calls = [];
const snapshot = {
  id: "test",
  status: "running",
  seq: 1,
  repo: { name: "test" },
  index: 0,
  cycle: 0,
  task: "PRIVATE-task",
  policy: { standards: [] },
  profiles: [],
  workflow: { version: "historic" },
  artifacts: [],
  stages: [{ id: "start", dependsOn: [] }],
  steps: [
    {
      stage: "start",
      stepExecutionId: "first",
      status: "succeeded",
      attempt: 1,
      report: { verdict: "blocked", text: "PRIVATE-first" },
    },
    {
      stage: "start",
      stepExecutionId: "second",
      status: "failed",
      attempt: 2,
      routedTo: "Product",
    },
  ],
  gates: [
    { id: "gate", role: "review", outcome: "approve", subject: "PRIVATE-gate" },
  ],
};
globalThis.fetch = async (path, options) => {
  calls.push([path, options.method]);
  if (path.endsWith("/providers")) return Response.json({});
  return Response.json(
    status === 200 ? snapshot : { error: { message: "PRIVATE-secret" } },
    { status },
  );
};
const wait = async (fn) => {
  for (let i = 0; i < 100; i++) {
    if (fn()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.fail("Expected UI transition");
};
const graph = () => get("#workflowGraph").innerHTML;
await import("../public/app.js");
await wait(() => sources.length === 1);
assert.match(graph(), /data-node=/);
const rendered = () =>
  [
    ...graph().matchAll(
      /<button type="button" data-node="([^"]+)">([\s\S]*?)<\/button>/g,
    ),
  ].map(([, key, body]) => [JSON.parse(key.replaceAll("&quot;", '"')), body]);
const chip = (token) =>
  '<span class="graphState gs' + token + '">' + palette[token][0] + "</span>";
function checkNode(nodes, kind, id, token) {
  const matches = nodes.filter(
    ([[run, type, name]]) => run === "test" && type === kind && name === id,
  );
  assert.equal(matches.length, 1);
  assert(matches[0][1].startsWith(chip(token)), id);
}
checkNode(rendered(), "step", "first", 9);
checkNode(rendered(), "step", "second", 10);
checkNode(rendered(), "gate", "gate", 12);
assert.doesNotMatch(graph(), /PRIVATE/);
const modal = get("dialog");
const action = async (a) => {
  const target = element("action");
  target.dataset.a = a;
  await document.onclick({ target });
};
for (const id of ["first", "second", "gate"]) {
  const target = element(id);
  buttons.push(target);
  target.dataset.node = JSON.stringify([
    "test",
    id === "gate" ? "gate" : "step",
    id,
  ]);
  await document.onclick({ target });
  assert(modal.open);
  if (id === "second") assert.match(modal.innerHTML, /Unavailable/);
  else assert(modal.innerHTML.includes("PRIVATE-" + id));
  await action("close");
  assert.equal(document.activeElement, target);
}
assert.equal(calls.length, 2);
function event() {
  snapshot.seq++;
  sources.at(-1).onmessage({
    data: JSON.stringify({ runId: "test", sequence: snapshot.seq }),
  });
}
const original = { ...snapshot };
Object.assign(snapshot, presentation(snapshot));
event();
await wait(() => graph().includes("exec-17"));
const nodes = rendered();
assert.equal(nodes.length, expected.length);
expected.forEach((token, i) => {
  const step = snapshot.steps[i];
  if (step) checkNode(nodes, "step", step.stepExecutionId, token);
  else checkNode(nodes, "gate", "independent", token);
});
assert(graph().includes("<b>stage-4</b>" + chip(0)));
const legend = graph().split('<div class="graphLegend">')[1].split("</div>")[0];
const css = readFileSync("public/app.css", "utf8");
palette.forEach(([, color], token) => {
  assert(css.includes(".gs" + token + " {\n  background: #" + color + ";"));
});
assert.equal(legend, palette.map((_, token) => chip(token)).join(""));
assert.doesNotMatch(graph(), /PRIVATE/);
Object.assign(snapshot, original, { seq: snapshot.seq });
broken = true;
event();
await wait(() => graph().includes("Graph unavailable"));
assert.match(get("section").innerHTML, /Run details/);
broken = false;
await action("refreshRun");
await wait(() => graph().includes("data-node"));
assert.equal(sources.length, 1);
status = 503;
event();
await wait(() => get("section").innerHTML.includes("Updates delayed"));
assert.doesNotMatch(get("section").innerHTML, /PRIVATE-secret/);
status = 200;
await action("refreshRun");
await wait(() => sources.length === 2);
await document.onclick({ target: buttons[0] });
status = 404;
event();
await wait(() => get("section").innerHTML.includes("Run unavailable"));
assert.equal(modal.open, false);
assert.equal(modal.innerHTML + graph(), "");
assert(sources.every((s) => s.closed));
assert(
  calls.every(
    ([path, method]) =>
      method === "GET" &&
      ["/api/v1/providers", "/api/v1/runs/test"].includes(path),
  ),
);
