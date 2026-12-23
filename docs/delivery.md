# Product-led delivery · workflow 2.0

In Workflows, open **Expert assignments**. Select additional specialists for PRD input, test authorship and final review. Every PRD contributor must review. The controller requires the organization’s core disciplines, including Release Engineering. Add a specialist under Agents, save the draft, assign the profile in Workflows and publish with a new version. Existing runs keep their snapshots.

## What runs

1. Product writes the user problem, journey, scope, exclusions, acceptance criteria and KMOs. A key measurable outcome has a metric, target and measurement method.
2. Architecture, Security, Compliance, Test and Release Engineering independently extend the same Product brief. The controller collects all configured reports, merges their requirements and flags conflicting IDs. The same Product profile then reviews all contributions in a read-only step. It groups related questions, reconciles competing proposals and recommends one answer per decision. Each source item must appear exactly once. Missing reports or invalid coverage stop approval. Approvers can edit any recommendation or restore it. Approval records the final answers and passes them to planning, implementation, testing and review. Existing pending PRDs can request this step without rerunning the experts.
3. Implementation writes a read-only technical plan. It then edits an isolated checkout, documents debt and produces a change summary. Git records the actual diff.
4. Post-implementation authors return executable tests and requirement links. The controller writes their files, commits them to the candidate and runs each configured test command. It also reruns tests authored in earlier rounds. Local checks must pass before any draft publication.
5. Test diagnoses failed checks using available evidence. A code diagnosis includes observed and expected results, the cause, corrective action and affected requirements. A confident environment diagnosis triggers one clean local retry on the same revision. The runner repeats the entire suite without spending a correction round. A second environment failure pauses for operator intervention. Retry tests on this revision repeats the checks after repair. Test defects, unresolved questions and uncertain causes pause for investigation. A failed Actions run supplies failed job and step metadata where available. Infrastructure errors without completed results stop for operator intervention.
6. Product and all configured reviewers assess the same tested revision independently. Reviewers must address their own requirements and Product requirements with evidence. All reports must arrive before the controller makes one review decision. A failed assessment, unresolved objection or nonpassing verdict prevents release. No implementation work can run while that group is open.
7. A correction receives one feedback packet containing the source revision, reasons, available diagnosis, checks and review reports. The next round starts at technical planning and repeats implementation, test authorship, checks and review. The default allows two correction rounds. Configure up to ten. At exhaustion the run pauses for investigation. It does not publish automatically.
8. Human release approval authorizes the final readiness check. It never authorizes deployment.

## Inspecting a run

The progress bar shows the active phase. Under Communication history, switch between rounds and select a participant to inspect received context, output, evidence and timestamp. Failed rounds link to the combined feedback packet. The durable journal includes handoff.received, handoff.sent, handoff.joined, tests.prepared and tests.failed events. A completed invocation can still recommend changes. The history captures controller-mediated inputs and outputs, never private reasoning.

## Running authored tests

In Integrations, configure a trusted test command for the selected task set. Put the literal argument `{testFile}` on its own line. For example, specify `node` on the first line and `{testFile}` on the second with a pinned Node image. Run from the repository root. The worker replaces that argument separately for each generated file. Existing check commands without this argument run once. A version 2 run requires at least one generated-test command. The built-in signed-addition demo supplies its own runner and simulated agent reports, and executes actual Git operations and Node assertions.

Generated tests are untrusted code. Live commands require an isolated Docker worker. Keep secrets out of the repository and test container. The controller checks report completeness, revision binding and decision rules. Human reviewers remain responsible for the accuracy of agent judgments.


### Risk and checkpoints

New runs automatically consider the repository and sensitive terms in the task. The operator can raise the risk level in New run. Local work uses local evidence. Elevated changes require independent risk, negative test and recovery evidence before release. The classification is a heuristic. Mandatory standards, expert reviews and test checks still apply at every level.

Planning questions return to Product for grouped recommendations and a human decision. The next planning attempt receives both the original resolution and the clarification. Implementation cannot start while the plan has blockers. Code and test failures follow the normal correction loop.

Agents record separate release obligations for human ownership, evidence governance and recovery attestations. These items stay visible through corrections. The release approver records the accountable owner and evidence reference for each item against the tested revision. Approval records a human attestation. It does not independently authenticate an external document. Technical findings and failed checks cannot be cleared by this form.

A previously interrupted local plan can be reused when its report passed, its digest matches the approval, and the only outstanding items are recognized ownership requirements explicitly due at release. The run keeps the original attempt and records the reuse. Other unresolved planning concerns go back to Product.

### Local calculator test isolation

For each standalone check, the worker stages a disposable copy of the clean revision outside the application package tree. It checks file hashes before and after execution, excludes Git metadata and rejects symbolic links. On macOS the sandbox permits private fixture writes and Node subprocesses with no network access. Other platforms use a container with a read-only source mount and private temporary storage. Use Node built-ins, os.tmpdir() for temporary fixtures and process.execPath for child tests. Each check starts from scratch.

The controller records commands, output, runtime and attempts. Recovery never executes a diagnostic agent's suggested shell commands, changes host settings or rewrites application code. Connected repositories continue to use configured Docker checks. Hosted CI and missing host dependencies may require an operator.
