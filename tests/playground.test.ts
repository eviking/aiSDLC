import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
process.env.DATA = fs.mkdtempSync("/tmp/aisdlc-playground-");
const { testCommand } = await import("../playground.ts");
const { command } = await import("../adapters.ts");
test(
  "local Node checks run in a read-only sandbox",
  { skip: process.platform !== "darwin" },
  async () => {
    const dir = process.env.DATA + "/checkout";
    fs.cpSync("playground", dir, { recursive: true });
    const run = async (file) => {
      const o = await command(
        testCommand(dir, file),
        dir,
        new AbortController().signal,
        10,
      );
      assert.equal(o.code, 0, o.stderr);
    };
    await run("check.mjs");
    fs.writeFileSync(
      dir + "/aisdlc-1.test.mjs",
      `import fs from 'node:fs'
 import assert from 'node:assert/strict'
 assert.throws(()=>fs.writeFileSync('sum.js','changed'))
 assert.throws(()=>fs.readFileSync('../db'))
 console.log('passed')`,
    );
    await run("aisdlc-1.test.mjs");
  },
);
test(
  "isolated checks support temporary fixtures and Node children without exposing the host checkout",
  { skip: process.platform !== "darwin" },
  async () => {
    const { isolatedCheck } = await import("../playground.ts");
    const dir = process.env.DATA + "/nested/project";
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      process.env.DATA + "/nested/package.json",
      "invalid ancestor",
    );
    fs.cpSync("playground", dir, { recursive: true });
    fs.writeFileSync(
      dir + "/aisdlc-example.test.mjs",
      `import {sum} from "./sum.js"
 import fs from "node:fs"
 import os from "node:os"
 import {spawnSync} from "node:child_process"
 import assert from "node:assert/strict"
 assert.equal(sum(1,2),3)
 const tmp=fs.mkdtempSync(os.tmpdir()+"/fixture-")
 fs.writeFileSync(tmp+"/sample.mjs","console.log('ok')")
 const o=spawnSync(process.execPath,["sample.mjs"],{cwd:tmp,env:{},encoding:"utf8"})
 assert.equal(o.status,0,o.stderr)
 assert.equal(o.stdout.trim(),"ok")
 assert.throws(()=>fs.writeFileSync('../outside','fail'))
 assert.throws(()=>fs.readFileSync(${JSON.stringify(dir + "/sum.js")}))
 assert.throws(()=>fs.writeFileSync('sum.js','fail'))
 console.log(tmp)`,
    );
    const run = (file) =>
      isolatedCheck(dir, file, new AbortController().signal, 10, command);
    const result = await run("aisdlc-example.test.mjs");
    assert.equal(result.code, 0, result.stderr);
    assert.ok(!fs.existsSync(result.stdout.trim()));
    fs.symlinkSync("/etc/hosts", dir + "/link");
    await assert.rejects(run("check.mjs"), /regular files/);
  },
);
