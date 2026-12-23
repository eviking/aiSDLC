import fs from "node:fs";
import os from "node:os";
import { performance } from "node:perf_hooks";
process.env.DATA = fs.mkdtempSync("/tmp/load-");
process.env.AUTH_MODE = "local";
process.env.DEMO_MS = "150";
const { server } = await import("../api.ts");
const { init, tick } = await import("../worker.ts");
const { config, start, tx, uuid, all } = await import("../store.ts");
await init();
server.listen(0, "127.0.0.1");
await new Promise((resolve) => server.once("listening", resolve));
const ids = Array.from(
  { length: 50 },
  () =>
    tx(() =>
      start(
        { task: "addition" },
        "load",
        uuid(),
        { id: "sample", demo: true },
        config("base"),
      ),
    ).id,
);
const durations = [],
  lags = [],
  base = "http://127.0.0.1:" + server.address().port + "/api/v1/runs/";
const streams = ids.map(async (id) => {
  let partial = "";
  const response = await fetch(base + id + "/stream");
  for await (const chunk of response.body) {
    const lines = (partial + Buffer.from(chunk).toString()).split("\n");
    partial = lines.pop();
    for (const line of lines)
      if (line.startsWith("data: ")) {
        const e = JSON.parse(line.slice(6));
        lags.push(Date.now() - Date.parse(e.timestamp));
        if (e.type === "approval.requested") return;
      }
  }
});
let active = true;
const reads = (async () => {
  while (active) {
    const t = performance.now();
    await (await fetch(base + ids[durations.length % 50])).json();
    durations.push(performance.now() - t);
  }
})();
await Promise.all(
  Array.from({ length: 4 }, async () => {
    while (await tick()) {}
  }),
);
active = false;
await reads;
await Promise.all(streams);
const p95 = (a) => a.sort((x, y) => x - y)[Math.floor(0.95 * a.length)];
console.log({
  model: os.cpus()[0].model,
  cores: os.cpus().length,
  memory: os.totalmem(),
  reads: durations.length,
  p95ms: p95(durations),
  events: lags.length,
  stream95ms: p95(lags),
  runs: all("select id from runs").length,
});
server.closeAllConnections();
server.close();
