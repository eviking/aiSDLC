# GitHub projects

## Connect a project

1. Open **Integrations → Connect GitHub repository**. Paste a github.com repository URL or owner/repository. Leave the branch blank for the default branch. The repository must have at least one commit.
2. For local development sign in to GitHub CLI on the host with `gh auth login`. The API and worker need access to that sign-in. For a managed deployment supply GH_APP_ID and GH_PRIVATE_KEY on both processes and enter the installation ID. The App needs repository contents and pull request write access, and Actions and checks read access. Restrict installations to intended repositories.
3. Choose **Check out and analyze**. The API resolves the branch, checks out a temporary shallow copy and verifies its revision. It inspects paths, package metadata and Actions job names without executing project scripts. It removes the copy after analysis. The scan uses deterministic rules and does not send source to a model.
4. Review the proposed team. Every project retains the required disciplines. Detected UI, API, database, infrastructure and mobile areas can add specialists to requirements and review. Review any proposed defaults against the project before publishing. The application stores a separate workflow, drafts, agent settings and version history for each connected repository. Provider connections and mandatory organization standards are shared.
5. Select **Draft only** or an Actions workflow. Check the workflow triggers on draft PRs or pushes to aisdlc branches. Supply exact required check names, including matrix variations. In draft-only mode the workflow ends with a draft after local verification and expert review. It never claims hosted CI or release approval.
6. Configure checks. Each Docker command runs without a network in its own container, with a read-only checkout. Use a trusted image with dependencies already installed. Add the project's regression suite and a command with a separate `{testFile}` argument to run each generated test. Suggested Node and Python images are starting points. Adjust commands and images for other stacks. Local macOS users can opt into isolated standalone Node .mjs checks when no external dependencies are needed.
7. Authorize draft publication and save. **Agents** opens in the project scope. Select **Review & edit** to change definitions, prompts, rules, guidelines or model selection. Publish an unused version to apply changes to future runs. **Refresh & configure** repeats analysis. Existing published profiles stay intact. Optional regeneration creates an editable draft.

## Delivery

Choose the project in **New run**. A run pins its workflow, profiles, repository settings and base commit. The worker performs a fresh checkout. It writes the candidate and independent tests, then runs the configured local checks. Failed local tests are diagnosed before publication.

After passing local checks the worker pushes to a dedicated aisdlc branch, opens one draft against the selected base, and links it in the run. Corrections update that branch. Publication stops on unexpected remote history or base drift. An Actions-backed run verifies jobs for the exact candidate and checks for stale approvals before marking the PR ready. The application never merges automatically.

Treat connected source as untrusted. Use a dedicated worker for trusted repositories, limit GitHub access and review all generated changes. Local CLI mode uses the account's existing permissions. The managed GitHub App path scopes installation tokens to a repository. The workspace remains a single-host preview.
