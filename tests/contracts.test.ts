import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createHmac } from "node:crypto";
process.env.DATA = fs.mkdtempSync("/tmp/contract-");
process.env.AUTH_MODE = "local";
process.env.GH_WEBHOOK_SECRET = "test-secret-value";
const { command, codex } = await import("../adapters.ts");
const { correlate, webhook } = await import("../github.ts");
const { server } = await import("../api.ts");
const { init, tick } = await import("../worker.ts");
const { clean, sql, db, get } = await import("../store.ts");
const signal = new AbortController().signal;
test("signed deliveries deduplicate and ambiguous CI stops", () => {
  const b = Buffer.from('{"action":"completed"}'),
    sig =
      "sha256=" +
      createHmac("sha256", process.env.GH_WEBHOOK_SECRET)
        .update(b)
        .digest("hex");
  assert.throws(() => webhook("1", "bogus", b));
  assert.equal(webhook("1", sig, b), 1);
  assert.equal(webhook("1", sig, b), 0);
  const a = { head_sha: "x", event: "push" };
  assert.throws(() => correlate([a, a], "x"));
  assert.equal(correlate([a], "y"), undefined);
  assert.equal(clean(process.env.GH_WEBHOOK_SECRET), "[masked]");
});
test("native events, missing usage, limits and termination", async () => {
  process.env.CODEX_BIN = path.resolve("tests/fixtures-codex");
  const events = [];
  assert.equal(
    (
      await codex.start(
        { tools: "read-only", timeout: 5, model: "default" },
        ".",
        signal,
        (t, v) => events.push(v),
      )
    ).fixture,
    true,
  );
  assert.equal(events[1].nativeType, "unknown.future.event");
  await assert.rejects(
    command(["node", "-e", 'console.log("x".repeat(2010000))'], ".", signal),
  );
  await assert.rejects(
    command(["node", "-e", "setInterval(()=>{},100)"], ".", signal, 0.1),
  );
  await assert.rejects(
    command(
      ["node", "-e", 'console.log("bad")'],
      ".",
      signal,
      5,
      {},
      "",
      JSON.parse,
    ),
  );
});
test("HTTP idempotency, SSE reconnect, cancellation, expired lease and backup", async (t) => {
  await init();
  server.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const base = "http://127.0.0.1:" + server.address().port + "/api/v1/";
  const post = async (path, data) =>
    fetch(base + path, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "idempotency-key": "test",
      },
      body: JSON.stringify(data),
    });
  assert.equal(
    (await post("runs", { repo: "sample", task: "add multiplication" })).status,
    422,
  );
  const create = async () =>
    (
      await post("runs", {
        repo: "sample",
        task: "Fix signed addition and verify negative inputs",
      })
    ).json();
  const r = await create();
  assert.equal(r.id, (await create()).id);
  const url = "runs/" + r.id;
  sql("update runs set body=json_set(body,'$.status','running'),lease=1");
  await tick();
  const rs = await fetch(base + url + "/stream", {
    headers: { "Last-Event-ID": "1" },
  });
  let data = "";
  for await (const bytes of rs.body) {
    data += Buffer.from(bytes).toString();
    if (data.includes("id: 2")) break;
  }
  assert.match(data, /id: 2\n/);
  assert.equal(get(r.id).steps[0].phase, "prd");
  await tick();
  const s = get(r.id).steps.slice(1);
  assert.equal(s.length, 5);
  assert.ok(s.every((x) => x.started <= s[0].ended));
  await tick();
  await tick();
  assert.equal(get(r.id).gates.length, 0);
  assert.equal(get(r.id).steps.at(-1).phase, "reconcile");
  await tick();
  const g = get(r.id).gates[0];
  assert.equal(
    (
      await post("approvals/" + g.id + "/decisions", {
        outcome: "approve",
        digest: g.digest,
      })
    ).status,
    200,
  );
  assert.equal(
    (
      await post("approvals/" + g.id + "/decisions", {
        outcome: "approve",
        digest: g.digest,
      })
    ).status,
    409,
  );
  const { backup, DatabaseSync } = await import("node:sqlite");
  const target = process.env.DATA + "/backup";
  await backup(db, target);
  const copy = new DatabaseSync(target);
  const saved = JSON.parse(copy.prepare("select body from runs").get().body);
  assert.equal(saved.gates[0].outcome, "approve");
  assert.ok(
    fs.existsSync(process.env.DATA + "/objects/" + saved.artifacts[0].digest),
  );
  copy.close();
  await post(url + "/cancel", {});
  assert.equal(get(r.id).status, "cancelled");
  const { sweep } = await import("../maintenance.ts");
  sweep(Date.now() + 40 * 86400000);
  assert.equal((await fetch(base + url + "/events")).status, 410);
});
