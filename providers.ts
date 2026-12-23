import fs from "node:fs";
import { randomBytes, createCipheriv, createDecipheriv } from "node:crypto";
import { check } from "./workflow.ts";
import { config, root, set, tx, sql, json } from "./store.ts";

export const providerIds = ["codex", "claude"];
const validModel = (m) =>
  typeof m === "string" &&
  /^[a-zA-Z][a-zA-Z0-9_.-]{0,79}$/.test(m) &&
  !m.startsWith("sk-");
function master() {
  if (process.env.PROVIDER_MASTER_KEY) {
    const bytes = Buffer.from(process.env.PROVIDER_MASTER_KEY, "base64");
    check(
      bytes.length === 32,
      "PROVIDER_MASTER_KEY must be 32 bytes encoded as base64",
    );
    return bytes;
  }
  check(
    process.env.AUTH_MODE === "local",
    "Configure PROVIDER_MASTER_KEY on the API and worker first",
  );
  const path = root + "/provider.key";
  if (!fs.existsSync(path))
    fs.writeFileSync(path, randomBytes(32), { flag: "wx", mode: 0o600 });
  return fs.readFileSync(path);
}
function seal(id, key) {
  const iv = randomBytes(12),
    cipher = createCipheriv("aes-256-gcm", master(), iv);
  cipher.setAAD(Buffer.from(id));
  const data = Buffer.concat([cipher.update(key, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64");
}
export function apiKey(id) {
  const sealed = config("key." + id);
  check(sealed, "Save an API key for " + id);
  const bytes = Buffer.from(sealed, "base64");
  const cipher = createDecipheriv(
    "aes-256-gcm",
    master(),
    bytes.subarray(0, 12),
  );
  cipher.setAAD(Buffer.from(id));
  cipher.setAuthTag(bytes.subarray(12, 28));
  return Buffer.concat([
    cipher.update(bytes.subarray(28)),
    cipher.final(),
  ]).toString("utf8");
}
export function providerConfig(id) {
  check(providerIds.includes(id), "Unknown model provider");
  const saved = config("provider." + id) || {
    version: 0,
    mode: "subscription",
    enabled: true,
    model: "default",
    extra: [],
  };
  const status = config("probe." + id) || {};
  const candidates =
    id === "claude" ? ["sonnet", "opus", "haiku"] : status.models || [];
  const models = [
    ...new Set([
      "default",
      ...(saved.mode === "key" && saved.discovered?.length
        ? saved.discovered
        : candidates),
      ...saved.extra,
      saved.model,
    ]),
  ].filter(validModel);
  return {
    id,
    name: id === "codex" ? "OpenAI · Codex" : "Anthropic · Claude Code",
    ...saved,
    models,
    hasKey: !!config("key." + id),
    cli: status.version,
    loggedIn: !!status.loggedIn,
    checked: status.checked,
  };
}
export function saveProvider(id, b, actor) {
  return tx(() => {
    const old = providerConfig(id);
    check(
      old.version === b.version,
      "Provider changed. Reload and try again.",
      409,
    );
    check(
      ["subscription", "key"].includes(b.mode) &&
        typeof b.enabled === "boolean" &&
        Array.isArray(b.extra) &&
        b.extra.length <= 100 &&
        b.extra.every(validModel) &&
        validModel(b.model),
      "Invalid model settings",
    );
    check(!b.key || typeof b.key === "string", "Invalid key");
    const key = b.key?.trim();
    if (key) {
      check(
        b.mode === "key" &&
          !b.remove &&
          /^sk-[A-Za-z0-9_-]{12,}$/.test(key) &&
          key.length < 1024 &&
          (id === "claude") === key.startsWith("sk-ant-"),
        "Enter an API key for the selected provider",
      );
      set("key." + id, seal(id, key), actor);
    } else if (b.remove) set("key." + id, null, actor);
    check(
      !b.enabled || b.mode !== "key" || config("key." + id),
      "Enter an API key or disable this connection",
    );
    check(
      old.models.includes(b.model) || b.extra.includes(b.model),
      "Add the model to this provider first",
    );
    set(
      "provider." + id,
      {
        version: old.version + 1,
        enabled: b.enabled,
        model: b.model,
        extra: b.extra,
        mode: b.mode,
        discovered: key || b.remove ? [] : old.discovered,
      },
      actor,
    );
    return providerConfig(id);
  });
}
export async function refreshProvider(id, actor) {
  const p = providerConfig(id);
  if (p.mode === "subscription") {
    sql(
      "insert or replace into config values('probeRequest',?)",
      json(Date.now()),
    );
    return { pending: true };
  }
  const key = apiKey(id);
  const url =
    id === "codex"
      ? "https://api.openai.com/v1/models"
      : "https://api.anthropic.com/v1/models?limit=100";
  const headers: Record<string, string> =
    id === "codex"
      ? { Authorization: "Bearer " + key }
      : { "x-api-key": key, "anthropic-version": "2023-06-01" };
  const res = await fetch(url, {
    headers,
    redirect: "error",
    signal: AbortSignal.timeout(12000),
  }).catch(() => null);
  check(
    res?.ok,
    "Could not list models. Check the key, permissions and network.",
    502,
  );
  const discovered = (await res.json()).data
    .map((m) => m.id)
    .filter(
      (m) =>
        validModel(m) &&
        (id === "claude"
          ? m.startsWith("claude-")
          : /^(gpt-|o[1-9]|codex)/.test(m) &&
            !/audio|realtime|image|transcribe|tts|search-preview/.test(m)),
    )
    .sort();
  check(discovered.length, "No compatible models returned");
  return tx(() => {
    const old = config("provider." + id);
    check(old.version === p.version, "Provider changed", 409);
    set(
      "provider." + id,
      { ...old, version: p.version + 1, discovered },
      actor,
    );
    return providerConfig(id);
  });
}
export function bindProviders(profiles, demo = false) {
  return profiles.map((p) => {
    if (p.enabled === false) return p;
    if (p.provider === "fake") {
      check(demo, "Demo profiles cannot run on live repositories");
      return p;
    }
    const provider = providerConfig(p.provider);
    if (!demo) {
      check(provider.enabled, provider.name + " is disabled");
      check(provider.cli, "Install the CLI on the worker for " + provider.name);
      check(
        provider.mode === "key" ? provider.hasKey : provider.loggedIn,
        "Connect " + provider.name + " in Providers first",
      );
      check(
        provider.models.includes(p.model),
        "Select an available " + provider.name + " model for " + p.id,
      );
    }
    return {
      ...p,
      model: p.model === "default" ? provider.model : p.model,
      authMode: provider.mode,
    };
  });
}
