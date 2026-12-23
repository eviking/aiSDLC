import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
process.env.DATA = fs.mkdtempSync("/tmp/providers-");
process.env.AUTH_MODE = "local";
process.env.CODEX_BIN = path.resolve("tests/fixtures-provider");
const claudeFixture = process.env.DATA + "/claude";
fs.writeFileSync(
  claudeFixture,
  fs
    .readFileSync(process.env.CODEX_BIN, "utf8")
    .replace("codex-cli 0.180.0", "2.1.294 (Claude Code)"),
  { mode: 0o700 },
);
process.env.CLAUDE_BIN = claudeFixture;
process.env.CODEX_HOME = process.env.DATA;
fs.writeFileSync(
  process.env.DATA + "/models_cache.json",
  JSON.stringify({
    models: [
      { visibility: "list", slug: "gpt-test" },
      { visibility: "hide", slug: "hidden" },
    ],
  }),
);
const { probe, agents } = await import("../adapters.ts");
const { bindProviders, providerConfig, saveProvider, refreshProvider } =
  await import("../providers.ts");
const { all, config } = await import("../store.ts");
await probe();
for (const [id, model, key] of [
  ["claude", "sonnet", "sk-ant-keyfixture00000"],
  ["codex", "gpt-test", "sk-keyfixture00000"],
]) {
  test(
    id + " subscription, isolated key, model selection and rotation",
    async (t) => {
      const events = [];
      const invoke = (profile) =>
        agents[id].start(
          { ...profile, tools: "read-only", timeout: 5 },
          ".",
          new AbortController().signal,
          (type, payload) => events.push({ type, payload }),
        );
      const p = providerConfig(id);
      assert.ok(p.loggedIn);
      assert.ok(p.models.includes(model));
      assert.ok(!p.models.includes("hidden"));
      const body = {
        model,
        enabled: true,
        mode: "subscription",
        version: 0,
        extra: [],
      };
      saveProvider(id, body, "admin");
      const bind = () => bindProviders([{ provider: id, model: "default" }])[0];
      const before = bind();
      const report = await invoke(before);
      assert.equal(report.mode, "subscription");
      assert.equal(report.model, model);
      if (id === "claude") {
        assert.equal(report.tools, "Read,Glob,Grep");
        assert.ok(events.some((e) => e.type === "agent.tool.completed"));
        assert.ok(events.some((e) => e.payload.usage?.input_tokens === 8));
      }
      const saved = saveProvider(
        id,
        { ...body, mode: "key", key, version: 1 },
        "admin",
      );
      assert.ok(saved.hasKey);
      assert.ok(!JSON.stringify(saved).includes(key));
      assert.notEqual(config("key." + id), key);
      await assert.rejects(invoke(before), /billing method/);
      assert.equal((await invoke(bind())).mode, "key");
      t.mock.method(globalThis, "fetch", async (url, opts) => {
        assert.ok(JSON.stringify(opts.headers).includes(key));
        return Response.json({
          data: [{ id: id === "claude" ? "claude-new" : "gpt-new" }],
        });
      });
      const updated = await refreshProvider(id, "admin");
      assert.ok(
        updated.models.includes(id === "claude" ? "claude-new" : "gpt-new"),
      );
      assert.throws(() => saveProvider(id, body, "admin"), /changed/);
      saveProvider(
        id,
        { ...body, remove: true, version: updated.version },
        "admin",
      );
      assert.equal(providerConfig(id).hasKey, false);
      assert.ok(
        !JSON.stringify([
          events,
          all("select * from config"),
          all("select * from audit"),
        ]).includes(key),
      );
    },
  );
}
