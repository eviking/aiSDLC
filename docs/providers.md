# Provider setup

Run live tests only in a disposable environment you control. Keep the local launcher separate.

## Model providers

Open **Providers** as administrator. Configure each service once and pick a default model. Under **Agents**, choose **Review & edit**, select the provider, select the model and apply. Publish a new workflow version. A profile set to the provider default resolves its model at run creation. Switching billing mode stops further invocations on a pinned run until restored or forked. The local signed-addition demo always uses the deterministic agent fixture.

- **OpenAI via Codex** uses the worker's `codex login` ChatGPT session or a saved OpenAI key passed only to `codex exec` as CODEX_API_KEY. The worker reads visible entries from the CLI's cached model catalog. The adapter accepts 0.179.x and 0.180.x. See [Codex authentication](https://developers.openai.com/codex/auth) and [noninteractive usage](https://developers.openai.com/codex/noninteractive).
- **Anthropic via Claude Code** uses the worker's `claude auth login` session or a saved ANTHROPIC_API_KEY with bare mode. Install Claude Code 2.x with restricted mode and strict MCP configuration. The adapter limits tools to file reading, glob and grep, plus edit and write during implementation. It consumes stream-json results. The subscription list offers sonnet, opus and haiku aliases. See [Claude plan usage](https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan) and [CLI reference](https://code.claude.com/docs/en/cli-reference).

Use **Check sign-in** after signing into the relevant CLI under the worker OS account. Status identifies the login method, not plan tier or quotas. In API key mode, **Refresh models** requests the provider's model list using the saved key. Model availability and CLI compatibility depend on your account and installed version. Additional IDs can be supplied in Configure. Subscription and API usage are billed separately. There is no automatic fallback. All authorized live users of the installation share the selected worker credentials. Use personal subscriptions only on a dedicated personal worker as permitted by the provider.

Keys are write-only in the UI and encrypted using AES-256-GCM. For production, set PROVIDER_MASTER_KEY to the same secret-manager-provided base64 encoding of 32 random bytes on API and worker. Use TLS. In local development a mode-0600 key is created in DATA/provider.key. Anyone with the whole local data directory can decrypt the keys. Protect the directory and backups. Keep workers isolated from secrets, unrelated repositories and host credentials. Never enter keys in prompts or YAML. Live work needs a separately configured worker, GitHub installation and test environment.

## GitHub

Use a test GitHub App installed only on an allowlisted sandbox repository. Supply GH_APP_ID, GH_PRIVATE_KEY with escaped newlines, and a distinct GH_WEBHOOK_SECRET through protected environment injection. Configure the API and worker with REPOSITORIES. Use numeric IDs. Example values are illustrative.

```json
[{"id":123,"installation":456,"name":"owner/sandbox","branch":"main","workflow":"ci.yml","required":["test"],"operations":["publish-draft-and-observe","mark-ready-and-confirm"]}]
```

Read metadata, contents, checks, pull requests and Actions. Only authorize contents and pull request writes on a sandbox configured to publish. The App private key can mint write tokens even from the API host. Use a token broker before production. Test read access via `LIVE_SMOKE=yes node tests/live.ts github`. No live PR is created by this test.

Configure TASK_SETS on the worker, for example `{"repository-checks":[{"image":"node:26.11.0-bookworm","args":["node","{testFile}"],"timeout":60}]}`. Pin trusted images by digest for real workloads. Use a dedicated worker with Docker CLI and engine. The checkout is mounted read-only in /src. No network is enabled for checks.

Use a single push or pull_request trigger per workflow and SHA. For dispatch-only workflows enable Actions write and add `"dispatch":{"files":["ci.yml"],"refs":["aisdlc/*"]}` to that repository. Accept task_id as a workflow_dispatch input. Unknown outcomes preserve an operation ledger and require reconciliation. Polling inspects jobs and required named check runs. Ambiguous matches, changed bases and foreign heads stop execution. Synthetic merge tested SHA remains unknown without evidence. No merge or deployment is performed.

Point push, pull_request and workflow_run deliveries to POST /api/v1/webhooks/github. The receiver verifies [GitHub signatures](https://docs.github.com/en/webhooks/using-webhooks/validating-webhook-deliveries) over raw bytes and deduplicates delivery IDs. Polling [Actions runs](https://docs.github.com/en/rest/actions/workflow-runs) drives execution. Do not grant secrets to untrusted code or use pull_request_target to execute contributions. Keep branch protection enabled.
