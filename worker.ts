import {
  classify,
  escalate,
  guidance,
  planningConcerns,
  recordObligations,
} from "./governance.ts";
import fs from "node:fs";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import {
  root,
  uuid,
  now,
  json,
  hash,
  one,
  all,
  sql,
  tx,
  get,
  save,
  artifact,
  emit,
  rewind,
  localEnvironmentFailure,
  retryChecks,
  clean,
  config,
} from "./store.ts";
import { check, validateReport, blockers } from "./workflow.ts";
import { phaseBrief } from "./delivery.ts";
import { run, command, agents, probe } from "./adapters.ts";
import { github, observe } from "./github.ts";
const gitEnv = {
  GIT_AUTHOR_NAME: "aiSDLC",
  GIT_AUTHOR_EMAIL: "worker@example.invalid",
  GIT_COMMITTER_NAME: "aiSDLC",
  GIT_COMMITTER_EMAIL: "worker@example.invalid",
};
import { isolatedCheck } from "./playground.ts";
const fixture = path.resolve(root, "sample");
export async function init() {
  for (const source of ["sample", "playground"]) {
    const fixture = path.resolve(root, source);
    if (!fs.existsSync(fixture + "/.git")) {
      fs.cpSync(source, fixture, { recursive: true });
      for (const args of [
        ["init", "-b", "main"],
        ["add", "."],
        ["commit", "-m", "Fixture"],
      ])
        await run(
          ["git", ...args],
          fixture,
          new AbortController().signal,
          gitEnv,
        );
    }
    sql(
      "insert or replace into config values(?,?)",
      source === "sample" ? "base" : "playgroundBase",
      json(
        await run(
          ["git", "rev-parse", "HEAD"],
          fixture,
          new AbortController().signal,
        ),
      ),
    );
  }
}
export async function tick() {
  const owner = uuid(),
    abort = new AbortController(),
    signal = abort.signal;
  const r = tx(() => {
    const row = one(
      "select id from runs where lease<? and json_extract(body,'$.status') in ('queued','running') order by lease,rowid limit 1",
      Date.now(),
    );
    if (!row) return;
    const r = get(row.id);
    if (r.status === "running") {
      for (const s of r.steps.filter((s) => s.status === "running"))
        s.status = "interrupted";
      emit(r, "step.interrupted");
    }
    r.status = "running";
    emit(r, "run.running", { index: r.index });
    save(r);
    sql(
      "update runs set owner=?,lease=? where id=?",
      owner,
      Date.now() + 15000,
      r.id,
    );
    return r;
  });
  if (!r) return false;
  function persist(fn) {
    return tx(() => {
      if (one("select owner from runs where id=?", r.id).owner !== owner) {
        abort.abort();
        throw Error("Lease lost");
      }
      fn();
      save(r);
    });
  }
  const timer = setInterval(() => {
    if (
      !sql(
        "update runs set lease=? where id=? and owner=?",
        Date.now() + 15000,
        r.id,
        owner,
      ).changes
    )
      abort.abort();
  }, 1000);
  r.risk ??= classify(r.repo, r.task);
  const stage = r.stages[r.index],
    cycle = r.cycle,
    limits = r.workflow.defaults;
  const workspace = path.resolve(root, r.id),
    dir = workspace + "/" + cycle;
  const git = (...a) => run(["git", ...a], dir, signal, gitEnv);
  const reports = (phase) =>
    r.steps
      .filter(
        (s) =>
          s.report &&
          s.status === "succeeded" &&
          s.phase === phase &&
          (phase === "refine" || s.cycle === cycle),
      )
      .map((s) => s.report);
  const delivery = r.workflow.schemaVersion === "2.0";
  const currentSteps = (phase) =>
    r.steps.filter(
      (x) => x.phase === phase && x.cycle === cycle && x.status === "succeeded",
    );
  const readText = (id) =>
    fs.readFileSync(
      path.join(root, "objects", r.artifacts.find((a) => a.id === id).digest),
      "utf8",
    );
  // Test authors return source as data. Only the controller creates files, at
  // reserved paths unique to this run and attempt, after all authors finish.
  async function captureTests() {
    if (r.testBundle) return;
    const authors = currentSteps("write-tests");
    check(authors.length === stage.members.length, "Waiting for test authors");
    const files = authors.flatMap((s) =>
      s.report.tests.map((t, i) => ({
        path:
          "aisdlc-" +
          r.id +
          "-" +
          cycle +
          "-" +
          s.member +
          "-" +
          i +
          ".test." +
          t.extension,
        content: t.content,
        requirementRefs: t.requirementRefs,
        member: s.member,
      })),
    );
    check(
      files.length && files.length <= 64,
      "Expected 1 to 64 generated tests",
    );
    check(
      r.productBrief.requirements.every((q) =>
        files.some((f) => f.requirementRefs.includes(q.id)),
      ),
      "Generated tests must cover every Product requirement",
    );
    const original = r.sha;
    const ref = "refs/heads/tested-" + cycle;
    const prior = await git("ls-remote", workspace, ref);
    if (prior) await git("checkout", "--detach", prior.split(/\s/)[0]);
    else {
      check(
        (await git("rev-parse", "HEAD")) === original,
        "Reconcile interrupted test capture before retrying",
      );
      for (const file of files) {
        const target = path.join(dir, file.path);
        if (fs.existsSync(target)) {
          check(
            fs.lstatSync(target).isFile() &&
              fs.readFileSync(target, "utf8") === file.content,
            "Generated test file collision",
          );
        } else fs.writeFileSync(target, file.content, { flag: "wx" });
      }
      await git("add", "-f", "--", ...files.map((f) => f.path));
      await git("commit", "-m", "Independent tests for " + original);
      await git("push", workspace, "HEAD:" + ref);
    }
    const sha = await git("rev-parse", "HEAD"),
      diff = await git("diff", r.baseSha, sha);
    persist(() => {
      r.sha = sha;
      r.testBundle = files.map(({ content, ...f }) => f);
      r.regressionTests = [...(r.regressionTests || []), ...r.testBundle];
      r.diff = artifact(r, "diff", diff);
      for (const author of authors)
        r.links.push({
          sessionId: author.sessionId,
          commitSha: sha,
          confidence: "confirmed",
          evidence: author.output,
        });
      emit(r, "tests.prepared", { sha, original, files: r.testBundle });
    });
  }
  let emitGate,
    rerouted = false;
  async function execute(member?) {
    const p = r.profiles.find((p) => p.id === member),
      phase = stage.task || stage.kind;
    const producer = {
      kind: p ? "agent" : stage.kind,
      stepExecutionId: uuid(),
      attempt:
        1 +
        r.steps.filter((s) => s.stage === stage.id && s.member === member)
          .length,
      role: p?.role,
      model: p ? (r.repo.demo ? "fixture" : p.model) : undefined,
      provider: p ? (r.repo.demo ? "fake" : p.provider) : undefined,
      sessionId: p ? uuid() : undefined,
    };
    const s: any = {
      ...producer,
      stage: stage.id,
      member,
      phase,
      cycle,
      status: "running",
      started: now(),
    };
    const send = (type, payload) =>
      persist(() => {
        if (payload.usage) {
          s.usage = payload.usage;
          const price = r.prices?.models?.[s.model];
          if (
            price &&
            Number.isFinite(s.usage.input_tokens) &&
            Number.isFinite(s.usage.output_tokens)
          )
            s.estimatedUSD =
              (s.usage.input_tokens * price.input +
                s.usage.output_tokens * price.output) /
              1e6;
        }
        if (type === "github.pull_request") r.pull = payload;
        if (payload.nativeSession) s.nativeSession = payload.nativeSession;
        if (type === "ci.status.changed" && payload.actionsRunId) {
          const link = r.links.find(
            (l) =>
              l.actionsRunId === payload.actionsRunId &&
              l.runAttempt === payload.runAttempt,
          );
          if (link) Object.assign(link, payload);
          else r.links.push(payload);
        }
        emit(r, type, payload, producer);
      });
    const attach = (name, v) => artifact(r, name, v, producer);
    persist(() => {
      r.steps.push(s);
      emit(r, "step.started", { stage: s.stage }, producer);
    });
    try {
      if (
        (delivery && phase === "diagnose" && !r.failure) ||
        (delivery &&
          stage.operation === "publish-draft-and-observe" &&
          !r.checks?.pass) ||
        (stage.when &&
          r.steps.findLast((x) => x.stage === stage.when.stage)?.status !==
            stage.when.status)
      ) {
        s.status = "skipped";
        return;
      }
      if (p) {
        const writing = phase === "implement";
        if (writing && fs.existsSync(dir)) {
          check(
            !r.sha,
            "Interrupted after candidate capture. Fork for independent reconciliation",
          );
          fs.renameSync(dir, dir + "-interrupted-" + uuid());
        }
        const cwd = writing ? dir : workspace + "/" + producer.stepExecutionId;
        await run(
          ["git", "clone", "--no-local", "--no-checkout", workspace, cwd],
          workspace,
          signal,
        );
        await run(
          ["git", "checkout", "--detach", r.sha || r.previous || r.baseSha],
          cwd,
          signal,
        );
        const changedFiles = r.sha
          ? await run(
              ["git", "diff", "--name-only", r.baseSha, r.sha],
              cwd,
              signal,
            )
          : "";
        const diff = r.diff
          ? fs
              .readFileSync(
                root +
                  "/objects/" +
                  r.artifacts.find((a) => a.id === r.diff).digest,
                "utf8",
              )
              .slice(0, 50000)
          : null;
        const assigned = (r.policy.standards || []).filter(
          (x) =>
            x.role === p.role &&
            ["verify", "release-readiness"].includes(phase),
        );
        const evidenceMap = Object.fromEntries(
          r.artifacts
            .filter(
              (a) =>
                a.cycle === cycle &&
                a.revision === r.sha &&
                ["diff", "checks", "ci"].includes(a.name),
            )
            .map((a) => [a.name, a.id]),
        );
        const c = {
          delivery,
          risk: r.risk,
          project: r.repo.analysis
            ? {
                name: r.repo.name,
                branch: r.repo.branch,
                analysis: r.repo.analysis,
                checks: r.repo.tasks,
              }
            : undefined,
          releaseObligations: r.obligations || [],
          planningIssue: stage.clarification ? r.clarification : undefined,
          openItems:
            phase === "reconcile"
              ? (stage.clarification
                  ? r.clarification.items
                  : r.spec.questions
                ).map((text, i) => ({ id: i + 1, text }))
              : undefined,
          productBrief: phase === "refine" ? r.productBrief : undefined,
          technicalPlan: r.technicalPlan,
          implementation: r.implementation,
          testFiles: r.regressionTests,
          failure: r.failure,
          environmentRetries: r.environmentRetries?.filter(
            (x) => x.revision === r.sha,
          ),
          feedbackPacket: ["plan", "implement"].includes(phase)
            ? r.feedback
            : undefined,
          testCommands:
            phase === "write-tests"
              ? r.repo.demo || r.repo.playground
                ? [["node", "{testFile}"]]
                : (r.taskSets || JSON.parse(process.env.TASK_SETS || "{}"))[
                    r.stages.find((x) => x.kind === "deterministic").taskSet
                  ]?.map((t) => t.args)
              : undefined,
          assignedRequirements:
            delivery && phase === "verify"
              ? [
                  ...new Set(
                    r.spec.contributions
                      .filter((o) => o.role === p.role || o.role === "product")
                      .flatMap((o) => o.requirements.map((q) => q.id)),
                  ),
                ]
              : undefined,
          assigned,
          evidenceMap,
          reviews:
            phase === "release-readiness" ? reports("verify") : undefined,
          exceptions: phase === "release-readiness" ? r.exceptions : undefined,
          changedFiles,
          diff,
          ...p,
          ...producer,
          tools: writing ? "workspace-write" : "read-only",
          task: r.task,
          taskId: r.taskId,
          runId: r.id,
          baseSha: r.baseSha,
          phase,
          cycle,
          scenario: r.scenario,
          policy: r.policy,
          subjectDigest:
            r.sha ||
            (phase === "reconcile"
              ? hash(stage.clarification ? r.clarification : r.spec)
              : undefined) ||
            r.approved?.digest ||
            hash([r.task, r.baseSha, r.policy, r.productBrief]),
          spec: r.spec,
          approved: r.approved,
          rework:
            !delivery || ["plan", "implement"].includes(phase)
              ? r.reasons
              : undefined,
          checks: r.checks,
          ci: r.ci,
          evidence: r.artifacts
            .filter(
              (a) =>
                a.cycle === cycle &&
                ["diff", "checks", "ci", "specification"].includes(a.name),
            )
            .map((a) => a.id),
        };
        if (r.repo.nativeNode)
          c.instructions +=
            "\nUse standalone Node .mjs tests with extension mjs. The worker runs them in separate disposable copies with built-ins only, private temporary storage and no network.";
        if (r.repo.playground)
          c.instructions +=
            "\nFollow the user task exactly. Local calculator with existing working sum export in sum.js. Preserve existing functionality. Use Node.js ES modules and built-ins only. Test authors must supply standalone mjs tests with extension mjs. No GitHub CI or publication in this local workspace. The controller executes every generated test in a fresh isolated copy of the candidate with private temporary storage and no network. Use os.tmpdir() for fixtures, process.execPath for Node children and no external packages. Do not require host secrets, parent paths or Git metadata.";
        if (delivery && Object.hasOwn(phaseBrief, phase))
          c.instructions +=
            "\nCurrent assignment takes precedence over general role guidance. " +
            phaseBrief[phase];
        if (delivery) c.instructions += guidance(r.risk.level);
        if (stage.clarification)
          c.instructions +=
            "\nResolve the new implementation planning issues in openItems. Preserve earlier approved decisions and mandatory standards. Explain any necessary amendment for explicit human approval.";
        if (r.approved?.resolution)
          c.instructions +=
            "\nApply approved.resolution to the open specification questions throughout planning, implementation, testing and review. Preserve mandatory standards and flag any unresolved conflicts.";
        persist(() => {
          s.inputsDigest = hash(c);
          s.context = attach("context", c);
          s.inputArtifacts = r.artifacts
            .filter(
              (a) =>
                a.name === "specification" ||
                (a.cycle === cycle &&
                  [
                    "technical-plan",
                    "change-set",
                    "technical-debt",
                    "checks",
                    "ci",
                    "diff",
                  ].includes(a.name)) ||
                (a.cycle === cycle - 1 &&
                  a.name === "feedback" &&
                  ["plan", "implement"].includes(phase)),
            )
            .map((a) => a.id);
          s.handoff = {
            inputs: s.inputArtifacts,
            from:
              cycle && phase === "plan"
                ? [r.feedback.source]
                : stage.dependsOn || ["request"],
            to: member,
            cycle,
            phase,
            context: s.context,
            inputsDigest: s.inputsDigest,
          };
          emit(r, "handoff.received", s.handoff, producer);
          emit(r, "context.prepared", { digest: s.inputsDigest }, producer);
          emit(r, "agent.started", { phase }, producer);
        });
        for (let i = 0; i < 2; i++) {
          const o = await (
            r.repo.demo ? agents.fake : agents[p.provider]
          ).start(c, cwd, signal, send);
          persist(() => {
            s.output = attach("report", o);
          });
          try {
            s.report = validateReport(o, c);
            break;
          } catch (e) {
            if (i || writing) throw e;
            c.instructions +=
              " Repair invalid report. Match references and subject exactly. " +
              e.message;
            send("agent.repair", {});
          }
        }
        if (delivery) {
          const o = s.report;
          const environment = localEnvironmentFailure(r, s);
          const retry =
            environment &&
            !r.environmentRetries?.some((x) => x.revision === r.sha);

          if (phase === "plan") {
            const issues = planningConcerns(o, r.policy);
            if (issues.length) {
              persist(() => {
                if (o.releaseObligations?.length)
                  recordObligations(r, o.releaseObligations, s.output);
                escalate(r, s, issues);
                rerouted = true;
                s.message = {
                  from: member,
                  to: ["product"],
                  phase,
                  report: s.output,
                  cycle,
                };
                emit(r, "handoff.sent", s.message, producer);
                emit(
                  r,
                  "planning.escalated",
                  { issues, report: s.output },
                  producer,
                );
              });
              return;
            }
          }
          if (["write-tests", "implement"].includes(phase))
            check(
              !blockers([o], r.policy).length && !o.questions.length,
              "Resolve " + phase + " concerns before proceeding",
            );
          persist(() => {
            if (o.releaseObligations?.length) {
              recordObligations(r, o.releaseObligations, s.output);
              emit(
                r,
                "release.obligations.recorded",
                { items: o.releaseObligations },
                producer,
              );
            }
            if (phase === "reconcile" && stage.clarification) {
              r.clarification.decisions = o.decisions;
              r.clarification.review = s.output;
              attach("planning-clarification", r.clarification);
            } else if (phase === "reconcile") {
              r.spec.decisions = o.decisions;
              r.spec.review = s.output;
              r.specRef = attach("specification", r.spec);
            }
            if (phase === "prd") {
              r.productBrief = o;
              attach("product-prd", o.prd);
            }
            if (phase === "plan") {
              r.technicalPlan = o.technicalPlan;
              attach("technical-plan", o.technicalPlan);
            }
            if (phase === "implement")
              r.implementation = {
                changeSet: o.changeSet,
                technicalDebt: o.technicalDebt,
              };
            if (phase === "write-tests") attach("authored-tests", o.tests);
            if (phase === "diagnose") attach("diagnosis", o.diagnosis);
            s.message = {
              from: member,
              to:
                phase === "diagnose"
                  ? [
                      retry
                        ? "checks"
                        : o.diagnosis.cause === "code"
                          ? "implementation"
                          : "operator",
                    ]
                  : r.stages
                      .filter((x) => x.dependsOn?.includes(stage.id))
                      .map((x) => x.id),
              cycle,
              phase,
              verdict: o.verdict,
              report: s.output,
              feedback: o.feedback,
            };
            emit(r, "handoff.sent", s.message, producer);
          });
          if (phase === "diagnose") {
            const d = o.diagnosis;
            if (environment) {
              check(
                retry,
                "The test environment still failed after a clean retry. " +
                  d.rootCause +
                  " " +
                  d.action,
              );
              s.status = "retrying";
              persist(() => retryChecks(r, s, "test-agent"));
              rerouted = true;
              return;
            }
            check(
              d.cause === "code" && o.verdict === "pass" && !o.questions.length,
              "Test failure needs human investigation (" +
                d.cause +
                "). " +
                d.rootCause +
                " " +
                d.action,
            );
            s.routedTo = "Implementation";
            rewind(r, [
              d.requirementRefs.join(", ") +
                " · Expected " +
                d.expected +
                " Observed " +
                d.observed +
                " Cause: " +
                d.rootCause +
                " Fix: " +
                d.action,
              r.failure.log,
            ]);
          }
        }
        if (writing) {
          await git("add", "-A");
          if (r.regressionTests?.length)
            check(
              !(await git(
                "diff",
                "--cached",
                "--name-only",
                r.previous,
                "--",
                ...r.regressionTests.map((f) => f.path),
              )),
              "Implementation cannot change independently authored tests",
            );
          await git(
            "commit",
            "--allow-empty",
            "-m",
            "Task " + r.taskId + " iteration " + cycle,
          );
          r.sha = await git("rev-parse", "HEAD");
          const diff = await git("diff", r.baseSha, r.sha);
          await git("push", workspace, "HEAD:refs/heads/candidate-" + cycle);
          if (!r.repo.demo && !r.repo.playground)
            await git(
              "remote",
              "set-url",
              "origin",
              "https://github.com/" + r.repo.name + ".git",
            );
          persist(() => {
            if (delivery) {
              attach("technical-debt", s.report.technicalDebt);
              attach("change-set", s.report.changeSet);
            }
            r.diff = attach("diff", diff);
            r.links.push({
              sessionId: s.sessionId,
              commitSha: r.sha,
              confidence: "confirmed",
              evidence: r.diff,
            });
          });
        } else fs.rmSync(cwd, { recursive: true, force: true });
        persist(() => {
          for (const f of s.report.findings)
            emit(r, "finding.raised", f, producer);
        });
      } else if (stage.kind === "merge") {
        const inputs = [...reports("prd"), ...reports("refine")],
          questions = inputs.flatMap((x) => x.questions),
          requirements = [];
        for (const req of inputs.flatMap((x) => x.requirements)) {
          const prior = requirements.find((x) => x.id === req.id);
          if (prior && prior.statement !== req.statement)
            questions.push(
              "Resolve " +
                req.id +
                " — " +
                prior.statement +
                " versus " +
                req.statement,
            );
          else if (!prior) requirements.push(req);
        }
        check(requirements.length, "No requirements");
        if (delivery)
          check(
            inputs.length ===
              1 + r.stages.find((x) => x.task === "refine").members.length,
            "Incomplete PRD input",
          );
        r.spec = {
          prd: r.productBrief?.prd,
          contributions: inputs.map((o) => ({
            role: o.role,
            requirements: o.requirements,
            questions: o.questions,
            findings: o.findings,
          })),
          task: r.task,
          requirements,
          questions: [
            ...new Set(
              [...questions, ...blockers(inputs, r.policy)].map((q) =>
                q.trim(),
              ),
            ),
          ],
          policy: r.policy,
          sources: r.steps
            .filter(
              (x) =>
                ["prd", "refine"].includes(x.phase) && x.status === "succeeded",
            )
            .map((x) => x.output),
        };
        persist(() => {
          r.specRef = attach("specification", r.spec);
        });
      } else if (stage.kind === "humanGate") {
        if (r.sha && r.repo.draftOnly) {
          check(
            r.pull?.draft && r.pull.headSha === r.sha,
            "Missing GitHub draft",
          );
          r.status = "draft_created";
          r.completed = now();
          s.status = "skipped";
          send("github.draft.completed", r.pull);
          return;
        }
        const g = {
          stepExecutionId: s.stepExecutionId,
          id: uuid(),
          role: stage.requiredRole,
          subject: stage.subject,
          clarification: stage.clarification,
          obligations: r.sha ? r.obligations : undefined,
          digest: r.sha || hash(stage.clarification ? r.clarification : r.spec),
          questions: r.sha
            ? []
            : stage.clarification
              ? r.clarification.items
              : r.spec.questions,
          decisions: r.sha
            ? undefined
            : stage.clarification
              ? r.clarification.decisions
              : r.spec.decisions,
          created: now(),
          expires: new Date(
            Date.now() + 3600000 * r.policy.ttlHours,
          ).toISOString(),
        };
        r.gates.push(g);
        s.status = "waiting_approval";
        emitGate = g;
      } else if (stage.kind === "deterministic") {
        check(
          (await git("rev-parse", "HEAD")) === r.sha &&
            !(await git("status", "--porcelain", "--ignored")),
          "Candidate checkout changed",
        );
        const configured =
          r.repo.demo || r.repo.playground
            ? [{ args: ["node", "check.mjs"], timeout: 20 }]
            : (r.taskSets || JSON.parse(process.env.TASK_SETS || "{}"))[
                stage.taskSet
              ];
        check(configured?.length, "No checks configured");
        const tasks = delivery
          ? [
              ...configured,
              ...(r.repo.demo || r.repo.playground
                ? [{ args: ["node", "{testFile}"], timeout: 20 }]
                : []),
            ].flatMap((t) =>
              t.args.includes("{testFile}")
                ? r.regressionTests.map((f) => ({
                    ...t,
                    test: f.path,
                    args: t.args.map((v) => (v === "{testFile}" ? f.path : v)),
                  }))
                : [t],
            )
          : configured;
        if (delivery)
          check(
            tasks.some((t) => t.test),
            "Configure a test command with {testFile} in Integrations",
          );
        const results = [];
        for (const t of tasks) {
          const args =
            r.repo.playground || r.repo.nativeNode
              ? t.args
              : r.repo.demo
                ? t.args
                : [
                    "docker",
                    "run",
                    "--rm",
                    "--network=none",
                    "--memory=512m",
                    "--cpus=1",
                    "--pids-limit=128",
                    "--cap-drop=ALL",
                    "--security-opt=no-new-privileges",
                    "--read-only",
                    "--tmpfs",
                    "/tmp",
                    "-v",
                    dir + ":/src:ro",
                    "-w",
                    "/src/" + (t.cwd || ""),
                    t.image,
                    ...t.args,
                  ];
          const started = now();
          let result;
          try {
            if (
              r.repo.demo &&
              ["environment", "persistent-environment"].includes(r.scenario) &&
              (s.attempt === 1 || r.scenario === "persistent-environment")
            )
              throw Error("Simulated unavailable test environment");
            result =
              r.repo.playground || r.repo.nativeNode
                ? await isolatedCheck(
                    dir,
                    t.args[1],
                    signal,
                    t.timeout,
                    command,
                  )
                : await command(args, dir, signal, t.timeout);
          } catch (e) {
            signal.throwIfAborted();
            result = {
              started,
              ended: now(),
              code: null,
              stdout: "",
              stderr: clean("Test runner failed: " + e.message),
            };
          }
          persist(() => {
            results.push({
              ...result,
              stdout: attach("stdout", result.stdout),
              stderr: attach("stderr", result.stderr),
              args: t.args,
            });
          });
          if (result.code !== 0 && !delivery) break;
        }
        r.checks = {
          attempt: s.attempt,
          sha: r.sha,
          results,
          pass: results.every((x) => x.code === 0),
        };
        if (r.checks.pass && r.failure?.revision === r.sha) {
          r.failure = null;
          send("tests.environment.recovered", {
            revision: r.sha,
            attempt: s.attempt,
          });
        }
        persist(() => attach("checks", r.checks));
        if (!r.checks.pass) {
          s.status = "failed";
          if (delivery) {
            const failed = results.filter((t) => t.code !== 0);
            r.failure = {
              revision: r.sha,
              failed,
              log: failed
                .map(
                  (t) =>
                    t.args.join(" ") +
                    " (exit " +
                    t.code +
                    ")\n" +
                    readText(t.stderr) +
                    "\n" +
                    readText(t.stdout),
                )
                .join("\n")
                .slice(0, 12000),
            };
            send("tests.failed", { revision: r.sha, failed });
          } else rewind(r, ["Local checks failed"]);
        }
      } else if (stage.kind === "ci") {
        check(
          r.checks?.pass && r.checks.sha === r.sha,
          "Missing local evidence",
        );
        if (stage.operation.startsWith("mark"))
          check(
            !blockers(reports("verify"), r.policy, r.exceptions, r.sha).length,
            "Exception expired",
          );
        if (stage.operation.startsWith("mark"))
          check(
            (!r.obligations?.length ||
              r.gates.at(-1).evidence?.length === r.obligations.length) &&
              r.gates.at(-1).digest === r.sha &&
              r.gates.at(-1).outcome === "approve",
            "Stale release",
          );
        if (r.repo.playground) {
          s.status = "skipped";
          s.summary = {
            reason: "Local only. GitHub CI and publishing skipped.",
          };
          send("ci.not_configured", { reason: "Local only", sha: r.sha });
          return;
        }
        r.ci = r.repo.demo
          ? {
              headSha: r.sha,
              testedSha: r.sha,
              status: "success",
              demo: true,
              runAttempt: 1,
            }
          : await observe(r, dir, signal, send);
        send("ci.status.changed", r.ci);
        persist(() => attach("ci", r.ci));
        if (r.ci.status === "failure") {
          s.status = "failed";
          if (delivery) {
            r.failure = {
              revision: r.sha,
              failed: r.ci.failedJobs,
              log:
                "Actions run " +
                r.ci.actionsRunId +
                " attempt " +
                r.ci.runAttempt +
                " " +
                clean(json(r.ci.failedJobs || [])).slice(0, 12000),
            };
            send("tests.failed", { revision: r.sha, jobs: r.failure.failed });
          } else rewind(r, ["GitHub Actions failed"]);
        }
      } else if (stage.kind === "policyGate") {
        const reviews = reports("verify"),
          reasons = blockers(reviews, r.policy, r.exceptions, r.sha);
        check(
          reviews.length &&
            (r.policy.standards || [])
              .filter((x) => x.role !== "release-engineering")
              .every((x) =>
                reviews.some(
                  (o) =>
                    o.role === x.role &&
                    o.subjectDigest === r.sha &&
                    o.assessments?.some((a) => a.id === x.id),
                ),
              ) &&
            r.checks?.pass &&
            r.checks.sha === r.sha &&
            (!r.policy.controls.includes("ci") || r.ci?.headSha === r.sha),
          "Missing evidence",
        );
        if (delivery) {
          check(
            !r.failure &&
              (!r.ci ||
                r.ci.status === "success" ||
                (r.repo.draftOnly && r.ci.status === "draft")),
            "Unresolved test failure",
          );
          const group = r.stages.find((x) => x.task === "verify");
          const members = currentSteps("verify");
          check(
            group.members.every((id) =>
              members.some(
                (x) => x.member === id && x.report.subjectDigest === r.sha,
              ),
            ),
            "Incomplete expert review",
          );
          for (const { member, report: o } of members) {
            if (blockers([o], r.policy, r.exceptions, r.sha).length)
              reasons.push(
                member + " · " + o.feedback,
                ...o.findings
                  .filter((f) => f.status === "open")
                  .map(
                    (f) =>
                      f.requirementRefs.join(", ") +
                      " · " +
                      f.recommendedAction,
                  ),
              );
          }
          s.summary = {
            reviewers: members.map((x) => x.member),
            reasons,
            sha: r.sha,
          };
          persist(() => attach("review-summary", s.summary));
        }
        send("gate.evaluated", { reasons });
        if (reasons.length) {
          s.status = "failed";
          if (stage.onRework && cycle < limits.maxReworkCycles) {
            s.routedTo = "Implementation";
            rewind(r, reasons);
          } else if (stage.onRework) {
            send("budget.exceeded", { reasons });
            throw Error("Rework budget exhausted");
          } else throw Error(reasons.join(", "));
        }
      }
      if (phase === "release-readiness" || phase === "implement")
        check(
          !blockers([s.report], r.policy).length,
          "Agent requested intervention",
        );
      if (s.status === "running") s.status = "succeeded";
    } catch (e) {
      s.status = "failed";
      s.error = clean(e.message);
      send("provider.error", { message: s.error });
      throw e;
    } finally {
      persist(() => {
        s.ended = now();
        if (p && s.context)
          emit(
            r,
            "agent.ended",
            { status: s.status, usage: s.usage || null },
            producer,
          );
        emit(r, "step." + s.status, { stage: s.stage }, producer);
      });
    }
  }
  try {
    if (stage.members.length && !fs.existsSync(workspace + "/.git")) {
      fs.mkdirSync(workspace, { recursive: true });
      await run(
        [
          "git",
          "clone",
          "--no-checkout",
          r.repo.playground
            ? path.resolve(root, "playground")
            : r.repo.demo
              ? fixture
              : "https://github.com/" + r.repo.name + ".git",
          ".",
        ],
        workspace,
        signal,
        r.repo.demo || r.repo.playground
          ? {}
          : (await github(r.repo, signal)).git,
      );
    }
    const queue = (
      stage.members.length ? [...stage.members] : [undefined]
    ).filter(
      (member) =>
        !r.steps.some(
          (s) =>
            s.stage === stage.id &&
            s.cycle === cycle &&
            s.member === member &&
            s.status === "succeeded",
        ),
    );
    const result = await Promise.allSettled(
      Array.from(
        { length: Math.min(queue.length, limits.maxParallel) },
        async () => {
          while (queue.length) await execute(queue.shift());
        },
      ),
    );
    const failure = result.find((x) => x.status === "rejected");
    if (failure) throw failure.reason;
    if (delivery && stage.task === "write-tests") await captureTests();
    if (delivery && stage.members.length && !rerouted)
      persist(() =>
        emit(r, "handoff.joined", {
          cycle,
          stage: stage.id,
          members: stage.members,
          outputs: r.steps
            .filter(
              (s) =>
                s.stage === stage.id &&
                s.cycle === cycle &&
                s.status === "succeeded",
            )
            .map((s) => s.output),
        }),
      );
    if (
      limits.tokenBudget &&
      r.steps.reduce(
        (n, s) =>
          n + (s.usage?.input_tokens || 0) + (s.usage?.output_tokens || 0),
        0,
      ) > limits.tokenBudget
    ) {
      sendBudget();
      throw Error("Token budget exceeded");
    }
    function sendBudget() {
      persist(() => emit(r, "budget.exceeded"));
    }
    if (emitGate) r.status = "waiting_approval";
    else if (rerouted) r.status = "queued";
    else if (r.status === "running")
      r.status = ++r.index === r.stages.length ? "succeeded" : "queued";
  } catch (e) {
    r.status = "needs_attention";
    r.error = clean(e.message);
  } finally {
    clearInterval(timer);
    if (
      !signal.aborted &&
      one("select owner from runs where id=?", r.id).owner === owner
    )
      persist(() => {
        if (emitGate) emit(r, "approval.requested", emitGate);
        if (r.status === "succeeded") r.completed = now();
        emit(r, "run." + r.status, { error: r.error });
        sql("update runs set owner=null,lease=0 where id=?", r.id);
      });
  }
  return true;
}
if (import.meta.main) {
  await init();
  let probing = false;
  const refresh = async () => {
    if (probing) return;
    probing = true;
    try {
      await probe();
    } finally {
      probing = false;
    }
  };
  void refresh();
  const monitor = setInterval(() => {
    if (
      config("probeRequest") ||
      Date.now() - (config("probe.codex")?.checked || 0) > 300000
    )
      void refresh();
  }, 1000);
  let active = true;
  process.on("SIGTERM", () => (active = false));
  const heart = setInterval(
    () =>
      sql(
        "insert or replace into config values('heartbeat',?)",
        json(Date.now()),
      ),
    1500,
  );
  await Promise.all(
    Array.from({ length: Number(process.env.WORKERS || 3) }, async () => {
      while (active) {
        if (!(await tick())) await wait(300);
      }
    }),
  );
  clearInterval(heart);
  clearInterval(monitor);
}
