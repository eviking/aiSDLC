// TEST-003/004/006. Standalone fixture check. The packaged browser job also
// invokes exercise(page, origin) on an isolated page with same-origin assets.
import assert from "node:assert/strict";
import { arch, cpus, platform, release, totalmem } from "node:os";
import { palette, presentation, expected } from "./graph-states.mjs";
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
const sample = presentation(fixture(4));
assert.deepEqual(
  [...project(sample).nodes.keys()],
  [
    ...sample.steps.map((step) =>
      JSON.stringify([sample.id, "step", step.stepExecutionId]),
    ),
    JSON.stringify([sample.id, "gate", "independent"]),
  ],
);

// TEST-012. Self-contained for page.evaluate and deterministic Node replay.
export function refreshMeter() {
  const records = new Map();
  let latest = 1,
    duplicates = 0,
    notifications = 0,
    failure;
  const meter = {
    notify(seq) {
      notifications++;
      if (seq !== notifications + 1) failure = "Notification order";
    },
    receive(run, started, previous) {
      const seq = run?.seq;
      const steps = run?.steps;
      const targets = Array.isArray(steps)
        ? steps.filter((step) => step?.stepExecutionId === "exec-0")
        : [];
      if (
        run?.id !== "fixture" ||
        !Number.isSafeInteger(seq) ||
        seq < latest ||
        seq > notifications + 1 ||
        targets.length !== 1 ||
        steps.some((step) => typeof step?.stepExecutionId !== "string") ||
        targets[0].status !== (seq % 2 ? "running" : "retrying")
      ) {
        failure = "Invalid benchmark receipt";
        return;
      }
      const state = targets[0].status;
      if (seq === latest) {
        duplicates++;
        return;
      }
      // Keep missing samples for diagnostics without retaining detached graphs.
      const prior = records.get(latest);
      if (prior) {
        delete prior.previous;
        delete prior.candidate;
      }
      latest = seq;
      records.set(seq, {
        started,
        previous,
        state,
        key: JSON.stringify([run.id, "step", "exec-0"]),
        color: seq % 2 ? "rgb(21, 87, 173)" : "rgb(104, 49, 170)",
      });
      return true;
    },
    frame(seq, view, now) {
      const record = records.get(seq);
      if (seq !== latest || record.elapsed !== undefined) return true;
      if (
        view.seq !== seq ||
        view.key !== record.key ||
        view.state !== record.state ||
        view.color !== record.color ||
        !view.node ||
        view.node === record.previous
      ) {
        record.candidate = null;
        return false;
      }
      if (record.candidate !== view.node) {
        record.candidate = view.node;
        return false;
      }
      record.elapsed = now - record.started;
      delete record.previous;
      delete record.candidate;
      return true;
    },
    settled(count) {
      return !!failure || records.get(count + 1)?.elapsed !== undefined;
    },
    finish(count) {
      if (failure) throw Error(failure);
      const samples = [];
      for (const [seq, record] of records) {
        if (!Number.isFinite(record.elapsed) || record.elapsed < 0)
          throw Error("Missing render at " + seq + " expected " + record.state);
        samples.push(record.elapsed);
      }
      if (notifications !== count || latest !== count + 1)
        throw Error("Incomplete delivery through sequence " + latest);
      return {
        notifications,
        received: records.size,
        rendered: samples.length,
        duplicates,
        coalesced: notifications - records.size,
        samples,
      };
    },
  };
  if (typeof window === "undefined") return meter;
  window.meter = meter;
}

export async function exercise(page, origin, measure = false, options = {}) {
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
      const started = performance.now();
      const meter = window.meter;
      const url = meter && this.url ? new URL(this.url) : null;
      if (
        meter
          ? url?.origin === location.origin &&
            url.pathname === "/api/v1/runs/fixture"
          : data?.id === "fixture"
      ) {
        if (!meter) window.receipt = started;
        if (meter) {
          const key = JSON.stringify(["fixture", "step", "exec-0"]);
          const selector = "#workflowGraph [data-node='" + key + "']";
          if (meter.receive(data, started, document.querySelector(selector))) {
            const seq = data.seq;
            const observe = () => {
              const nodes = document.querySelectorAll(selector);
              const node = nodes.length === 1 ? nodes[0] : null;
              const chip = node?.querySelector(".graphState");
              const status = document.querySelector("#runStatus")?.textContent;
              const view = {
                seq: Number(/Update (\d+)$/.exec(status)?.[1]),
                key: node?.dataset.node,
                node,
                state: chip?.checkVisibility({
                  opacityProperty: true,
                  visibilityProperty: true,
                })
                  ? chip.innerText
                  : null,
                color: chip && getComputedStyle(chip).backgroundColor,
              };
              if (!meter.frame(seq, view, performance.now()))
                requestAnimationFrame(observe);
            };
            requestAnimationFrame(observe);
          }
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
    await page.evaluate((sequence) => {
      window.meter?.notify(sequence);
      window.source.onmessage({
        data: JSON.stringify({ sequence, runId: "fixture" }),
      });
    }, run.seq);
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
  await page.locator('nav a[href="#Runs"]').click();
  await page.getByText("No matching runs.").waitFor();
  await page.goBack();
  await page.getByText("Retry graph").waitFor();
  await page.goForward();
  await page.getByText("No matching runs.").waitFor();
  await page.goBack();
  await page.getByText("Retry graph").waitFor();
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
  run = presentation(run);
  await notify();
  await updated();
  const forced = await page.evaluate(
    () => matchMedia("(forced-colors: active)").matches,
  );
  if (options.forced) assert(forced);
  if (options.zoom) {
    await options.zoom(page, 2);
    await navigate(page, run, 2, forced);
    await options.zoom(page, 1);
  } else await navigate(page, run, 1, forced);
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
    // TEST-009. Route by response URL even if the payload claims another run.
    assert.equal(await page.evaluate(async () => {
      const seen = [];
      window.meter = { receive(data) { seen.push(data.id); } };
      try {
        const path = "/api/v1/runs/fixture";
        for (const [url, id] of [
          [location.origin + "/api/v1/runs", "fixture"],
          ["https://other.invalid" + path, "fixture"],
          [location.origin + path, "foreign"],
        ]) {
          const response = Response.json({ id });
          Object.defineProperty(response, "url", { value: url });
          await response.json();
        }
        return seen.length === 1 && seen[0] === "foreign";
      } finally {
        delete window.meter;
      }
    }), true);
    await page.evaluate(refreshMeter);
    // Schedule all deliveries independently of browser round trips.
    const start = performance.now();
    await Promise.all(
      Array.from({ length: 300 }, async (_, i) => {
        await new Promise((resolve) =>
          setTimeout(resolve, start + (i + 1) * 200 - performance.now()),
        );
        run.steps[0].status = i % 2 ? "running" : "retrying";
        await notify();
      }),
    );
    // On timeout finish() identifies the first unconfirmed sequence.
    await page
      .waitForFunction(() => window.meter.settled(300), null, {
        timeout: 5000,
      })
      .catch((error) => {
        if (error.name !== "TimeoutError") throw error;
      });
    const { samples: refresh, ...counts } = await page.evaluate(() =>
      window.meter.finish(300),
    );
    assert.equal(counts.received, counts.rendered);
    assert.equal(counts.rendered + counts.coalesced, 300);
    assert.equal(run.seq, 301);
    await updated();
    assert.deepEqual(
      await nodes.evaluateAll((items) => items.map((el) => el.dataset.node)),
      run.steps.map((s) => JSON.stringify([run.id, "step", s.stepExecutionId])),
    );
    assert.match(await nodes.first().innerText(), /running/);
    const p95 = (values) =>
      values.sort((a, b) => a - b)[Math.ceil(0.95 * values.length) - 1];
    console.log({
      browser: page.context().browser().version(),
      machine: [
        platform(),
        release(),
        arch(),
        cpus()[0]?.model,
        cpus().length,
        totalmem(),
      ],
      ...counts,
      refreshSamples: refresh.length,
      initial: p95(initial),
      refresh: p95(refresh),
    });
    assert(p95(initial) <= 2000 && p95(refresh) <= 500);

    run = fixture(101);
    await page.reload();
    await updated();
    assert.deepEqual(
      await nodes.evaluateAll((items) =>
        items.map((el) => JSON.parse(el.dataset.node)[2]),
      ),
      run.steps.map((step) => step.stepExecutionId),
    );
    await nodes.last().press("Enter");
    assert.match(
      await page.locator("#nodeDetail").innerText(),
      /PRIVATE-report-1009"/,
    );
    await page.keyboard.press("Escape");
  }
  assert.deepEqual(unexpected, []);
  assert.deepEqual(errors, []);
}

// TEST-010. Compute contrast over the actual ancestor backgrounds.
function inspect(element, mode) {
  const style = getComputedStyle(element);
  const rgb = (value) => value.match(/[\d.]+/g).map(Number);
  const over = ([r, g, b, a = 1], base) =>
    [r, g, b].map((v, i) => v * a + base[i] * (1 - a));
  function background(el) {
    if (!el) return [255, 255, 255];
    return over(
      rgb(getComputedStyle(el).backgroundColor),
      background(el.parentElement),
    );
  }
  const luminance = (color) =>
    color.reduce((sum, channel, i) => {
      const v = channel / 255;
      return (
        sum +
        [0.2126, 0.7152, 0.0722][i] *
          (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
      );
    }, 0);
  const bg = background(mode === "focus" ? element.parentElement : element);
  const fg =
    mode === "focus"
      ? style.outlineColor
      : mode === "line"
        ? style.stroke
        : style.color;
  const a = luminance(bg),
    b = luminance(over(rgb(fg), bg));
  const box = element.getBoundingClientRect();
  const region = element.closest(".graphScroll")?.getBoundingClientRect();
  return {
    ratio: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05),
    color: bg.map((v) => Math.round(v).toString(16).padStart(2, "0")).join(""),
    focused:
      document.activeElement === element &&
      style.outlineStyle !== "none" &&
      parseFloat(style.outlineWidth) > 0 &&
      box.bottom > Math.max(region?.top ?? 0, 0) &&
      box.top < Math.min(region?.bottom ?? innerHeight, innerHeight) &&
      box.right > Math.max(region?.left ?? 0, 0) &&
      box.left < Math.min(region?.right ?? innerWidth, innerWidth),
  };
}

async function layout(page, selector) {
  assert(
    await page.evaluate((selector) => {
      const boxes = [...document.querySelectorAll(selector)].map((el) =>
        el.getBoundingClientRect(),
      );
      const dialog = document.querySelector("dialog[open]");
      return (
        document.documentElement.scrollWidth <= innerWidth &&
        (!dialog || dialog.scrollWidth <= dialog.clientWidth) &&
        boxes.length > 0 &&
        boxes.every(
          (a, i) =>
            a.width &&
            a.height &&
            boxes
              .slice(i + 1)
              .every(
                (b) =>
                  a.right <= b.left ||
                  b.right <= a.left ||
                  a.bottom <= b.top ||
                  b.bottom <= a.top,
              ),
        )
      );
    }, selector),
    selector,
  );
}

async function navigate(page, run, zoom, forced) {
  const buttons = page.locator("[data-node]");
  const legend = page.locator(".graphLegend .graphState");
  assert.equal(await buttons.count(), expected.length);
  assert.equal(await legend.count(), palette.length);
  async function state(chip, token) {
    const [label, color] = palette[token];
    assert.equal(await chip.innerText(), label);
    const result = await chip.evaluate(inspect, "text");
    assert(result.ratio >= 4.5, label);
    if (!forced) assert.equal(result.color, color, label);
  }
  for (const width of [320, 480, 800, 1280]) {
    await page.setViewportSize({ width: width * zoom, height: 800 * zoom });
    assert.equal(await page.evaluate(() => innerWidth), width);
    await layout(page, ".graphLegend span");
    await layout(page, ".graphStage button");
    assert.match(
      await page.locator(".graphParents").nth(3).innerText(),
      /stage-1[\s\S]*stage-2/,
    );
    for (let i = 0; i < palette.length; i++) await state(legend.nth(i), i);
    await state(page.locator(".graphStage > .graphState"), 0);
    const line = page.locator(".graphLinks path").first();
    assert((await line.evaluate(inspect, "line")).ratio >= 3);
    const arrow = page.locator(".graphParents path").first();
    assert((await arrow.evaluate(inspect, "line")).ratio >= 3);
    await page.locator(".graphScroll").focus();
    for (const [i, token] of expected.entries()) {
      const button = buttons.nth(i);
      const step = run.steps[i];
      const gate = step
        ? run.gates.find((g) => g.stepExecutionId === step.stepExecutionId)
        : run.gates[0];
      const id = step?.stepExecutionId ?? gate.id;
      const key = JSON.stringify([run.id, step ? "step" : "gate", id]);
      assert.equal(await button.getAttribute("data-node"), key);
      await page.keyboard.press("Tab");
      const focus = await button.evaluate(inspect, "focus");
      assert(focus.focused && focus.ratio >= 3, id);
      assert((await button.evaluate(inspect, "text")).ratio >= 4.5);
      await state(button.locator(".graphState"), token);
      const label = [
        gate ? "Approval" : "agent",
        step?.stage ?? gate.stage,
        gate?.role ?? step.role,
        step ? "Attempt " + step.attempt + " · Cycle 0" : "Gate",
        id,
      ].join(" · ");
      const name = new RegExp("^" + palette[token][0] + "\\s*" + label + "$");
      assert.equal(await page.getByRole("button", { name }).count(), 1);
      for (const keypress of ["click", "Enter", "Space"]) {
        if (keypress === "click") await button.click();
        else await page.keyboard.press(keypress);
        const detail = page.locator("#nodeDetail");
        assert.equal(
          await detail.locator("p").first().innerText(),
          label + " · " + palette[token][0],
        );
        const text = await detail.innerText();
        if (step?.report) {
          assert(text.includes(step.report.text));
          assert(text.includes(step.report.findings[0].summary));
        } else if (step)
          assert.match(text, /Report\s+Unavailable\s+Findings\s+Unavailable/);
        assert.equal(text.includes("PRIVATE-artifact"), i === 0);
        if (gate) {
          assert(text.includes(JSON.stringify(gate.id)));
          if (gate.subject) assert(text.includes(gate.subject));
          if (gate.actor)
            assert(text.includes(gate.actor) && text.includes(gate.outcome));
          else assert(text.includes(step ? "Pending approval" : "Unavailable"));
        }
        await layout(page, "dialog[open] button");
        const controls = page.getByRole("dialog").getByRole("button");
        for (const control of await controls.all()) {
          await control.scrollIntoViewIfNeeded();
          await control.click({ trial: true });
        }
        if (keypress === "click")
          await page.getByRole("button", { name: "Close details" }).click();
        else await page.keyboard.press("Escape");
        await page.waitForFunction(
          (id) => document.activeElement?.dataset.node === id,
          key,
        );
      }
    }
    console.log({ width, zoom, forced, nodes: expected.length });
  }
}
