// RELEASE-003. Standalone execution checks wiring only. Native execution is opt-in.
import assert from "node:assert/strict";
import { createInterface } from "node:readline/promises";
import { exercise } from "./graph-browser.mjs";
import { exercise as independent } from "../aisdlc-6dbad9d7-609a-4d5d-9fde-1244d6456e0a-0-test-3.test.mjs";
import { exercise as recovery } from "../aisdlc-6dbad9d7-609a-4d5d-9fde-1244d6456e0a-1-test-2.test.mjs";

assert.equal(typeof recovery, "function");
assert.equal(typeof independent, "function");
assert.equal(typeof exercise, "function");

export async function packaged(browser, origin, setZoom) {
  assert.equal(new URL(origin).origin, origin);
  assert.equal(typeof setZoom, "function");
  const engine = browser.browserType().name();
  async function check(name, run, options = {}) {
    const context = await browser.newContext({
      serviceWorkers: "block",
      ...options,
    });
    try {
      await run(await context.newPage(), origin);
      console.log({
        engine,
        version: browser.version(),
        name,
        result: "completed",
      });
    } finally {
      await context.close();
    }
  }
  await check("independent", independent);
  await check("independent cycle 1", recovery);
  await check("interaction", (page) =>
    exercise(page, origin, engine === "chromium"),
  );
  await check("native zoom", (page) =>
    exercise(page, origin, false, { zoom: setZoom }),
  );
  await check(
    "forced colors",
    (page) => exercise(page, origin, false, { forced: true }),
    { forcedColors: "active" },
  );
}

if (process.argv[2] === "--packaged") {
  const { chromium, firefox, webkit } = await import("playwright-core");
  const terminal = createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  try {
    for (const engine of [chromium, firefox, webkit]) {
      const browser = await engine.launch({
        headless: false,
        ...(engine === chromium ? { channel: "chrome" } : {}),
      });
      try {
        await packaged(
          browser,
          process.env.GRAPH_ORIGIN,
          async (page, zoom) => {
            const viewport = page.viewportSize();
            await terminal.question(
              "Set native browser zoom to " +
                zoom * 100 +
                "% and press Return. ",
            );
            assert.equal(
              await page.evaluate(() => innerWidth),
              viewport.width / zoom,
            );
          },
        );
      } finally {
        await browser.close();
      }
    }
  } finally {
    terminal.close();
  }
}
