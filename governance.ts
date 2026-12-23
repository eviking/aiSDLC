import { check, blockers } from "./workflow.ts";

export function classify(repo, task, requested = "auto") {
  check(["auto", "elevated"].includes(requested), "Invalid risk selection");
  const sensitive =
    /\b(auth(?:entication|orization)?|passwords?|secrets?|credentials?|permissions?|payments?|personal data|pii|regulated|encryption|migration|production|delete|storage|database|telemetry|network|upload|tokens?)\b/i.test(
      task,
    );
  const elevated = requested === "elevated" || sensitive;
  return {
    level: elevated
      ? "elevated"
      : repo.playground || repo.demo
        ? "local"
        : "standard",
    basis:
      requested === "elevated"
        ? "Operator requested additional assurance"
        : sensitive
          ? "Task mentions a sensitive capability"
          : repo.playground || repo.demo
            ? "Isolated project without deployment"
            : "Connected repository",
  };
}
export function guidance(level) {
  return (
    "\nRisk context: " +
    level +
    ". Preserve mandatory standards and approved requirements. " +
    (level === "local"
      ? "For transient local work use repository evidence, local regression checks and a practical rollback. Do not invent production governance, access fixtures, data retention, external services or named operational owners where no such boundary exists. Explain non-applicability with evidence."
      : level === "elevated"
        ? "Explicitly assess affected trust boundaries, misuse, data flows and recovery. Require concrete negative tests and independent release evidence."
        : "Scale review and recovery evidence to changed interfaces and deployment boundaries.") +
    " Separate checkpoints. Block planning on unclear behavior, incompatible architecture or unsafe prerequisites. In plan, implement and write-tests, put outstanding human ownership, evidence governance or recovery attestations due ONLY before release in releaseObligations (objects with category, action and requirementRefs). Do not repeat them as findings or questions. Keep the current stage verdict pass if otherwise complete. Never defer a code defect, unsafe operation, missing test or implementation prerequisite. Implement and test all technical controls now. At verify assess all code and test requirements, pointing to the separate human release checkpoint for outstanding external attestations. Never claim evidence exists that you have not seen."
  );
}
export function recordObligations(r, items, source) {
  r.obligations ??= [];
  for (const item of items || []) {
    const key =
      item.category +
      "|" +
      [...new Set(item.requirementRefs)].sort().join(",") +
      "|" +
      item.action.trim().toLowerCase();
    if (!r.obligations.some((x) => x.key === key))
      r.obligations.push({ ...item, key, source });
  }
}
export function planningConcerns(o, policy) {
  return [
    ...new Set([
      ...o.questions,
      ...blockers([o], policy),
      ...o.findings
        .filter((f) => f.status === "open")
        .map((f) => f.summary + " " + f.recommendedAction),
    ]),
  ];
}
// Older reports have no structured release fields. Reuse only a passing, approved
// local plan whose open questions concern ownership explicitly due at release.
export function savedPlan(r) {
  const step = r.steps.at(-1),
    o = step?.report;
  if (
    !r.repo.playground ||
    r.risk ||
    r.status !== "needs_attention" ||
    r.error !== "Resolve plan concerns before proceeding" ||
    r.stages[r.index]?.task !== "plan" ||
    step?.phase !== "plan" ||
    step.status !== "failed" ||
    !o?.technicalPlan ||
    o.subjectDigest !== r.approved?.digest ||
    o.verdict !== "pass" ||
    !o.findings.length ||
    o.assessments?.length ||
    o.requirementChecks?.length
  )
    return;
  const resolution = r.approved.resolution;
  const items = [];
  for (const f of o.findings) {
    const category = /recovery owner/i.test(f.summary)
      ? "recovery"
      : /data classification/i.test(f.summary)
        ? "governance"
        : null;
    if (
      !category ||
      f.severity === "critical" ||
      f.status !== "open" ||
      !f.requirementRefs.length ||
      !(
        /before (release|adoption)/i.test(f.summary) &&
        /before (release|adoption)/i.test(f.recommendedAction)
      ) ||
      !resolution
        .split("\n")
        .some(
          (line) =>
            /before (release|adoption)/i.test(line) &&
            (category === "recovery"
              ? /recovery owner/i
              : /data classification/i
            ).test(line),
        )
    )
      return;
    items.push({
      category,
      action: f.recommendedAction,
      requirementRefs: f.requirementRefs,
    });
  }
  if (
    !o.questions.every(
      (q) =>
        /^Who (is|will) /i.test(q) &&
        items.some((x) =>
          (x.category === "recovery"
            ? /recovery/i
            : /data classification/i
          ).test(q),
        ),
    )
  )
    return;
  return items;
}
export function escalate(r, step, items) {
  const id = "clarify-" + step.stepExecutionId;
  const gate = r.stages.find((x) => x.subject === "specification");
  const profile = r.stages.find((x) => x.task === "prd").profile;
  const plan = r.stages[r.index];
  const review = {
    id,
    kind: "agent",
    task: "reconcile",
    profile,
    members: [profile],
    dependsOn: [...plan.dependsOn],
    clarification: true,
  };
  const approval = {
    ...gate,
    id: id + "-approval",
    dependsOn: [id],
    clarification: true,
  };
  r.clarification = { items, report: step.output, previous: r.approved.digest };
  r.stages.splice(r.index, 0, review, approval);
  plan.dependsOn = [approval.id];
  step.routedTo = "Product";
  step.status = "blocked";
}
export function releaseEvidence(g, rows, clean) {
  if (!g.obligations?.length) return;
  check(
    Array.isArray(rows) &&
      rows.length === g.obligations.length &&
      rows.every(
        (x) =>
          typeof x?.owner === "string" &&
          x.owner.trim() &&
          typeof x.evidence === "string" &&
          x.evidence.trim(),
      ),
    "Provide an owner and supporting evidence for every release obligation.",
  );
  return rows.map((x, i) => ({
    action: g.obligations[i].action,
    owner: clean(x.owner.trim()),
    evidence: clean(x.evidence.trim()),
    revision: g.digest,
  }));
}
