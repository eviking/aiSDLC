import fs from "node:fs";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
if (process.env.LIVE_SMOKE !== "yes")
  throw Error("Set LIVE_SMOKE=yes to allow live provider access");
process.env.DATA = fs.mkdtempSync("/tmp/sdlc-live-");
const { codex } = await import("../adapters.ts");
const { validateReport } = await import("../workflow.ts");
const { github } = await import("../github.ts");
const signal = new AbortController().signal;
if (process.argv.includes("github")) {
  const repo = JSON.parse(process.env.REPOSITORIES)[0];
  const { api } = await github(repo, signal);
  assert.ok((await api("/commits/" + repo.branch)).sha);
  assert.ok((await api("/actions/workflows/" + repo.workflow)).id);
  console.log("GitHub installation and workflow accessible");
} else {
  const dir = process.env.DATA + "/fixture";
  fs.cpSync("sample", dir, { recursive: true });
  execFileSync("git", ["init", "-q"], { cwd: dir });
  const c = {
    instructions:
      "Edit sum.js to add rather than subtract. Report with empty requirements, findings and questions. No network or additional files.",
    model: "default",
    tools: "workspace-write",
    timeout: 120,
    subjectDigest: "sha256:fixture",
    role: "implementation",
    phase: "implement",
    evidence: [],
  };
  const o = await codex.start(c, dir, signal, (t, d) =>
    console.log(t, d.nativeType || d.code || ""),
  );
  validateReport(o, c);
  assert.equal(o.verdict, "pass");
  assert.match(fs.readFileSync(dir + "/sum.js", "utf8"), /a\s*\+\s*b/);
  console.log("Live Codex fixture changed and report validated");
}
