# aiSDLC

A single-host workflow controller with an HTTP API, SQLite journal, independent execution workers, retention service and browser workspace. [Architecture decision](docs/ADR.md) · [Operations and trust boundaries](docs/operations.md) · [Provider setup](docs/providers.md) · [Event contract](docs/events.md) · [Validation](docs/validation.md)

## GitHub projects

Use **Integrations → Connect GitHub repository** to check out a branch and propose a project team. Edit the team's definitions and prompts in **Agents**, then launch a delivery from **New run**. Passing changes open a draft pull request. See [GitHub setup, checks and publication](docs/github.md).

The overview groups runs by project and status. Select a stage to inspect the work behind it. Each run also has dedicated views for agent history, evidence and events.

## Local demo

Use Node 26.11, npm and Git. Run from the repository root.

```sh
npm ci
npm run demo
```

Open http://127.0.0.1:8787. The launcher starts three processes with a local administrator and creates a run on the first launch. It stores data under .data/demo. Stop with Ctrl+C. Never expose local identity mode on a public interface.

### Run your own task

Choose **New run → Local calculator · live agents**, enter a request such as “Add support for multiplication” and confirm model usage. Configure sign-in or API keys under Providers first. The worker starts each run from a separate copy of the calculator and uses the workflow’s models. The local project skips GitHub CI and publication. Generated tests use the macOS sandbox or Docker with the Node 26.11.0 image on other systems. Choose a connected repository to work on another project.

For previous scripted runs, **Retry with live agents** copies the original task into a new run and preserves the old record. The scripted walkthrough only accepts the fixed addition task and consumes no model quota.

### Follow the scripted walkthrough

1. Open Approvals and inspect the Product PRD, key measurable outcomes and specialist contributions. Approve the specification.
2. The seeded demonstration exercises a failed test, a code correction and two independent review objections. Select participants in Communication history to inspect their inputs and reports. Compare rounds and read the consolidated feedback.
3. After unanimous review, approve the tested revision. Git and Node tests run locally. Agent reports, publication and hosted CI are simulated.

See [Product-led delivery](docs/delivery.md) for configuration, retry semantics and the generated-test runner.

Alternatively run `docker compose up --build` and create the first run manually. The Compose stack targets the fixture only. The live worker needs additional isolation and dependencies.

## Development

```sh
npm run typecheck
npm test
npm run browser
node tests/load.ts
```

The browser test needs Google Chrome installed. Tests use temporary directories. For separate processes use `npm run worker`, `npm run maintenance` and `AUTH_MODE=local npm start` in separate shells with the same DATA. Only demo mode should use local identity. Environment variables must be exported before startup.

## Interfaces

- [Workflow schema](schemas/workflow.json), [seed](seed.yaml), [role defaults and validation](workflow.ts), [report](schemas/discipline-report-v1.json), [context](schemas/context-v1.json)
- [OpenAPI](openapi.json), [event](schemas/event.json), [adapter interfaces and Codex](adapters.ts), [GitHub App](github.ts), [database migration](001.sql)

Workflows are immutable on publication. Edit a draft, change the version, preview the plan and publish. YAML and JSON are accepted. Conditions use `when: {stage: prior-id, status: succeeded}` or skipped, limited to ancestors. The scheduler orders stages topologically, with bounded concurrency inside groups. Profile tools are restricted to read-only except during implementation. A policy can omit ci for an explicitly local graph. Disabled dependencies must be removed or rewired.

This is an initial implementation. Review [remaining gaps](docs/validation.md) before using private repositories or live writes.

## Configuration workspace

[Providers](http://127.0.0.1:8787/#Providers) manages OpenAI and Claude Code connections. Choose subscription sign-in or API key, then select the provider and model per agent. See [authentication and storage](docs/providers.md).

[Agent rules, definitions, guidelines and prompts](docs/agents.md) describe the seven built-in disciplines. Use Agents to add product guidance, Workflows to edit stages and limits, and Policies to require additional evidence across all repositories. Workflow drafts are shared between Agents and Workflows. Save the draft before navigating away. Use a new version when publishing.

Administrators can edit users, repository grants and retention under Administration. Integrations manages GitHub installations, publication permissions, check tasks, model prices and outbound delivery. Saved integration settings take precedence over environment defaults. Credentials, trusted exporter destination, authentication bootstrap and host isolation remain deployment settings. The credential-free launcher does not load live credentials. See [providers](docs/providers.md) before running live checks.
