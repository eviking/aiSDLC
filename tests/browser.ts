import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import fs from "node:fs";
import { spawn } from "node:child_process";
process.env.DATA = fs.mkdtempSync("/tmp/aisdlc-browser-");
process.env.AUTH_MODE = "local";
process.env.DEMO_MS = "100";
const { server } = await import("../api.ts");
const worker = spawn(process.execPath, ["worker.ts"], { stdio: "inherit" });
server.listen(0, "127.0.0.1");
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(24000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.text().includes("Content Security Policy")) errors.push(m.text());
  });
  page.on("console", (m) => console.log(m.text()));
  await page.goto("http://127.0.0.1:" + server.address().port);
  const click = (name) => page.getByText(name, { exact: true }).first().click();
  await click("Providers");
  await page
    .locator("article")
    .filter({ hasText: "Anthropic · Claude Code" })
    .getByText("Configure")
    .click();
  await page.selectOption("#authentication", "key");
  await page.fill("#providerKey", "sk-ant-browserfixture0000");
  await page.selectOption("#defaultModel", "sonnet");
  await click("Save provider");
  await page.getByText("Provider saved", { exact: true }).waitFor();
  if (
    (await page.locator("body").innerText()).includes("sk-ant-browserfixture")
  )
    throw Error("Provider secret visible");
  await click("Workflows");
  await click("Preview plan");
  await page.getByText(/Validated plan/).waitFor();
  await click("Expert assignments");
  await page.getByLabel("security write-tests").check();
  await click("Apply assignments");
  await click("Workflow settings");
  await page.fill("#cycles", "3");
  await click("Apply");
  await page.fill("#version", "1.1.0");
  await click("Save draft");
  await page.waitForFunction(
    () =>
      document.querySelector("#version")?.value === "1.1.0" &&
      document.querySelector("#impact")?.textContent.includes("Draft saved"),
  );
  await click("Agents");
  await page
    .locator(".node")
    .filter({ hasText: "Security" })
    .first()
    .getByText("Review & edit")
    .click();
  await page.getByText("Role prompt", { exact: true }).waitFor();
  await page.selectOption("#provider", "claude");
  await page.selectOption("#model", "opus");
  await page.selectOption("#provider", "codex");
  if ((await page.locator("#model").inputValue()) !== "default")
    throw Error("Stale model after provider switch");
  await page.selectOption("#provider", "claude");
  await page.selectOption("#model", "haiku");
  await page.fill("#rules", "Require denial evidence.");
  await page.fill("#instructions", "Check product access boundaries.");
  await click("Apply");
  await Promise.all([
    page.waitForResponse(
      (r) => r.url().endsWith("/workflows") && r.request().method() === "GET",
    ),
    click("Publish version"),
  ]);
  await click("Policies");
  await click("＋ Add standard");
  await page.fill("#rules0id", "ORG-001");
  await page.selectOption("#rules0role", "security");
  await page.fill("#rules0rule", "Check access evidence on every product.");
  await click("Publish policy");
  await page.getByText("Organization standards · v2").waitFor();
  await click("Administration");
  await click("＋ Add user");
  await page.fill("#users0sub", "reviewer-a");
  await page.locator("#users0roles input[value=reviewer]").check();
  await page.locator("#users0repos input[value=sample]").check();
  await click("Save access and retention");
  await page
    .locator("summary")
    .filter({ hasText: /configure.*users/ })
    .first()
    .waitFor();
  await click("Integrations");
  await click("Shared test commands");
  await click("＋ Add task");
  await page.fill("#tasks0image", "node:26");
  await page.fill("#tasks0args", "node\ncheck.mjs");
  await Promise.all([
    page.waitForResponse(
      (r) =>
        r.url().endsWith("/integrations") && r.request().method() === "POST",
    ),
    click("Save integrations"),
  ]);
  await page.waitForFunction(
    () => document.querySelector("#tasks0image")?.value === "node:26",
  );
  await page.reload();
  await page.waitForFunction(
    () => document.querySelector("#tasks0image")?.value === "node:26",
  );
  console.log("Form configuration persisted");
  await click("＋ New run");
  assert.equal(await page.locator("#scenario").isVisible(), false);
  await page.fill("#task", "Add support for multiplication");
  await page.selectOption("#repo", {
    label: "Scripted walkthrough · signed addition only",
  });
  assert.equal(await page.locator("#task").isEditable(), false);
  await page.selectOption("#repo", { label: "Local calculator · live agents" });
  assert.equal(
    await page.inputValue("#task"),
    "Add support for multiplication",
  );
  await page.selectOption("#repo", {
    label: "Scripted walkthrough · signed addition only",
  });
  await page.selectOption("#scenario", "journey");
  await page.selectOption("#risk", "elevated");
  await click("Start run");
  await click("Read the full PRD and expert requirements");
  await page.getByText("Key measurable outcomes", { exact: true }).waitFor();
  await click("approve");
  await page.getByText("Decision required · release-approver").waitFor();
  await click("Agent history");
  await page.locator('[data-a="phase:4"]').click();
  await page.locator('dialog [data-a^="handoff:"]').first().waitFor();
  await click("×");
  await click("Correction 1");
  await page.getByText("Combined feedback", { exact: true }).waitFor();
  await page.locator(".person").filter({ hasText: "Security" }).last().click();
  const expectDialog = async (title) => {
    await page
      .locator("dialog[open]")
      .getByRole("heading", { name: title, exact: true })
      .waitFor();
  };
  await click("Sent report");
  await expectDialog("Report");
  await page.locator("dialog .fields").first().waitFor();
  await click("View JSON");
  await page.locator("dialog .hljs-attr").first().waitFor();
  await click("×");
  await click("↳ Incoming corrections");
  await expectDialog("Feedback to Implementation");
  await click("×");
  await click("Summary");
  await click("Inspect diff");
  await expectDialog("Diff");
  await page.locator("dialog .line.added .hljs-keyword").first().waitFor();
  await page.locator("dialog [data-wrap]").click();
  await page.locator("dialog .source.wrap").waitFor();
  await click("×");
  await click("Agent history");
  await click("Checks");
  await expectDialog("Test results");
  await click("Output");
  await expectDialog("Stdout");
  await page.locator("dialog .line.added").first().waitFor();
  console.log("Report, feedback, diff, checks and nested output opened");
  await click("×");
  await click("Initial delivery");
  await page
    .getByText(/code issue/)
    .first()
    .waitFor();
  await page
    .locator(".lane")
    .filter({ hasText: "Author independent tests" })
    .locator(".person")
    .first()
    .click();
  await page.locator("dialog .hljs-keyword").first().waitFor();
  await page.locator("dialog").getByText("Original", { exact: true }).click();
  await page.locator("dialog").getByText("Formatted", { exact: true }).click();
  await page.setViewportSize({ width: 390, height: 840 });
  if (
    await page.locator("dialog").evaluate((d) => d.scrollWidth > d.clientWidth)
  )
    throw Error("Code viewer overflow");
  await click("×");
  if (
    await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)
  )
    throw Error("Mobile layout overflow");
  await page.setViewportSize({ width: 1280, height: 900 });
  const saved = await page.evaluate(async () =>
    (await fetch("/api/v1/runs/" + location.hash.split("/")[1])).json(),
  );
  if (
    !saved.profiles.some(
      (p) =>
        p.role === "security" && p.provider === "claude" && p.model === "haiku",
    ) ||
    JSON.stringify(saved).includes("sk-ant-browserfixture") ||
    saved.cycle !== 2 ||
    saved.testBundle.length !== 2 ||
    saved.workflow.version !== "1.1.0" ||
    saved.workflow.defaults.maxReworkCycles !== 3 ||
    !saved.profiles
      .find((p) => p.role === "security")
      .instructions.includes("Check product access boundaries.") ||
    !saved.profiles
      .find((p) => p.role === "security")
      .instructions.includes("Require denial evidence.") ||
    !saved.steps.some((s) =>
      s.report?.assessments?.some((a) => a.id === "ORG-001"),
    )
  )
    throw Error("Configuration missing in run");
  await click("Summary");
  await click("approve");
  assert.equal(
    await page.evaluate(() => document.activeElement.id),
    "releaseOwner0",
  );
  await page.fill("#releaseOwner0", "Test owner");
  await page.fill(
    "#releaseProof0",
    "Independent risk, negative test and rollback report 42",
  );
  await click("approve");
  await page.locator(".badge.succeeded").first().waitFor();
  console.log("Completed rework and approvals");
  await click("＋ New run");
  await page.selectOption("#repo", {
    label: "Scripted walkthrough · signed addition only",
  });
  await page.selectOption("#scenario", "conflict");
  await click("Start run");
  await page.locator(".decision-items").waitFor();
  assert.equal(await page.inputValue("#answer0"), "Accept negative inputs.");
  await page.fill("#answer0", " ");
  await click("approve");
  assert.equal(await page.evaluate(() => document.activeElement.id), "answer0");
  await click("Restore recommendation");
  assert.equal(await page.inputValue("#answer0"), "Accept negative inputs.");
  await page.fill("#answer0", "Accept signed integers, including zero.");
  await click("approve");
  await page.locator(".decision-items").waitFor({ state: "detached" });
  const resolved = await page.evaluate(async () =>
    (await fetch("/api/v1/runs/" + location.hash.split("/")[1])).json(),
  );
  assert.equal(
    resolved.approved.responses[0].answer,
    "Accept signed integers, including zero.",
  );
  assert.equal(resolved.approved.responses[0].edited, true);
  for (const p of [
    "Agents",
    "Approvals",
    "Integrations",
    "Policies",
    "Administration",
    "Runs",
    "Overview",
  ]) {
    await click(p);
    await page.getByRole("heading", { name: p, exact: true }).first().waitFor();
  }
  await page.locator(".donut").waitFor();
  assert.match(
    await page
      .locator(".donut")
      .evaluate((el) => getComputedStyle(el).backgroundImage),
    /conic-gradient/,
  );
  await page.locator('[data-a="filter:3"]').click();
  await page.getByText("Clear filter", { exact: true }).waitFor();
  await page.setViewportSize({ width: 390, height: 840 });
  assert.equal(
    await page.evaluate(
      () => document.documentElement.scrollWidth > innerWidth,
    ),
    false,
  );
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  worker.kill();
  server.closeAllConnections();
  server.close();
}
