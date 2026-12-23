# Ethogram v1

Read GET /api/v1/runs/{id}/events?cursor=0&limit=100. Each result has events and cursor. Read GET /api/v1/runs/{id}/stream with Accept text/event-stream and Authorization Bearer. Send Last-Event-ID or cursor for exclusive replay. GET /api/v1/agent-sessions/{id}/events scopes history to one session. Exact role and type filters retain the original sequence. A filtered sequence can have gaps. Deduplicate by eventId. Heartbeats arrive at ten seconds and subscriptions rotate at one minute. Reauthorize on reconnect. HTTP 410 means reload the run snapshot and restart at its retained cursor.

```sh
curl -N -H "Authorization: Bearer $TOKEN" -H "Last-Event-ID: 3" "http://127.0.0.1:8787/api/v1/runs/$RUN/stream"
```

The [schema](../schemas/event.json) defines the envelope. Sequence is per run, stored before delivery. Producer identifies the step, attempt, session, role, model and provider when available. The local fixture provider is fake. Agent sessions emit agent.started, agent.tool.requested, agent.tool.completed, agent.native, model.usage.observed and agent.ended as observed. Missing usage is unknown. No private reasoning or command bodies are exported. The journal also records context.prepared, artifact.created, finding.raised, gate.evaluated, approval.requested, approval.decided, rework.requested, provider.error, budget.exceeded, ci.status.changed, run.* and step.*. Unknown native types retain metadata. Consumers must ignore additional fields. Breaking changes require another major version and migration.

Set EXPORT_ENABLED=1 for every writer. Only maintenance needs EXPORT_URL and EXPORT_SECRET. It sends HTTPS POST with X-Event-Id and X-Signature equal to sha256= followed by hexadecimal HMAC-SHA256 over the exact body. Require a 2xx acknowledgment. After six failed attempts rows remain in outbox with tries=6 until retention. Inspect Administration before requeueing. Delivery can duplicate or reorder. Behavioral scoring belongs downstream.
