# Verification and remaining scope

## Executed

- Node 26.11, TypeScript check and 31 automated tests. Coverage includes the Git fixture, five parallel roles, signed webhook deduplication, ambiguous Actions correlation, expired lease recovery, stale approvals, failing checks, review rework, escalation, secret masking, CLI fixture events, malformed lines, limits, process termination, SSE reconnection, cancellation, SQLite backup and artifact availability. The backup test reads the restored database against the original object store.
- Headless Google Chrome exercised workflow preview, run creation, both approvals, automatic rework, expert assignments, two test authors, round history, mobile layout and navigation.
- Live codex-cli 0.179.0-alpha.5.1 edited the isolated sample and produced a valid report with usage events. Other tests use fake providers.
- Earlier version 1 local load sample on Apple M4 Pro, 12 cores, 24 GiB RAM. 50 concurrent queued workflows, four scheduler loops, five fake agents per group, 50 SSE clients through specification approval. 2,800 events, 249 ms p95 client lag from event timestamp. 10,315 loopback run reads at 0.31 ms p95. No browser rendering, WAN or live provider traffic included.
- Compose syntax validated. Docker daemon unavailable. No live GitHub installation configured. GitHub CLI checkout has been exercised. Installation access, dispatch, webhook delivery, hosted Actions, production OIDC and a remote Ethogram receiver still require live verification.

## Remaining gaps against the PRD

This is a single-host preview. It is not production hardened.

- The scheduler serializes independent stages outside groups. Conditions support ancestor status only. Role defaults are bundled in code and pinned at run creation. No general template language, schema-driven custom report types, cross-run checkpoint reuse or distributed queue. A fork replays from the start. Specification changes require a fork. Agent repair is limited to invalid structured reviewer reports.
- Live GitHub integration needs controlled end-to-end testing, especially rate limits, dispatch timeouts, reruns, merge SHA evidence and job pagination. No continuous post-completion rollback of readiness or full squash-merge reconciliation. Webhooks are recorded while polling drives active runs. Live Codex uses CLI sandbox permissions and needs additional host isolation. Docker checks require an external worker environment. No S3 backend.
- Check tasks accept ordered argument arrays with working directory and timeout. Generated file collection, structured test parsers, flaky attempt classification and per-task network or shell profiles remain incomplete. No independent circuit breaker or hard mid-generation token cutoff.
- The interface provides stage cards, editable fields, raw YAML, attempt panels and JSON evidence. Detailed requirement-to-test mapping, version diffs, full graphical dependency editing, policy simulation, installation discovery, fine-grained dashboards and some pagination controls are incomplete. Users supply OIDC tokens manually. Price estimates use optional PRICES with version and models keyed by model ID with input/output USD per million. No billing reconciliation.
- OpenAPI covers routes with generic response types. Claude Code routing and both authentication modes were tested with executable fixtures. Live Claude requests and real API keys remain unverified. Hermes is unavailable. No external notification integration beyond event export. Redaction is best effort. Production isolation, audit anchoring, full restore rehearsal, metadata deletion, SSO and failure injection need further validation.
