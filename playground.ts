import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { check } from "./workflow.ts";
export const demoTask = "Fix signed addition and verify negative inputs";
export const playground = {
  id: "playground",
  name: "Local calculator · live agents",
  playground: true,
  branch: "main",
};
export function testCommand(dir, file, isolated = false) {
  check(
    file === "check.mjs" ||
      (isolated && /^[a-zA-Z0-9][\w.-]*\.mjs$/.test(file)) ||
      /^aisdlc-[\w.-]+\.test\.mjs$/.test(file),
    "Expected a standalone .mjs test at the repository root",
  );
  const cwd = fs.realpathSync(dir);
  check(
    fs.lstatSync(path.join(cwd, file)).isFile(),
    "Expected a regular test file",
  );
  if (process.platform !== "darwin")
    return [
      "docker",
      "run",
      "--rm",
      "--network=none",
      "--read-only",
      "--cap-drop=ALL",
      "--security-opt=no-new-privileges",
      "--pids-limit=64",
      "--memory=256m",
      "--cpus=1",
      "--tmpfs",
      "/tmp:rw,nosuid,nodev,size=96m",
      "-v",
      cwd + ":/src:ro",
      "-w",
      "/src",
      "node:26.11.0-bookworm",
      "sh",
      "-ec",
      'mkdir /tmp/run /tmp/fixtures; cp -R /src/. /tmp/run/; cd /tmp/run; TMPDIR=/tmp/fixtures exec node "$1"',
      "runner",
      file,
    ];
  const node = fs.realpathSync(process.execPath);
  const profile = `(version 1)
 (deny default)
 (import "system.sb")
 (allow process-exec (literal (param "NODE")))
 (allow file-read-metadata)
 (allow file-read* (literal "/opt/homebrew/etc/openssl@4/openssl.cnf") (literal "/opt/homebrew/etc/openssl@3/openssl.cnf") (literal "/usr/local/etc/openssl@3/openssl.cnf"))
 ${isolated ? '(allow process-fork) (allow file-write* (subpath (param "WORK")))' : ""}
 (allow file-read* file-map-executable (subpath (param "WORK")) (literal (param "NODE"))
 (subpath "/System") (subpath "/usr/lib") (subpath "/usr/share") (subpath "/opt/homebrew/Cellar") (subpath "/usr/local/Cellar")
 (literal "/dev/null") (literal "/dev/urandom") (literal "/dev/random") (literal "/private/etc/localtime"))
 (allow sysctl-read)`;
  return [
    "/usr/bin/sandbox-exec",
    "-D",
    "NODE=" + node,
    "-D",
    "WORK=" + cwd,
    "-p",
    profile,
    node,
    "--openssl-config=/dev/null",
    "--permission",
    "--allow-fs-read=" + cwd,
    ...(isolated ? ["--allow-child-process", "--allow-fs-write=" + cwd] : []),
    "--max-old-space-size=128",
    file,
  ];
}

// Copy only regular checkout entries. Never expose Git metadata or the project's
// parent package scope. Every invocation gets its own disposable directory.
export async function isolatedCheck(dir, file, signal, timeout, command) {
  const root = fs.realpathSync(fs.mkdtempSync("/tmp/aisdlc-test-"));
  const work = path.join(root, "work");
  const files = new Map<string, string>();
  const digest = (f) =>
    createHash("sha256").update(fs.readFileSync(f)).digest("hex");
  function stage(src, dest) {
    fs.mkdirSync(dest);
    for (const name of fs.readdirSync(src)) {
      if (name === ".git") continue;
      const from = path.join(src, name),
        to = path.join(dest, name),
        stat = fs.lstatSync(from);
      if (stat.isDirectory()) {
        stage(from, to);
        continue;
      }
      check(
        stat.isFile(),
        "Local testing requires regular files. Links and devices are unsupported.",
      );
      files.set(to, digest(from));
      fs.copyFileSync(from, to);
      fs.chmodSync(to, 0o444);
    }
  }
  function verify() {
    for (const [file, expected] of files)
      check(
        fs.realpathSync(file) === file &&
          fs.lstatSync(file).isFile() &&
          digest(file) === expected,
        "Test checkout content changed",
      );
  }
  try {
    stage(dir, work);
    verify();
    const temp = fs.mkdtempSync(path.join(work, ".tmp-"));
    const result = await command(
      testCommand(work, file, true),
      work,
      signal,
      timeout,
      { TMPDIR: temp },
    );
    verify();
    return {
      ...result,
      runtime:
        process.platform === "darwin"
          ? process.version
          : "node:26.11.0-bookworm",
      isolated: true,
    };
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}
