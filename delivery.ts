// Version 2 requires an explicit join at each transition that can create a revision.
export const phaseBrief = {
  reconcile:
    "You are Product reviewing the completed expert PRD before human approval. Read spec.prd, requirements, contributions, findings and all openItems. Return decisions as a concise array. Group by the actual decision, combining paraphrases and duplicates across experts. Each object has topic (short unique decision title), recommendation (one specific, implementable best option for approval), rationale (why, citing competing requirements and how they are reconciled), sources (one-based integer ids from openItems). Cover every id exactly once, including reviewer verdicts by grouping with relevant concerns. Resolve conflicts consistently across topics, preserving user intent and mandatory controls. Do not invent owner attestations or evidence. For facts requiring confirmation recommend a safe conditional action. If no items return decisions: []. Return verdict pass for a complete synthesis, with questions, findings and requirements empty. Do not approve on behalf of the human.",

  prd: "Start with the user. Return prd with their problem, end-to-end journey, scope, exclusions and key measurable outcomes (kmos), each with a metric, target and measurement method. Write observable acceptance requirements with stable IDs. Document reasonable defaults as assumptions. Ask only about unresolved decisions that materially affect acceptance, safety or compliance.",
  refine:
    "Read productBrief.prd, KMOs and Product requirements. Contribute at least one concrete, testable requirement from your discipline, applying organizational standards to this product. Do not replace Product intent. Explain conflicts in questions. Avoid repeating existing Product questions. Propose testable defaults for routine technical choices. Flag unresolved risks and decisions requiring human authority.",
  plan: "Read-only planning step. Write technicalPlan before any edit. Map approved requirements to components, ordered changes, migration, verification and rollback. Include the entire feedback packet on retries.",
  implement:
    "Execute technicalPlan in your checkout. Address the complete feedback packet in one change. Preserve independent tests. Return technicalDebt with tradeoffs, ownership and remediation or an explicit no-debt assessment, and changeSet with files, behavior changes and requirement IDs. Do not commit.",
  "write-tests":
    "Cover all Product requirement IDs across your tests. Independently author executable regression and acceptance tests for the approved PRD and KMOs. Return tests with file extension without a dot, complete source content and requirementRefs. The controller creates each test at repository root and executes the configured test command with its filename. Do not edit files or run commands that change the checkout. Keep assertions independent of implementation details.",
  diagnose:
    "Use failing command, logs, diff and approved requirements. Return diagnosis with cause code, test, environment or unknown, expected and observed behavior, rootCause, precise corrective action and requirementRefs. Classify as code only when the evidence identifies a product defect. Use verdict pass for a confident completed diagnosis.",
  verify:
    "Independently review the exact candidate, generated tests, results, approved PRD, measurable outcomes, all specialist contributions and standards. Return feedback describing concrete evidence for acceptance or exact changes required. Return requirementChecks for each ID in assignedRequirements. Each row needs its exact id, outcome, concrete rationale and evidenceRefs from evidenceMap. Include affected requirements and remediation for any objection. Never pass incomplete work.",
};
export function requireDeliveryPlan(stages, profiles, anc) {
  const insist = (v, m) => {
    if (!v) throw Object.assign(Error(m), { status: 422 });
  };
  const role = (id) => profiles.find((p) => p.id === id)?.role;
  const by = (key) =>
    stages.filter((s) => s.task === key || s.kind === key || s.subject === key);
  const single = (key, expected?) => {
    const group = by(key),
      s = group[0];
    insist(
      group.length === 1 &&
        !s.when &&
        (!expected || (s.kind === "agent" && role(s.profile) === expected)),
      "Require one unconditional " +
        key +
        " stage" +
        (expected ? " owned by " + expected : ""),
    );
    return s;
  };
  const chain = [
    single("prd", "product"),
    single("refine"),
    single("merge"),
    single("specification"),
    single("plan", "implementation"),
    single("implement", "implementation"),
    single("write-tests"),
    single("deterministic"),
    single("diagnose", "test"),
    single("verify"),
    single("policyGate"),
    single("candidate-revision"),
  ];
  for (const [i, s] of chain.entries())
    if (i)
      insist(
        anc.get(s.id).includes(chain[i - 1]),
        s.id + " must follow " + chain[i - 1].id,
      );
  insist(
    chain[3].kind === "humanGate" && chain[11].kind === "humanGate",
    "Require human PRD and release approvals",
  );
  insist(
    !stages.some((s) => s.task === "release-readiness"),
    "Place Release Engineering in the shared review group",
  );
  const contributors = by("refine")[0].members,
    reviewers = by("verify")[0].members;
  for (const r of [
    "architecture",
    "security",
    "compliance",
    "test",
    "release-engineering",
  ])
    insist(
      contributors.some((id) => role(id) === r),
      "refine requires independent " + r + " input",
    );
  for (const id of [chain[0].profile, ...contributors])
    insist(reviewers.includes(id), "Review must include " + id);
  insist(
    [...reviewers, ...contributors, ...chain[6].members].every(
      (id) => role(id) !== "implementation",
    ),
    "Implementation cannot be an independent contributor, test author or reviewer",
  );
  insist(
    chain[6].members.some((id) => role(id) === "test"),
    "A Test profile must author checks",
  );
  insist(
    chain[4].profile === chain[5].profile,
    "Plan and implementation must have the same owner",
  );
  insist(
    chain[10].onRework === chain[5].id,
    "Unanimous review requires a return to Implementation",
  );
  for (const s of stages.filter(
    (s) => s.operation === "publish-draft-and-observe",
  ))
    insist(
      anc.get(s.id).includes(chain[7]) && anc.get(chain[8].id).includes(s),
      "Draft checks must follow local tests and precede diagnosis",
    );
}
export function validateDeliverable(o, c) {
  const ensure = (ok, m) => {
    if (!ok) throw Object.assign(Error(m), { status: 422 });
  };
  const refs = (ids) =>
    ids.every((id) => c.spec.requirements.some((r) => r.id === id));
  if (o.releaseObligations?.length)
    ensure(
      ["plan", "implement", "write-tests", "verify"].includes(c.phase) &&
        o.releaseObligations.every((x) => refs(x.requirementRefs)),
      "Release obligations must reference approved requirements",
    );
  switch (c.phase) {
    case "reconcile": {
      const rows = o.decisions;
      ensure(
        Array.isArray(rows) &&
          o.verdict === "pass" &&
          !o.questions.length &&
          !o.findings.length &&
          !o.requirements.length,
        "Product must return a complete decision list",
      );
      const seen = new Set();
      for (const row of rows) {
        const key = row.topic.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
        ensure(
          key &&
            !seen.has(key) &&
            row.recommendation.trim() &&
            row.rationale.trim(),
          "Empty or duplicate Product decision",
        );
        seen.add(key);
      }
      const ids = rows.flatMap((x) => x.sources).sort((a, b) => a - b);
      ensure(
        ids.length === c.openItems.length && ids.every((v, i) => v === i + 1),
        "Every open item must be grouped exactly once",
      );
      break;
    }
    case "prd":
      ensure(o.prd, "Missing user PRD or outcomes");
    // fall through
    case "refine":
      ensure(
        o.requirements.length &&
          o.requirements.every((r) => r.statement.trim()),
        "Missing expert requirements",
      );
      break;
    case "plan":
      ensure(
        o.technicalPlan ||
          o.questions.length ||
          o.findings.some((f) => f.status === "open"),
        "Missing technical plan",
      );
      break;
    case "implement":
      ensure(
        o.changeSet && o.technicalDebt,
        "Missing change set or debt assessment",
      );
      break;
    case "write-tests":
      ensure(
        o.tests?.every((t) => refs(t.requirementRefs)),
        "Tests must reference approved requirements",
      );
      break;
    case "diagnose":
      ensure(
        o.diagnosis && refs(o.diagnosis.requirementRefs),
        "Diagnosis must identify affected requirements",
      );
      break;
    case "verify":
      ensure(
        o.requirementChecks?.length === c.assignedRequirements.length &&
          c.assignedRequirements.every((id) =>
            o.requirementChecks.some(
              (a) =>
                a.id === id &&
                a.rationale.trim() &&
                a.evidenceRefs.every((ref) =>
                  Object.values(c.evidenceMap).includes(ref),
                ) &&
                (a.outcome !== "pass" || a.evidenceRefs.length),
            ),
          ),
        "Address every assigned PRD requirement with current evidence",
      );
      ensure(
        o.feedback && o.findings.every((f) => refs(f.requirementRefs)),
        "Provide feedback referencing the approved specification",
      );
      break;
  }
}
export function fixtureDelivery(c, fail) {
  const requirementRefs = [c.spec?.requirements[0]?.id];
  switch (c.phase) {
    case "reconcile":
      return {
        decisions: c.openItems.length
          ? [
              {
                topic: "Signed inputs",
                recommendation: "Accept negative inputs.",
                rationale: "Credits and debits both need to be represented.",
                sources: c.openItems.map((x) => x.id),
              },
            ]
          : [],
      };
    case "prd":
      return {
        prd: {
          user: "A customer reconciling credits and debits",
          problem: "Subtracting the second amount gives an incorrect balance.",
          journey:
            "Enter two signed amounts and receive their sum without changing either input.",
          scope: "Signed integer addition in the existing module.",
          exclusions: "Currency conversion and storage.",
          kmos: [
            {
              metric: "Correct signed sums",
              target: "100% of acceptance cases",
              measurement:
                "Compare actual and expected balances for positive, negative, mixed and zero inputs.",
            },
          ],
        },
      };
    case "plan":
      return {
        technicalPlan:
          "Preserve sum(a,b). Replace subtraction with addition in sum.js. Check positive, negative, mixed and zero amounts. No migration. Revert the change to roll back." +
          (c.rework ? " Resolve together: " + c.rework.join(" · ") : ""),
      };
    case "implement":
      return {
        technicalDebt:
          "No new dependencies or migration. Floating point currency rounding remains outside scope.",
        changeSet:
          "sum.js implements signed addition for " +
          requirementRefs[0] +
          ". " +
          (c.rework || []).join(" "),
      };
    case "write-tests":
      return {
        tests: [
          {
            extension: "mjs",
            requirementRefs,
            content:
              "import assert from 'node:assert/strict'\nimport {sum} from './sum.js'\nfor(const [a,b,total] of [[2,3,5],[-4,1,-3],[-2,-5,-7],[0,0,0]]) assert.equal(sum(a,b), total)\nconsole.log('All four signed balance cases passed')\n" +
              (c.implementation.changeSet.includes("unsafe integer")
                ? "assert.throws(()=>sum(Number.MAX_SAFE_INTEGER,1),RangeError)\nassert.throws(()=>sum(1,0.5),RangeError)\n"
                : ""),
          },
        ],
      };
    case "diagnose":
      return {
        diagnosis: {
          cause: ["environment", "persistent-environment"].includes(c.scenario)
            ? "environment"
            : "code",
          expected: "sum(2,3) returns 5",
          observed: c.failure?.log?.includes("Simulated unavailable")
            ? "The test runner could not start."
            : "The assertion received -1.",
          rootCause: ["environment", "persistent-environment"].includes(
            c.scenario,
          )
            ? "Fixture simulates an unavailable test environment."
            : "sum.js subtracts b instead of adding it.",
          action: c.failure?.log?.includes("Simulated unavailable")
            ? "Recreate the runner and retry the same revision."
            : "Use a + b in sum.js and rerun the four signed cases.",
          requirementRefs,
        },
      };
    case "verify":
      return {
        requirementChecks: c.assignedRequirements.map((id) => ({
          id,
          outcome: fail ? "fail" : "pass",
          rationale: fail
            ? "Revise the signed-input evidence."
            : "Simulated review of the change and passing signed sum tests.",
          evidenceRefs: [c.evidenceMap.diff, c.evidenceMap.checks],
        })),
        feedback: fail
          ? c.role === "security"
            ? "Reject unsafe integers and overflow, and add boundary tests."
            : "Clarify signed input behavior in the change documentation."
          : "Fixture review accepted the signed balance behavior and recorded test results.",
      };
    default:
      return {};
  }
}
