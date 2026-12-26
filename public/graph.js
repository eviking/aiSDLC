// PRODUCT-003..008. Keys are scoped to one recorded snapshot, never the active workflow.
export const colors = {
  "not started": "#475569",
  running: "#1557ad",
  "waiting for approval": "#874600",
  retrying: "#6831aa",
  succeeded: "#126338",
  failed: "#ad182d",
  skipped: "#465879",
  interrupted: "#943900",
  cancelled: "#623a56",
  "changes requested": "#9a2158",
  "sent to Product": "#164c79",
  "plan reused": "#156054",
  approved: "#10633f",
  rejected: "#a0182b",
  expired: "#8b390e",
  superseded: "#554582",
  abstained: "#58547b",
  unavailable: "#50545b",
  unknown: "#42464d",
};
const outcomes = {
  approve: "approved",
  reject: "rejected",
  changes: "changes requested",
  abstain: "abstained",
  expired: "expired",
  superseded: "superseded",
};
const valid = (x) => typeof x === "string" && !!x.trim();
const list = (x) =>
  Array.isArray(x) ? x.filter((v) => v && typeof v === "object") : [];
function index(rows, field) {
  const map = new Map();
  for (const row of rows) {
    const id = row[field];
    if (valid(id)) map.set(id, map.has(id) ? null : row);
  }
  return map;
}
export function project(
  run,
  statusFor = (s) => String(s.status).replaceAll("_", " "),
) {
  const local = (x) => x.runId === undefined || x.runId === run.id;
  const stages = list(run.stages).filter(local),
    steps = list(run.steps).filter(local),
    gates = list(run.gates).filter(local);
  const stageById = index(stages, "id"),
    stepById = index(steps, "stepExecutionId"),
    gateById = index(gates, "id"),
    linked = index(gates, "stepExecutionId");
  const groups = new Map(),
    nodes = new Map(),
    used = new Set(),
    artifacts = new Map();
  const files = list(run.artifacts).filter(local),
    byFile = index(files, "id");
  for (const a of files) {
    const id = a.producer?.stepExecutionId;
    if (!stepById.get(id) || !local(a.producer) || byFile.get(a.id) !== a)
      continue;
    if (!artifacts.has(id)) artifacts.set(id, []);
    artifacts.get(id).push(a);
  }
  for (const stage of stages) {
    if (stageById.get(stage.id) !== stage) continue;
    const deps = stage.dependsOn,
      parents = new Set();
    let missing = !Array.isArray(deps);
    if (!missing)
      for (const id of deps) {
        if (id === stage.id || !stageById.get(id)) missing = true;
        else parents.add(id);
      }
    groups.set(stage.id, {
      id: stage.id,
      parents: [...parents],
      missing,
      current: stage === run.stages[run.index],
      approval: stage.kind === "humanGate",
      role: stage.requiredRole,
      nodes: [],
    });
  }
  const other = {
    id: null,
    missing: true,
    parents: [],
    nodes: [],
  };
  function add(step, gate, ambiguous = false) {
    const group = groups.get(step?.stage ?? gate?.stage) || other;
    const approval = !!gate || group.approval || step?.kind === "humanGate";
    const id = step ? step.stepExecutionId : gate.id;
    const key = JSON.stringify([run.id, step ? "step" : "gate", id]);
    let state = step ? statusFor(step) : "unavailable";
    if (gate?.outcome != null && !valid(gate.outcome)) state = "unknown";
    else if (gate?.outcome)
      state = Object.hasOwn(outcomes, gate.outcome)
        ? outcomes[gate.outcome]
        : "unknown";
    else if (
      gate &&
      !step &&
      !run.removed &&
      run.status === "waiting_approval" &&
      gate === gates.at(-1)
    )
      state = "waiting for approval";
    if (step?.phase === "diagnose" && state.endsWith(" issue"))
      state = step.status;
    if (state === "waiting approval") state = "waiting for approval";
    if (typeof state !== "string" || !Object.hasOwn(colors, state))
      state = "unknown";
    const label = [
      approval ? "Approval" : step?.kind || "Agent",
      group.id ?? "Stage unavailable",
      gate?.role ||
        step?.role ||
        group.role ||
        step?.member ||
        "Role unavailable",
      step
        ? "Attempt " +
          (step.attempt ?? "unavailable") +
          " · Cycle " +
          (step.cycle ?? "unavailable")
        : "Gate",
      id,
    ].join(" · ");
    const node = {
      key,
      label,
      state,
      step,
      gate,
      approval,
      ambiguous,
      files: step ? artifacts.get(id) || [] : [],
    };
    group.nodes.push(node);
    nodes.set(key, node);
  }
  let incomplete = groups.size !== stages.length;
  for (const s of steps) {
    const id = s.stepExecutionId;
    if (stepById.get(id) !== s) {
      incomplete = true;
      continue;
    }
    const g = linked.get(id);
    if (
      g &&
      gateById.get(g.id) === g &&
      (g.stage === undefined || g.stage === s.stage)
    ) {
      used.add(g);
      add(s, g);
    } else add(s, null, linked.has(id));
  }
  for (const g of gates)
    if (!used.has(g)) {
      if (gateById.get(g.id) !== g) {
        incomplete = true;
        continue;
      }
      add(null, g, g.stepExecutionId != null);
    }
  const rows = [...groups.values()];
  if (other.nodes.length) rows.push(other);
  return { rows, nodes, incomplete };
}

export function graphHTML(run, model, esc) {
  const chip = (state) =>
    '<span class="graphState gs' +
    Object.keys(colors).indexOf(state) +
    '">' +
    esc(state) +
    "</span>";
  const legend = Object.keys(colors).map(chip).join("");
  const arrow =
    '<svg aria-hidden="true" width="32" height="18" viewBox="0 0 32 18"><path d="M1 9H29M22 2L29 9L22 16" stroke="currentColor" stroke-width="2" fill="none"/></svg>';
  const rows = model.rows
    .map((g) => {
      const sources = g.parents
        .map((id) => "<span>" + esc(id) + arrow + "</span>")
        .join("");
      const buttons = g.nodes
        .map(
          (n) =>
            '<button type="button" data-node="' +
            esc(n.key) +
            '">' +
            chip(n.state) +
            esc(n.label) +
            (n.ambiguous ? " · Association unavailable" : "") +
            "</button>",
        )
        .join("");
      return (
        '<div class="graphRow"><div class="graphParents">' +
        (sources ? "Depends on " + sources : "") +
        (g.missing
          ? "Dependencies unavailable"
          : sources
            ? ""
            : "No dependencies") +
        '</div><div class="graphStage"><b>' +
        esc(g.id ?? "Stage unavailable") +
        (g.current ? " · Current stage" : "") +
        "</b>" +
        (buttons ||
          (g.approval
            ? " Approval · " + esc(g.role || "Role unavailable")
            : "") + chip(run.removed ? "unavailable" : "not started")) +
        "</div></div>"
      );
    })
    .join("");
  return (
    "<h2>Workflow · " +
    esc(run.workflow?.version ?? "unavailable") +
    "</h2><p>" +
    esc(run.id) +
    " · " +
    esc(run.status) +
    " · " +
    model.nodes.size +
    ' recorded nodes</p><div class="graphLegend">' +
    legend +
    "</div>" +
    (run.removed
      ? "Execution history unavailable"
      : !run.steps?.length
        ? "No executions recorded"
        : "") +
    (model.incomplete ? " Some identities unavailable." : "") +
    '<div class="graphScroll" role="region" aria-label="Recorded workflow dependencies" tabindex="0"><div class="graphCanvas"><svg class="graphLinks" aria-hidden="true" width="60"></svg>' +
    (rows || "Stages unavailable") +
    "</div></div>"
  );
}

export function nodeDetail(n, esc) {
  const { step, gate, files } = n;
  const block = (title, value) =>
    "<h3>" +
    title +
    "</h3><pre>" +
    esc(value == null ? "Unavailable" : JSON.stringify(value, null, 2)) +
    "</pre>";
  return (
    "<p>" +
    esc(n.label) +
    " · " +
    esc(n.state) +
    "</p>" +
    (n.approval
      ? block("Approval ID", gate?.id) +
        block("Approval subject", gate?.subject) +
        block(
          "Decision history",
          gate?.outcome
            ? gate
            : n.state === "waiting for approval"
              ? "Pending approval"
              : null,
        )
      : "") +
    (step
      ? block("Execution status", step.status) +
        block("Report", step.report) +
        block("Findings", step.report?.findings) +
        "<h3>Artifacts</h3>" +
        (files
          .map((a) =>
            /^[\w-]+$/.test(a.id)
              ? '<button data-a="file:' +
                esc(a.id) +
                '">' +
                esc(a.name || a.id) +
                "</button>"
              : "Unavailable",
          )
          .join(" ") || "Unavailable")
      : "")
  );
}

// Route stage edges in a separate gutter. The adjacent text remains the
// authoritative relationship description for dense joins and screen readers.
export function connectStages(region, model) {
  const rows = [...region.querySelectorAll(".graphRow")];
  const svg = region.querySelector(".graphLinks");
  const draw = () => {
    const positions = new Map();
    const centers = rows.map((row, i) => {
      const y = row.offsetTop + row.offsetHeight / 2;
      positions.set(model.rows[i].id, y);
      return y;
    });
    const paths = [];
    for (const [i, group] of model.rows.entries()) {
      for (const parent of group.parents) {
        const y = positions.get(parent) + 7,
          end = centers[i] - 7;
        const lane = 6 + ((i + paths.length) % 6) * 7;
        paths.push(
          '<path d="M60 ' +
            y +
            " H" +
            lane +
            " V" +
            end +
            ' H57 m-6 -5 l6 5 -6 5"/>',
        );
      }
    }
    svg.setAttribute(
      "height",
      String(region.querySelector(".graphCanvas").offsetHeight),
    );
    svg.innerHTML = paths.join("");
  };
  draw();
  model.observer = new ResizeObserver(draw);
  for (const row of rows) model.observer.observe(row);
}
