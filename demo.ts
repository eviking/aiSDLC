import { demoTask } from "./playground.ts";
import { spawn } from "node:child_process";
import { setTimeout as wait } from "node:timers/promises";
import { resolve } from "node:path";
import { execPath } from "node:process";
const env = {
  PATH: process.env.PATH,
  HOME: process.env.HOME,
  DATA: resolve(".data/demo"),
  AUTH_MODE: "local",
  PORT: process.env.PORT || "8787",
  DEMO_MS: "350",
};
const children = [];
let closing = false;
function stop() {
  if (closing) return;
  closing = true;
  for (const p of children) p.kill("SIGTERM");
}
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
for (const f of ["worker", "maintenance", "api"]) {
  const p = spawn(execPath, [f + ".ts"], { stdio: "inherit", env });
  children.push(p);
  p.on("exit", (code) => {
    if (!closing) {
      process.exitCode = code || 1;
      stop();
    }
  });
}
const base = "http://127.0.0.1:" + env.PORT;
for (let i = 0; i < 60 && !closing; i++) {
  await wait(250);
  if (!(await fetch(base + "/readyz").catch(() => null))?.ok) continue;
  const list = await (await fetch(base + "/api/v1/runs")).json();
  if (
    !list.some(
      (r) => r.workflow === "default-agentic-sdlc" && r.version === "2.0.0",
    )
  ) {
    const response = await fetch(base + "/api/v1/runs", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": "demo-delivery-v2",
      },
      body: JSON.stringify({
        repo: "sample",
        task: demoTask,
        scenario: "journey",
        workflow: "default-agentic-sdlc",
        version: "2.0.0",
      }),
    });
    if (response.ok) console.log(base + "/#Runs/" + (await response.json()).id);
  } else console.log(base);
  break;
}
