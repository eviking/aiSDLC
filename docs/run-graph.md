# Runs graph processing and recovery

COMPLIANCE-001–006, PERSISTENCE-001–007, RELEASE-001–006 and PLATFORM-001–006.
Approved subject `31e6ea4930ba3adb3bdeb01f6f761119c7cd870e04d6045c533a9ec28d27f404`,
base `bf9bc4cd71b7a8fae2b156b870d2a8c19dd7b646`. This record accompanies the candidate diff. The controller must bind it to the final reviewed SHA and invalidate affected results on changes.

## Processing

Repository readers monitor and investigate their authorized runs. The existing authenticated run detail GET supplies every graph field.

| Display | Recorded source |
| --- | --- |
| Run, version, state and current position | id, workflow.version, status, index |
| Stage and incoming arrows | stages[].id and dependsOn, with kind and requiredRole for gates |
| Execution | steps[].stage, kind, role or member, stepExecutionId, attempt, cycle, status and existing report, routing and reuse presentation rules |
| Approval | gates[].id, stepExecutionId, role and outcome |
| On-demand detail | selected step report and findings, matched artifact names and IDs via producer.stepExecutionId, selected gate subject and decision record |

The graph keeps its selection in memory. The existing event log and same-origin stream or polling trigger refreshes. No graph collection, telemetry, third-party transfers, browser storage, database changes or new consent purpose. Explicit downloads still require repository access and generate a download audit record. The admin audit endpoint remains restricted to administrators. Viewing a gate does not confer decision authority.

The existing maintenance sweep uses configured days (initially 30) for terminal history. It deletes events and outbox entries, clears steps and artifacts, removes unreferenced objects and retains a run tombstone including gate ID, outcome, digest, actor and time. Snapshot revalidation also checks removal without a sequence change. See maintenance.ts and docs/operations.md for sweep and backup boundaries. Residual retention duration, deletion procedure and authority, permitted audit roles and the accountable processing owner require the human release record.

## Evidence procedure

Run each tests/graph*.mjs with Node 26.11.0 in a separate disposable copy. graph-api uses private SQLite, real request handlers and doubles for identity and unused parsers. graph-ui simulates DOM events. Neither establishes real OIDC, native keyboard, layout or paint results. The standalone graph-browser check validates the fixture only.

For the separate packaged job, serve the immutable candidate on an isolated origin with external egress disabled. Use the existing Playwright development harness and a fresh context per engine. Pass the page and origin without a trailing slash to the exported exercise function in tests/graph-browser.mjs. For example, with the reference Chrome installation and GRAPH_ORIGIN set to the isolated service, run

```sh
node --input-type=module <<'JS'
import {chromium} from "playwright-core";
import {exercise} from "./tests/graph-browser.mjs";
const browser=await chromium.launch({channel:"chrome"});
try { await exercise(await browser.newPage(),process.env.GRAPH_ORIGIN,true); }
finally { await browser.close(); }
JS
```

Repeat interaction checks on Firefox and WebKit, at 200% browser zoom and in forced colors where available. Check focus, long labels, scroll containment, history back/forward, existing handoffs and approval constraints. Record machine, browser build and timing results for 100 stages, 1,000 executions and 100 linked approvals at five notifications per second for 60 seconds. Require p95 initial render at most 2 seconds and refresh at most 500 ms from snapshot receipt. Keep the timed browser run outside the 60-second Node worker.

Build twice from clean copies with identical recorded Node base digest and package lock using the existing Dockerfile. Compare sha256sum public/app.js public/app.css public/graph.js public/run-live.js and npm ls --omit=dev --all inside both images. Record redacted UTC results, CI jobs, attempt IDs, head and tested SHAs, immutable digests, review and exceptions including authority, scope and expiry. Missing results remain unknown.

## Isolated rollout and recovery procedure

Record recovery owner and verified previous and candidate image digests. Use isolated representative state, idle writers and the same API configuration. Point a temporary Compose override at the candidate API image by digest. Run `docker compose -f compose.yaml -f candidate.yaml up -d --no-build --no-deps api`. Smoke check existing and fresh clients, current updates, historical links, repeated executions, handoffs, denied reads and approval history. Compare runs, ordered events, approvals, audit, outbox and leases before and after read-only navigation. Test explicit downloads separately because they are audited.

Stop on disclosure, mutation, wrong association, loss of Runs functionality or any failed smoke check. Restore the verified API image with `docker compose -f compose.yaml -f previous.yaml up -d --no-build --no-deps api`. Repeat the same checks including a fresh page load to restore the previous UI. Keep the volume, configuration, worker and maintenance services unchanged. No reverse migration, replay, approval resubmission or state deletion is needed. Attach actual commands and observations before wider exposure. These steps describe a rehearsal and do not attest to its execution.

## Local observation at 2026-12-25 09:37:09 UTC

Node 26.11.0 exited successfully for all four graph scripts in separate temporary copies without node_modules. The API fixture observed 401, 403 and indistinguishable 404 denials, stream closure on repository revocation, unchanged persisted rows before explicit download, an audited authorized download, removal of the unreferenced object, 404 after removal, 410 on the expired cursor and retained approval metadata. No fixture payloads are included here. Type checking passed. The existing core, governance, policy and standards suites reported 20 passes with zero skips or failures.

The local SHA-256 of concatenated file bytes in the following order was `80d96e09967756dcd3baee08c2ac0442bfd93cbbdc29a4daaa0de3175e003f34`.

1. api.ts
2. public/app.css
3. public/app.js
4. public/graph.js
5. public/run-live.js
6. tests/graph-api.mjs
7. tests/graph-browser.mjs
8. tests/graph-ui.mjs
9. tests/graph.mjs

Chrome exited during launch and Docker had no reachable daemon socket. Browser interactions, performance, production builds, rollout and rollback remain unverified. This local digest covers only the listed source and test files. The exact release commit, CI, review and artifact evidence remain separate.
