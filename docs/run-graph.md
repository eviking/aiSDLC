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

For TEST-010 and RELEASE-003, serve the immutable candidate on an isolated origin with external egress disabled. Set GRAPH_ORIGIN to that origin without a trailing slash. From the reviewed checkout with development dependencies and compatible browsers installed, run `node tests/graph-packaged.mjs --packaged`. It requires both independent exercises (cycle 0 test-3 and cycle 1 test-2) and the repository exercise. Each runs in its own context against the same packaged assets with synthetic API responses. An import error or assertion failure fails the job. Plain Node execution only checks fixtures and imports.

For IMPLEMENTATION-002 and TEST-011, verify that a second expired poll at cursor 9 leaves updates delayed when the replacement is still at 9. Retry with the removed snapshot at 10 and verify one subscription and cleared history.

For IMPLEMENTATION-003 and TEST-012, retain 20 initial samples and schedule all 300 notifications 200 ms apart. Record notifications, distinct received sequences, confirmed renders, duplicate receipts and notifications coalesced before receipt. Each new sequence must have a fresh unique fixture execution node for exec-0 with the expected label and background and the exact update marker across two consecutive animation frames. Measure from decoded detail receipt through confirmation on the second frame using the browser clock. Fail any unconfirmed sequence after the five-second drain. Retain both p95 values in milliseconds, browser version and reference host OS, CPU and memory. The offline graph-accounting test replays synthetic frames and cannot establish native performance.

The headed runner prompts for native zoom using the browser menu. Automated runners can call `packaged(browser, origin, setZoom)` with an engine-specific native zoom driver. Record actual browser builds and native zoom settings. Require 320, 480, 800 and 1280 CSS pixels at both 100% and 200%. Viewport resizing alone cannot establish zoom. Keep unsupported browser or forced-color results explicit. Capture the per-engine interaction, zoom and forced-color results separately from the Chromium benchmark. Record machine, browser build and timing results for 100 stages, 1,000 executions and 100 linked approvals at five notifications per second for 60 seconds. Require p95 initial render at most 2 seconds and refresh at most 500 ms from snapshot receipt. Keep the timed browser run outside the 60-second Node worker.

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

## Rework observation at 2026-12-26 11:39:17 UTC

TEST-009 and TEST-010 were exercised locally on uncommitted changes over
`0d9f272410485bbead7fd8b197fede8f4e42b022`. The SHA-256 of the concatenated
bytes of public/run-live.js followed by tests/graph*.mjs in C locale filename
order was `461c590c69e82fb1e82e7d033c7f3d28c6c1f769710e3da5786abfbd7b58af30`.

Independent test-1 reproduced cursor 3 instead of 9 before repair. All four
unchanged independent files and six graph .mjs files exited zero under Node
26.11.0 in separate disposable copies without dependencies. The private SQLite
check exercised maintenance expiry, snapshot recovery and resumed polling with
unchanged retained rows. Denial and revocation checks used synthetic identities.
Recovery uses the same authorized run read, keeps only watcher-local state and
introduces no new storage, transfer, retention interval or migration.

Four additional TypeScript suites initially lacked ajv in dependency-free
copies. A subsequent copy lacked the playground fixture. With the offline
locked install and fixture present, type checking succeeded and core,
governance, policy and standards reported 20 passes and zero skips.
Two clean local production installs matched on graph asset manifests and
resolved dependency trees. Only the npm root directory names differed.
The Docker daemon was unavailable. No native browser, accessibility, zoom,
benchmark, image build, rollout or rollback results were obtained in this
session. The controller must record those separately for the reviewed revision.
