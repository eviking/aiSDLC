// api-001..007, SECURITY-001..004, TEST-005/007. Exercise actual routes without a socket.
// Only the external identity boundary and unused workflow parsers are doubles.
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { EventEmitter, once } from "node:events";
import { Readable } from "node:stream";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { watchRun } from "../public/run-live.js";
import { project, nodeDetail } from "../public/graph.js";
const data = fs.mkdtempSync(path.join(os.tmpdir(), "graph-"));
Object.assign(process.env, {
  DATA: data,
  AUTH_MODE: "oidc",
  ADMIN_SUB: "admin",
  JWKS_URL: "https://invalid.example",
  REPOSITORIES: "[]",
});
const doubles = {
  yaml: 'export default {parse:()=>({id:"fixture",version:"1"})}',
  ajv: 'export class Ajv {compile(){return ()=>{throw Error("unexpected validation")}}}',
  jose: "export const createRemoteJWKSet=()=>({}),jwtVerify=async sub=>({payload:{sub}})",
};
registerHooks({
  resolve(name, context, next) {
    if (Object.hasOwn(doubles, name))
      return {
        shortCircuit: true,
        url: "data:text/javascript," + encodeURIComponent(doubles[name]),
      };
    return next(name, context);
  },
});
try {
  const { server } = await import("../api.ts");
  const { db, sql, all, set, get, hash } = await import("../store.ts");
  const users = {
    reader: { roles: ["reader"], repositories: ["a"] },
    owner: { roles: ["review"], repositories: ["a"] },
    other: { roles: ["review"], repositories: ["a"] },
  };
  set("users", users, "fixture");
  const gate = {
    id: "gate",
    stepExecutionId: "s",
    digest: "d",
    subject: "specification",
    role: "review",
    expires: "2100-01-01",
    questions: [],
  };
  for (const id of ["a", "b", "c"]) {
    const digest = hash("PRIVATE-file-" + id);
    fs.writeFileSync(path.join(data, "objects", digest), "PRIVATE-file-" + id);
    const r = {
      id,
      repo: { id: id === "c" ? "a" : id },
      task: "PRIVATE-" + id,
      seq: 1,
      status: "waiting_approval",
      actor: "owner",
      index: 0,
      policy: { separate: true },
      workflow: { version: "1" },
      stages: [{ id: "approval", kind: "humanGate", dependsOn: [] }],
      steps: [
        { stage: "approval", stepExecutionId: "s", status: "waiting_approval" },
      ],
      artifacts: [
        { id: "file-" + id, digest, producer: { stepExecutionId: "s" } },
      ],
      gates: [{ ...gate, id: id === "a" ? "gate" : id }],
    };
    sql("insert into runs(id,body) values(?,?)", id, JSON.stringify(r));
    sql(
      "insert into events values(?,?,?)",
      id,
      1,
      JSON.stringify({ sequence: 1, runId: id, type: "PRIVATE-" + id }),
    );
  }
  async function request(url, actor = "reader", body, last) {
    const req = Object.assign(
      Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []),
      {
        url: url.startsWith("/") ? url : "/api/v1/" + url,
        method: body ? "POST" : "GET",
        headers: {
          "content-type": "application/json",
          authorization: actor ? "Bearer " + actor : undefined,
          "last-event-id": last,
        },
      },
    );
    const res = Object.assign(new EventEmitter(), {
      text: "",
      headers: {},
      setHeader(k, v) {
        this.headers[k] = v;
      },
      writeHead(code) {
        this.status = code;
      },
      write(s) {
        this.text += s;
      },
      end(s = "") {
        this.write(s);
        this.emit("close");
      },
    });
    await server.listeners("request")[0](req, res);
    return res;
  }
  const snapshot = () =>
    ["runs", "events", "audit", "outbox"].map((table) =>
      all("select * from " + table + " order by rowid"),
    );
  const initial = snapshot();
  for (const asset of ["graph.js", "run-live.js", "app.js", "app.css"]) {
    const r = await request("/" + asset);
    assert.match(
      r.headers["Content-Type"],
      asset.endsWith("js") ? /javascript/ : /css/,
    );
    assert.match(r.headers["Content-Security-Policy"], /^default-src 'self';/);
    assert.equal(r.text, fs.readFileSync("public/" + asset, "utf8"));
  }
  assert.match(
    fs.readFileSync("Dockerfile", "utf8"),
    /npm ci --omit=dev[\s\S]*COPY \. \.[\s\S]*USER node/,
  );
  assert.deepEqual(
    JSON.parse(fs.readFileSync("package-lock.json")).packages[""].dependencies,
    JSON.parse(fs.readFileSync("package.json")).dependencies,
  );
  for (const suffix of ["", "/stream", "/events", "/artifacts/file-b"]) {
    for (const [actor, id, status] of [
      ["", "a", 401],
      ["none", "a", 403],
      ["reader", "b", 404],
      ["reader", "missing", 404],
    ]) {
      const r = await request("runs/" + id + suffix, actor);
      assert.equal(r.status, status);
      assert.doesNotMatch(r.text, /PRIVATE/);
      if (status === 404)
        assert.equal(JSON.parse(r.text).error.message, "Unknown run");
    }
  }
  assert.equal((await request("runs/a/artifacts/file-c")).status, 404);
  for (const bad of ["-1", "0.5", "abc", "9007199254740992", "%20", "0x1"]) {
    const r = await request("runs/a/events?cursor=" + bad);
    assert.equal(r.status, 422);
    assert.doesNotMatch(r.text, /PRIVATE/);
  }
  assert.equal(
    JSON.parse(
      (await request("runs/a/events?cursor=1", "reader", null, "0")).text,
    ).events.length,
    1,
  );
  for (let i = 0; i < 3; i++) {
    const run = JSON.parse((await request("runs/a")).text);
    assert.match(
      nodeDetail([...project(run).nodes.values()][0], String),
      /Pending approval/,
    );
  }
  const decision = { digest: "d", outcome: "approve" };
  for (const [actor, digest, status] of [
    ["reader", "d", 403],
    ["owner", "d", 403],
    ["other", "old", 409],
  ])
    assert.equal(
      (
        await request("approvals/gate/decisions", actor, {
          ...decision,
          digest,
        })
      ).status,
      status,
    );
  assert.deepEqual(snapshot(), initial);
  const file = await request("runs/a/artifacts/file-a");
  assert.equal(file.text, "PRIVATE-file-a");
  const audit = all("select record from audit order by n desc limit 1");
  assert.equal(JSON.parse(audit[0].record).action, "download");
  const source = await request("runs/a/stream");
  const done = once(source, "close");
  set(
    "users",
    { ...users, reader: { roles: ["reader"], repositories: [] } },
    "fixture",
  );
  await done;
  assert.doesNotMatch(source.text, /PRIVATE/);
  assert.equal((await request("runs/a")).status, 404);
  set("users", users, "fixture");
  assert.equal(
    (await request("approvals/gate/decisions", "other", decision)).status,
    200,
  );
  assert.equal(
    (await request("approvals/gate/decisions", "other", decision)).status,
    409,
  );
  assert.equal(get("a").gates[0].outcome, "approve");
  sql(
    "update runs set body=json_set(body,'$.status','succeeded','$.completed','2000-01-01') where id='a'",
  );
  const { sweep } = await import("../maintenance.ts");
  // TEST-009. Resume against retained state without writing to SQLite.
  const timers = new Map();
  const original = [globalThis.setInterval, globalThis.clearInterval];
  const paths = [];
  const applied = [];
  const recovered = Promise.withResolvers();
  const watcher = watchRun("a", {
    read: async (path) => {
      paths.push(path);
      const response = await request(path);
      if (response.status !== 200) throw { status: response.status };
      return JSON.parse(response.text);
    },
    apply: (run) => {
      applied.push(run.seq);
      if (applied.length === 3) recovered.resolve();
    },
    delayed: () => applied.push("delay"),
    denied: () => recovered.reject(Error("Unexpected denial")),
    append: assert.fail,
  });
  try {
    globalThis.setInterval = (fn, ms) => {
      timers.set(ms, fn);
      return ms;
    };
    globalThis.clearInterval = (ms) => timers.delete(ms);
    await watcher.refresh();
    sweep();
    assert.equal((await request("runs/a/events?cursor=0")).status, 410);
    const expired = JSON.parse((await request("runs/a")).text);
    assert.equal(expired.steps.length, 0);
    assert.equal((await request("runs/a/artifacts/file-a")).status, 404);
    assert.equal(
      fs.existsSync(path.join(data, "objects", hash("PRIVATE-file-a"))),
      false,
    );
    assert.equal(expired.gates[0].actor, "other");
    assert.equal(project(expired).nodes.size, 1);
    assert.doesNotMatch(JSON.stringify(expired), /PRIVATE-a/);
    const retained = snapshot();
    await timers.get(1000)();
    assert.deepEqual(paths, ["runs/a", "runs/a/events?cursor=0", "runs/a"]);
    await recovered.promise;
    assert.deepEqual(applied, [expired.seq, "delay", expired.seq]);
    await timers.get(1000)();
    assert.equal(paths.at(-1), "runs/a/events?cursor=" + expired.seq);
    assert.deepEqual(snapshot(), retained);
  } finally {
    watcher.close();
    [globalThis.setInterval, globalThis.clearInterval] = original;
  }
  db.close();
} finally {
  fs.rmSync(data, { recursive: true, force: true });
}
