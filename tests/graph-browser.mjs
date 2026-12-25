// TEST-003/004/006. Standalone fixture check. The packaged browser job also
// invokes exercise(page, origin) on an isolated page with same-origin assets.
import assert from "node:assert/strict";
import { project } from "../public/graph.js";
function fixture(size) {
  const stages = Array.from({ length: size }, (_, i) => ({
    id: "stage-" + i,
    dependsOn: i === 0 ? [] : i === 3 ? ["stage-1", "stage-2"] : ["stage-0"],
  }));
  const steps = Array.from({ length: size * 10 }, (_, i) => ({
    kind: "agent",
    role: "role-" + i,
    stage: stages[Math.floor(i / 10)].id,
    stepExecutionId: "exec-" + i,
    cycle: 0,
    attempt: (i % 10) + 1,
    status: i % 10 === 0 ? "failed" : "succeeded",
    report: { verdict: "pass", findings: [], text: "PRIVATE-report-" + i },
  }));
  const gates = stages.map((_, i) => ({
    id: "gate-" + i,
    role: "reviewer",
    subject: "PRIVATE-subject-" + i,
    stepExecutionId: "exec-" + (i * 10 + 9),
    outcome: "approve",
  }));
  return {
    id: "fixture",
    workflow: { version: "1" },
    task: "PRIVATE-task",
    repo: { name: "test" },
    index: 0,
    seq: 1,
    status: "running",
    cycle: 0,
    policy: { standards: [] },
    profiles: [],
    artifacts: [
      {
        id: "artifact-0",
        name: "PRIVATE-artifact",
        digest: "a".repeat(64),
        producer: { stepExecutionId: "exec-0" },
      },
    ],
    stages,
    steps,
    gates,
  };
}
const benchmark = fixture(100);
assert.equal(benchmark.steps.length, 1000);
assert.equal(benchmark.gates.length, 100);
assert.equal(project(benchmark).nodes.size, 1000);

export async function exercise(page, origin, measure = false) {
  let run = fixture(4),
    status = 200;
  const unexpected = [],
    errors = [];
  page.on("pageerror", (e) => errors.push(e.name));
  page.on("console", (msg) => {
    if (msg.text().includes("PRIVATE")) errors.push("sensitive console output");
  });
  await page.route("**/*", (route) => {
    const request = route.request(),
      url = new URL(request.url());
    if (request.method() === "GET" && url.origin === origin) {
      if (url.pathname === "/api/v1/providers")
        return route.fulfill({ json: { local: true, repositories: [] } });
      if (url.pathname === "/api/v1/runs") return route.fulfill({ json: [] });
      if (url.pathname === "/api/v1/runs/fixture")
        return route.fulfill({
          status,
          json: status === 200 ? run : { error: { message: "PRIVATE-denial" } },
        });
      if (!url.pathname.startsWith("/api/")) return route.continue();
    }
    unexpected.push(request.method());
    return route.abort();
  });
  await page.addInitScript(() => {
    window.EventSource = class {
      constructor() {
        window.source = this;
      }
      close() {
        this.closed = true;
      }
    };
    const json = Response.prototype.json;
    Response.prototype.json = async function () {
      const data = await json.call(this);
      if (data?.id === "fixture") {
        const started = (window.receipt = performance.now());
        if (window.samples && data.seq > window.sampleSeq) {
          window.sampleSeq = data.seq;
          requestAnimationFrame(() =>
            requestAnimationFrame(() => {
              window.samples.push(performance.now() - started);
            }),
          );
        }
      }
      return data;
    };
  });
  await page.goto(origin + "/#Runs/fixture");
  const nodes = page.locator("[data-node]");
  await nodes.first().waitFor();
  assert.equal(await nodes.count(), 40);
  assert.equal(await page.locator(".graphLinks path").count(), 4);
  assert.doesNotMatch(
    await page.locator("#workflowGraph").innerText(),
    /PRIVATE/,
  );
  for (const width of [320, 480, 800, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await nodes.last().focus();
    assert(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
  }
  await page.locator('nav a[href="#Runs"]').click();
  await page.getByText("No matching runs.").waitFor();
  await page.goBack();
  await nodes.first().waitFor();
  await page.goForward();
  await page.getByText("No matching runs.").waitFor();
  await page.goBack();
  await nodes.first().waitFor();
  for (let i = 0; i < 40; i++) {
    const button = nodes.nth(i);
    assert.equal(
      JSON.parse(await button.getAttribute("data-node"))[2],
      "exec-" + i,
    );
    for (const key of ["click", "Enter", "Space"]) {
      if (key === "click") await button.click();
      else await button.press(key);
      const detail = page.locator("#nodeDetail");
      const text = await detail.innerText();
      assert(text.includes("PRIVATE-report-" + i + '"'));
      assert.equal(text.includes("PRIVATE-artifact"), i === 0);
      if (i % 10 === 9)
        assert(text.includes("PRIVATE-subject-" + Math.floor(i / 10)));
      if (key === "click")
        await page.getByRole("button", { name: "Close details" }).click();
      else await page.keyboard.press("Escape");
      await page.waitForFunction(
        (key) => document.activeElement?.dataset.node === key,
        await button.getAttribute("data-node"),
      );
    }
  }
  async function notify() {
    run.seq++;
    await page.evaluate(
      (sequence) =>
        window.source.onmessage({
          data: JSON.stringify({ sequence, runId: "fixture" }),
        }),
      run.seq,
    );
  }
  const updated = () =>
    page.waitForFunction(
      (seq) =>
        document
          .querySelector("#runStatus")
          ?.textContent.endsWith("Update " + seq),
      run.seq,
    );
  await nodes.first().click();
  run.steps[0].report.text = "PRIVATE-updated";
  await notify();
  await updated();
  assert.match(
    await page.locator("#nodeDetail").innerText(),
    /PRIVATE-updated/,
  );
  await page.keyboard.press("Escape");
  await page.evaluate(() => {
    window.originalObserver = ResizeObserver;
    window.ResizeObserver = class {
      constructor() {
        throw Error("PRIVATE-render");
      }
    };
  });
  await notify();
  await updated();
  await page.getByText("Run details", { exact: true }).waitFor();
  await page.evaluate(() => {
    window.ResizeObserver = window.originalObserver;
  });
  await page.getByText("Retry graph").click();
  await nodes.first().waitFor();
  status = 503;
  await notify();
  await page.getByText("Retry refresh").waitFor();
  status = 200;
  await page.getByText("Retry refresh").click();
  await updated();
  await nodes.first().click();
  status = 404;
  await notify();
  await page.getByText("Run unavailable", { exact: true }).waitFor();
  assert.doesNotMatch(await page.locator("body").textContent(), /PRIVATE/);
  assert(await page.evaluate(() => window.source.closed));
  if (measure) {
    status = 200;
    run = structuredClone(benchmark);
    const initial = [];
    const elapsed = () =>
      page.evaluate(
        () =>
          new Promise((resolve) =>
            requestAnimationFrame(() =>
              requestAnimationFrame(() =>
                resolve(performance.now() - window.receipt),
              ),
            ),
          ),
      );
    for (let i = 0; i < 20; i++) {
      await page.reload();
      await updated();
      initial.push(await elapsed());
      assert.equal(await nodes.count(), 1000);
    }
    await page.evaluate(() => {
      window.samples = [];
      window.sampleSeq = 1;
    });
    const start = performance.now();
    // Delivery cadence is independent of the time needed to paint each snapshot.
    for (let i = 0; i < 300; i++) {
      await new Promise((resolve) =>
        setTimeout(resolve, start + (i + 1) * 200 - performance.now()),
      );
      run.steps[0].status = i % 2 ? "running" : "retrying";
      await notify();
    }
    await updated();
    await elapsed();
    const refresh = await page.evaluate(() => window.samples);
    assert(refresh.length > 0);
    assert.equal(await nodes.count(), 1000);
    assert.match(await nodes.first().innerText(), /running/);
    const p95 = (values) =>
      values.sort((a, b) => a - b)[Math.ceil(0.95 * values.length) - 1];
    console.log({
      browser: page.context().browser().version(),
      refreshSamples: refresh.length,
      initial: p95(initial),
      refresh: p95(refresh),
    });
    assert(p95(initial) <= 2000 && p95(refresh) <= 500);
  }
  assert.deepEqual(unexpected, []);
  assert.deepEqual(errors, []);
}
