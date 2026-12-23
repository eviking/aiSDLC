import fs from "node:fs";
import { createHmac } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import {
  root,
  config,
  all,
  one,
  sql,
  tx,
  save,
  emit,
  audit,
  now,
} from "./store.ts";
export function sweep(time = Date.now()) {
  tx(() => {
    for (const { body } of all(
      "select body from runs where json_extract(body,'$.status') in ('waiting_approval','cancelled','failed','succeeded','draft_created')",
    )) {
      const r = JSON.parse(body),
        g = r.gates.at(-1);
      if (r.status === "waiting_approval") {
        if (Date.parse(g.expires) <= time) {
          g.outcome = "expired";
          g.at = now();
          r.status = "needs_attention";
          r.error = "Approval expired";
          r.steps.at(-1).status = "interrupted";
          emit(r, "approval.expired", { id: g.id });
          save(r);
        }
        continue;
      }
      if (
        r.removed ||
        Date.parse(r.completed || r.created) > time - config("days") * 86400000
      )
        continue;
      sql("delete from events where run=?", r.id);
      sql("delete from outbox where json_extract(body,'$.runId')=?", r.id);
      r.removed = r.seq;
      r.task = "[expired]";
      r.spec = null;
      for (const key of [
        "productBrief",
        "technicalPlan",
        "obligations",
        "clarification",
        "implementation",
        "failure",
        "environmentRetries",
        "testBundle",
        "regressionTests",
        "feedback",
      ])
        delete r[key];
      r.steps = [];
      r.approved = null;
      r.reasons = [];
      r.error = null;
      r.gates = r.gates.map(({ id, outcome, digest, actor, at }) => ({
        id,
        outcome,
        digest,
        actor,
        at,
      }));
      r.artifacts = [];
      save(r);
      audit("retention", "purge", r.id, r.seq, null);
    }
    const keep = new Set(
      all(
        "select json_extract(a.value,'$.digest') digest from runs,json_each(runs.body,'$.artifacts') a",
      ).map((a) => a.digest),
    );
    for (const name of fs.readdirSync(root + "/objects"))
      if (/^[a-f0-9]{64}$/.test(name) && !keep.has(name))
        fs.unlinkSync(root + "/objects/" + name);
  });
  for (const { id } of all(
    "select id from runs where json_extract(body,'$.removed') is not null",
  ))
    fs.rmSync(root + "/" + id, { recursive: true, force: true });
}
export async function deliver() {
  const row = one(
    "select * from outbox where tries<6 and due<=? order by rowid limit 1",
    Date.now(),
  );
  if (!row) return false;
  try {
    const url = new URL(process.env.EXPORT_URL);
    if (url.protocol !== "https:" || !process.env.EXPORT_SECRET)
      throw Error("Exporter configuration");
    const signature = createHmac("sha256", process.env.EXPORT_SECRET)
      .update(row.body)
      .digest("hex");
    const result = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Event-Id": row.id,
        "X-Signature": "sha256=" + signature,
      },
      redirect: "error",
      body: row.body,
      signal: AbortSignal.timeout(5000),
    });
    if (!result.ok) throw Error("Delivery " + result.status);
    sql("delete from outbox where id=?", row.id);
  } catch {
    console.error(
      JSON.stringify({
        event: "export.failure",
        id: row.id,
        tries: row.tries + 1,
      }),
    );
    sql(
      "update outbox set tries=tries+1,due=? where id=?",
      Date.now() + 1000 * 2 ** row.tries + Math.random() * 500,
      row.id,
    );
  }
  return true;
}
if (import.meta.main) {
  let next = 0;
  while (true) {
    if (Date.now() > next) {
      sweep();
      next = Date.now() + 60000;
    }
    if (
      !(config("exportEnabled") ?? process.env.EXPORT_ENABLED) ||
      !(await deliver())
    )
      await wait(500);
  }
}
