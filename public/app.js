import { watchRun } from "./run-live.js";
import { code, prose, output as pre, detail, artifactView } from "./output.js";
const $ = (s) => document.querySelector(s),
  view = $("section"),
  modal = $("dialog");
const esc = (x) =>
  String(x ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const pretty = (o) => JSON.stringify(o, null, 2),
  badge = (s) =>
    '<span class="badge ' +
    esc(s) +
    '">' +
    esc(s).replaceAll("_", " ") +
    "</span>",
  btn = (a, t, c = "") =>
    '<button class="' + c + '" data-a="' + esc(a) + '">' + esc(t) + "</button>",
  card = (title, html) =>
    "<article><h2>" + esc(title) + "</h2>" + html + "</article>",
  grid = (html) => '<div class="grid">' + html + "</div>",
  row = (h) => '<div class="row">' + h + "</div>",
  field = (label, id, value, rows = 0) =>
    "<label>" +
    esc(label) +
    (rows
      ? '<textarea rows="' +
        rows +
        '" id="' +
        id +
        '">' +
        esc(value) +
        "</textarea>"
      : '<input id="' + id + '" value="' + esc(value) + '">') +
    "</label>",
  date = (t) => new Date(t).toLocaleString(),
  options = (items) =>
    items
      .map(([v, t]) => '<option value="' + esc(v) + '">' + esc(t) + "</option>")
      .join("");
let state,
  workflow,
  definition,
  live,
  run,
  paused = false,
  pending = [],
  events = [],
  page,
  selection,
  token = "",
  lastError;
modal.addEventListener("close", () => {
  const key = $("#providerKey");
  if (key) key.value = "";
});
function error(e) {
  const out = $("output");
  out.textContent = e.message;
  out.hidden = false;
  if (modal.open) {
    document.body.append(out);
    modal.append(out);
  } else document.body.append(out);
  clearTimeout(lastError);
  lastError = setTimeout(() => (out.hidden = true), 6000);
}
window.onunhandledrejection = (e) => error(e.reason);
let activeProject = "";
async function api(path, data, method = data ? "POST" : "GET", text = false) {
  if (
    activeProject &&
    (page === "Workflows" || page === "Agents") &&
    /^workflows(\/|$)/.test(path)
  )
    path += "?project=" + activeProject;
  const res = await fetch("/api/v1/" + path, {
    method,
    ...(method === "GET" && path.startsWith("runs/") && !text
      ? { signal: AbortSignal.timeout(15000) }
      : {}),
    headers: {
      "Content-Type": "application/json",
      "Idempotency-Key": crypto.randomUUID(),
      ...(token ? { Authorization: "Bearer " + token } : {}),
    },
    ...(["GET", "HEAD"].includes(method.toUpperCase())
      ? {}
      : { body: JSON.stringify(data) }),
  });
  if (!res.ok) {
    const error = new Error(
      path.startsWith("runs/") && method === "GET"
        ? "Run data unavailable"
        : (await res.json()).error.message,
    );
    throw Object.assign(error, { status: res.status });
  }
  return text ? res.text() : res.json();
}
function dialog(title, html) {
  if (modal.querySelector("output")) document.body.append($("output"));
  modal.setAttribute("aria-label", title);
  modal.innerHTML =
    row("<h2>" + esc(title) + "</h2>" + btn("close", "×")) + html;
  modal.showModal();
  modal.scrollTop = 0;
}
const pages = [
  "Overview",
  "Runs",
  "Approvals",
  "Workflows",
  "Agents",
  "Providers",
  "Integrations",
  "Policies",
  "Administration",
];
const groupings = [
  ["In progress", ["queued", "running"], "#6557dc"],
  ["Awaiting approval", ["waiting_approval"], "#df952b"],
  ["Needs attention", ["failed", "needs_attention"], "#d45264"],
  ["Complete", ["succeeded", "draft_created"], "#15977d"],
  ["Cancelled", ["cancelled"], "#8996af"],
];
const phases = [
  ["Brief", "prd"],
  ["Expert input", "refine"],
  ["Build", "plan"],
  ["Test", "write-tests"],
  ["Review", "verify"],
  ["Release", "candidate-revision"],
];
let runPanel = "summary";
function overview(rs, m) {
  let filter = -1,
    project = "";
  const redraw = () => {
    const subset = rs.filter((r) => !project || String(r.repo.id) === project);
    let cursor = 0;
    const slices = groupings.map(([name, states, color], i) => {
      const value = subset.filter((r) => states.includes(r.status)).length;
      const start = cursor;
      cursor += (360 * value) / (subset.length || 1);
      return {
        name,
        value,
        color,
        style: color + " " + start + "deg " + cursor + "deg",
      };
    });
    const matching = subset.filter(
      (r) => filter < 0 || groupings[filter][1].includes(r.status),
    );
    const repos = new Map(
      [...state.repositories, ...rs.map((r) => r.repo)].map((r) => [
        String(r.id),
        r.name,
      ]),
    );

    view.innerHTML =
      '<div class="overviewTools">' +
      select(
        "Project",
        "scopeFilter",
        [["", "All projects"], ...repos],
        project,
      ) +
      '<a href="#Integrations">Manage projects ↗</a></div>' +
      '<div class="overviewGrid">' +
      card(
        "Delivery status",
        '<div class="statusPlot"><button data-a="filter:-1" class="donut" data-pie="' +
          (subset.length
            ? "conic-gradient(" + slices.map((x) => x.style).join(",") + ")"
            : "var(--line)") +
          '"><span>' +
          subset.length +
          '<small>All runs</small></span></button><div class="key">' +
          slices
            .map(
              (x, i) =>
                '<button class="' +
                (filter === i ? "selected" : "") +
                '" data-a="filter:' +
                i +
                '"><span data-color="' +
                x.color +
                '"></span>' +
                x.name +
                "<b>" +
                x.value +
                "</b></button>",
            )
            .join("") +
          "</div></div>",
      ) +
      card(
        "Attention queue",
        '<div class="attention">' +
          (subset
            .filter((x) =>
              ["needs_attention", "waiting_approval", "failed"].includes(
                x.status,
              ),
            )
            .slice(0, 3)
            .map(
              (x) =>
                '<a href="#Runs/' +
                esc(x.id) +
                '"><span class="pin ' +
                esc(x.status) +
                '"></span><div><b>' +
                esc(x.task) +
                "</b><small>" +
                esc(
                  x.stage
                    ? phaseName(x.stage)
                    : human(x.status.replaceAll("_", " ")),
                ) +
                " · " +
                esc(x.repo.name) +
                "</small></div><span>→</span></a>",
            )
            .join("") ||
            '<p class="clearQueue">No decisions or blockers pending.</p>') +
          '</div><a href="#Approvals">Open approvals →</a>',
      ) +
      "</div>" +
      card(
        filter < 0 ? "Recent deliveries" : slices[filter].name,
        (filter >= 0 ? btn("filter:-1", "Clear filter") : "") +
          (matching
            .slice(0, 8)
            .map(
              (r) =>
                '<a class="deliveryRow" href="#Runs/' +
                esc(r.id) +
                '"><div><b>' +
                esc(r.task) +
                "</b><small>" +
                esc(r.repo.name) +
                " · " +
                esc(date(r.created)) +
                '</small></div><div class="miniStage"><small>' +
                esc(
                  r.status === "succeeded"
                    ? "Finished"
                    : r.status === "draft_created"
                      ? "Draft created"
                      : phaseName(r.stage),
                ) +
                '</small><span><u data-width="' +
                Math.round(
                  100 *
                    (["succeeded", "draft_created"].includes(r.status)
                      ? 1
                      : r.index / (r.total || 1)),
                ) +
                '%"></u></span></div>' +
                badge(r.status) +
                "<span>›</span></a>",
            )
            .join("") ||
            "<p>No deliveries here yet. Start a run or connect a repository.</p>") +
          '<div class="seeAll"><a href="#Runs">All runs →</a></div>',
      ) +
      detail("Workspace metrics", m);
    const donut = $(".donut");
    donut.style.setProperty("--pie", donut.dataset.pie);
    for (const el of view.querySelectorAll("[data-color]"))
      el.style.backgroundColor = el.dataset.color;
    for (const el of view.querySelectorAll("[data-width]"))
      el.style.width = el.dataset.width;
    $("#scopeFilter").onchange = () => {
      project = val("scopeFilter");
      filter = -1;
      redraw();
    };
  };
  actions.filter = (i) => {
    filter = +i;
    redraw();
  };
  redraw();
}
function runTabs() {
  return (
    '<div class="runTabs">' +
    [
      ["summary", "Summary"],
      ["history", "Agent history"],
      ["evidence", "Evidence"],
      ["events", "Event log"],
    ]
      .map(([key, title]) =>
        btn("panel:" + key, title, key === runPanel ? "selected" : ""),
      )
      .join("") +
    "</div>"
  );
}
function showPanel(key) {
  runPanel = key;
  if (key === "events") feed();
  for (const el of document.querySelectorAll("[data-pane]"))
    el.hidden = el.dataset.pane !== key;
  for (const el of document.querySelectorAll(".runTabs button"))
    el.classList.toggle("selected", el.dataset.a === "panel:" + key);
}
function inspectPhase(index) {
  const first = run.stages.findIndex((s) => phaseKey(s) === phases[index][1]);
  const last = phases[index + 1]
    ? run.stages.findIndex((s) => phaseKey(s) === phases[index + 1][1])
    : run.stages.length;
  const html = run.stages
    .slice(first, last)
    .map((stage) => {
      const steps = run.steps.filter((s) => s.stage === stage.id);
      return (
        '<div class="item"><h3>' +
        esc(phaseName(stage)) +
        "</h3>" +
        (steps.length
          ? steps
              .map((s) =>
                row(
                  btn(
                    "handoff:" + s.stepExecutionId,
                    human(s.member || s.role || s.phase) +
                      " · Round " +
                      (s.cycle + 1),
                  ) + badge(statusFor(s)),
                ),
              )
              .join("")
          : "<small>Not started · " +
            esc(
              stage.members.join(", ") || stage.requiredRole || "Controller",
            ) +
            "</small>") +
        "</div>"
      );
    })
    .join("");
  dialog(phases[index][0], html);
}

function items(rs) {
  return (
    rs
      .map(
        (r) =>
          '<div class="item">' +
          row(
            '<a href="#Runs/' +
              esc(r.runId || r.id) +
              '"><b>' +
              esc(r.task) +
              "</b></a>" +
              badge(r.status || r.role),
          ) +
          "<small>" +
          esc(r.repo?.name || r.digest) +
          " · " +
          date(r.created) +
          "</small></div>",
      )
      .join("") || "<p>No matching runs.</p>"
  );
}
let route = 0,
  graph,
  model,
  selectedNode;
function clearRun() {
  $("#runStatus")?.remove();
  cancelAnimationFrame(feedFrame);
  feedFrame = null;
  model?.observer?.disconnect();
  live?.close();
  live = run = model = selectedNode = selection = null;
  events = [];
  pending = [];
  if (modal.open) modal.close();
  if (modal.querySelector("output")) document.body.append($("output"));
  modal.replaceChildren();
  modal.setAttribute("aria-label", "");
  $("output").hidden = true;
  $("output").textContent = "";
  view.replaceChildren();
}
async function load() {
  const version = ++route;
  clearRun();
  paused = false;
  historyRound = null;
  runPanel = "summary";
  const [p, id] = location.hash.slice(1).split("/");
  page = pages.includes(p) ? p : "Overview";
  try {
    const providers = await api("providers");
    if (version !== route) return;
    state = providers;
  } catch (e) {
    if (version !== route) return;
    view.innerHTML = card(
      "Sign in",
      field("OIDC bearer token", "token", "").replace(
        "<input",
        '<input type="password"',
      ) + btn("login", "Continue"),
    );
    throw e;
  }
  $("nav").innerHTML = pages
    .map(
      (x) =>
        (({
          Overview: "<small>Delivery</small>",
          Workflows: "<small>Project setup</small>",
          Providers: "<small>Workspace</small>",
        })[x] || "") +
        '<a class="' +
        (page === x ? "active" : "") +
        '" href="#' +
        x +
        '"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="' +
        {
          Overview: "M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
          Runs: "M6 4l14 8-14 8z",
          Approvals: "M3 12l6 6L21 5",
          Agents: "M5 20v-2a7 6 0 0 1 14 0v2M8 7a4 4 0 1 0 8 0a4 4 0 1 0-8 0",
          Workflows: "M4 3h6v6H4z M14 15h6v6h-6z M7 9v9h7",
          Providers: "M3 7l9-4 9 4-9 4z M3 12l9 4 9-4 M3 17l9 4 9-4",
          Integrations:
            "M9 15l6-6 M10 7l3-3a5 5 0 0 1 7 7l-3 3 M14 17l-3 3a5 5 0 0 1-7-7l3-3",
          Policies: "M12 2l8 4v6q0 5-8 10-8-5-8-10V6z M8 12l3 3 5-6",
          Administration:
            "M4 6h5m4 0h7M4 12h10m4 0h2M4 18h2m4 0h10M9 4v4m5 2v4M8 16v4",
        }[x] +
        '"/></svg>' +
        x +
        "</a>",
    )
    .join("");
  $("footer").innerHTML =
    "<p>" +
    esc(state.local ? "Local development" : state.actor) +
    "<br>" +
    (state.worker ? "● Worker online" : "○ Worker offline") +
    "</p>" +
    btn("theme", "Light / dark");
  $("header").innerHTML =
    "<h1>" + page + "</h1>" + btn("new", "＋ New run", "primary");
  if (id && page === "Runs") {
    if (!/^[a-zA-Z0-9_-]+$/.test(id)) {
      view.textContent = "Run unavailable";
      return;
    }
    view.innerHTML = '<p role="status">Loading run…</p>';
    graph = await import("./graph.js").catch(() => null);
    if (version !== route) return;
    subscribe(id);
    return;
  }
  if (["Overview", "Runs"].includes(page)) {
    const rs = await api("runs?limit=500");
    if (version !== route) return;
    if (page === "Overview") {
      const metrics = await api("metrics");
      if (version === route) overview(rs, metrics);
    } else {
      view.innerHTML = card(
        "Run history",
        field(
          "Filter by task, repository, date, workflow, role or status",
          "query",
          "",
        ) +
          '<div id="results">' +
          items(rs) +
          "</div>",
      );
      $("#query").oninput = (e) =>
        ($("#results").innerHTML = items(
          rs.filter((r) =>
            JSON.stringify(r)
              .toLowerCase()
              .includes(e.target.value.toLowerCase()),
          ),
        ));
    }
  } else if (page === "Approvals") {
    const queue = await api("approvals");
    if (version === route)
      view.innerHTML = card("Your decision queue", items(queue));
  } else if (["Workflows", "Agents"].includes(page)) {
    if (
      !state.repositories.some((x) => !x.demo && String(x.id) === activeProject)
    )
      activeProject = "";
    workflow = await api("workflows");
    if (version !== route) return;
    definition =
      workflow.draft?.definition || structuredClone(workflow.versions.at(-1));
    edit();
  } else if (page === "Integrations") await integrations();
  else if (page === "Providers") providerPage();
  else if (page === "Policies") policyEditor();
  else await adminEditor();
}
const val = (id) => $("#" + id).value.trim(),
  checked = (id) => $("#" + id).checked,
  num = (label, id, v, min = 1, max = 1e9) =>
    field(label, id, v).replace(
      "<input",
      '<input type="number" min="' + min + '" max="' + max + '"',
    ),
  toggle = (label, id, on) =>
    '<label class="tick"><input type="checkbox" id="' +
    id +
    '" ' +
    (on ? "checked" : "") +
    ">" +
    esc(label) +
    "</label>",
  select = (label, id, choices, v) =>
    "<label>" +
    esc(label) +
    '<select id="' +
    id +
    '">' +
    choices
      .map((c) => {
        const [k, t] = Array.isArray(c) ? c : [c, c];
        return (
          '<option value="' +
          esc(k) +
          '" ' +
          (k === v ? "selected" : "") +
          ">" +
          esc(t) +
          "</option>"
        );
      })
      .join("") +
    "</select></label>",
  choices = (title, id, items, selected = []) =>
    '<fieldset id="' +
    id +
    '"><legend>' +
    esc(title) +
    "</legend>" +
    items
      .map((x) => {
        const [k, t] = Array.isArray(x) ? x : [x, x];
        return (
          '<label class="tick"><input type="checkbox" value="' +
          esc(k) +
          '" ' +
          (selected.includes(k) ? "checked" : "") +
          ">" +
          esc(t) +
          "</label>"
        );
      })
      .join("") +
    "</fieldset>",
  chosen = (id) =>
    [...document.querySelectorAll("#" + id + " input:checked")].map(
      (x) => x.value,
    ),
  bullets = (xs) =>
    "<ul>" + xs.map((x) => "<li>" + esc(x) + "</li>").join("") + "</ul>",
  human = (x) => x.replaceAll("-", " ").replace(/^./, (s) => s.toUpperCase()),
  summary = (d) =>
    "<p>" +
    d.defaults.maxParallel +
    " parallel agents · " +
    d.defaults.agentTimeoutSeconds +
    "s timeout · " +
    d.defaults.maxReworkCycles +
    " rework cycles</p>" +
    d.stages
      .filter((s) => s.enabled !== false)
      .map(
        (s) =>
          '<div class="item">' +
          row("<b>" + esc(s.id) + "</b>" + badge(s.kind)) +
          "<small>" +
          esc(
            s.profiles?.join(" · ") ||
              s.profile ||
              s.requiredRole ||
              s.operation ||
              s.taskSet ||
              s.policy ||
              s.strategy,
          ) +
          "</small></div>",
      )
      .join("") +
    bullets(
      d.profiles.map(
        (p) =>
          p.id +
          " · " +
          (p.tools ||
            (p.role === "implementation" ? "workspace-write" : "read-only")),
      ),
    );
function guidance(role) {
  const d = workflow.disciplines[role];
  if (!d?.prompt)
    return "<p>Define this specialist with product instructions. Organization standards still apply.</p>";
  return (
    '<div class="guide"><h3>Definition</h3><p>' +
    esc(d.definition) +
    "</p><h3>Rules</h3>" +
    bullets(d.rules) +
    "<h3>Guidelines</h3>" +
    bullets(d.guidelines) +
    "<h3>Role prompt</h3><p>" +
    esc(d.prompt) +
    "</p><h3>Organization standards</h3>" +
    bullets(state.policy.standards.map((x) => x.id + " · " + x.rule)) +
    "</div>"
  );
}
function edit() {
  const agent = page === "Agents",
    type = agent ? "profiles" : "stages",
    list = definition[type],
    limits = definition.defaults;
  const affected = (x) =>
    definition.stages
      .filter((s) =>
        agent
          ? s.profile === x.id || s.profiles?.includes(x.id)
          : s.dependsOn?.includes(x.id) ||
            s.when?.stage === x.id ||
            s.onRework === x.id,
      )
      .map((s) => s.id);
  const describe = (x, i) =>
    '<div class="node">' +
    row(
      "<b>" +
        esc(x.id) +
        "</b>" +
        badge(
          x.enabled === false
            ? "disabled"
            : agent
              ? state.connections.find((p) => p.id === x.provider)?.name ||
                x.provider
              : x.kind,
        ),
    ) +
    "<p>" +
    esc(
      agent
        ? workflow.disciplines[x.role]?.title || x.role
        : x.task ||
            x.subject ||
            x.operation ||
            x.taskSet ||
            x.policy ||
            x.strategy,
    ) +
    "</p><small>" +
    esc(
      agent
        ? (x.model || "Provider default") +
            " · " +
            (x.tools ||
              (x.role === "implementation" ? "workspace-write" : "read-only"))
        : "After " + (x.dependsOn?.join(", ") || "start"),
    ) +
    "</small>" +
    (agent
      ? "<p>" +
        esc(workflow.disciplines[x.role]?.definition || x.instructions) +
        "</p>"
      : "") +
    row(
      btn("edit:" + i, agent ? "Review & edit" : "Configure") +
        "<small>" +
        esc(affected(x).length + " dependents") +
        "</small>",
    ) +
    "</div>";
  view.innerHTML =
    card(
      "Project scope",
      select(
        "Edit agents and workflow for",
        "projectScope",
        [
          ["", "Organization template"],
          ...state.repositories
            .filter((r) => !r.demo)
            .map((r) => [String(r.id), r.name]),
        ],
        activeProject,
      ) +
        "<small>" +
        (activeProject
          ? "Changes apply only to this project. Publish a new version to use them on future runs."
          : "New projects copy this template. Published project teams stay independent.") +
        "</small>",
    ) +
    card(
      definition.id,
      row(
        field("Version", "version", definition.version) +
          (definition.schemaVersion === "2.0" && !agent
            ? btn("team", "Expert assignments")
            : "") +
          btn("defaults", "Workflow settings") +
          (agent ? '<a href="#Providers">Manage providers</a>' : "") +
          btn("add", "＋ Add " + (agent ? "profile" : "stage")),
      ) +
        row(
          btn("validate", "Preview plan") +
            btn("draft", "Save draft") +
            btn("publish", "Publish version", "primary"),
        ) +
        '<div id="impact" role="status"></div>',
    ) +
    '<div class="profileList">' +
    list.map(describe).join("") +
    "</div>" +
    "<details><summary>Versions and advanced settings</summary>" +
    card(
      "Version history",
      workflow.versions
        .slice()
        .reverse()
        .map((v, i) =>
          row(
            "<p>" +
              esc(v.id) +
              " · " +
              esc(v.version) +
              "</p>" +
              btn("restore:" + i, "Use as starting point"),
          ),
        )
        .join("") +
        "<details><summary>Advanced YAML</summary><p>Optional import and export. Apply changes before saving.</p>" +
        field("Workflow source", "yaml", pretty(definition), 18) +
        btn("importYaml", "Apply YAML") +
        "</details>",
    ) +
    "</details>";
  $("#projectScope").onchange = () => {
    activeProject = val("projectScope");
    load();
  };
  $("#version").oninput = (e) => (definition.version = e.target.value.trim());
  async function validate(preview = false) {
    const panel = $("#impact");
    try {
      const v = await api(
        "workflows/" + encodeURIComponent(definition.id) + "/validate",
        { definition },
      );
      if (!panel.isConnected) return;
      $("#yaml").value = v.yaml;
      if (!preview && panel.textContent.match(/saved|published/)) return true;
      panel.innerHTML = preview
        ? "<h3>Validated plan</h3>" + summary(definition)
        : "<p>Valid workflow · " + v.plan.length + " active stages</p>";
      return true;
    } catch (e) {
      panel.innerHTML = '<p class="warning">' + esc(e.message) + "</p>";
      return false;
    }
  }
  validate();
  function done() {
    modal.close();
    edit();
  }
  function editor(i) {
    const adding = i === undefined,
      x = adding
        ? agent
          ? { id: "custom", role: "custom", provider: "codex" }
          : { id: "additional", kind: "agent", task: "refine" }
        : list[i];
    const ids = definition.stages.filter((s) => s !== x).map((s) => s.id),
      profiles = definition.profiles.map((p) => p.id);
    dialog(
      (adding ? "Add " : "Edit ") + (agent ? "agent" : "stage"),
      grid(
        field("Identifier", "nodeid", x.id) +
          toggle("Enabled", "enabled", x.enabled !== false),
      ) +
        (agent
          ? grid(
              select(
                "Discipline",
                "roleSelect",
                [...Object.keys(workflow.disciplines), ["", "Custom"]],
                workflow.disciplines[x.role] ? x.role : "",
              ) +
                field(
                  "Custom role",
                  "customRole",
                  workflow.disciplines[x.role] ? "" : x.role,
                ),
            ) +
            grid(
              select(
                "Provider",
                "provider",
                [
                  ...state.connections.map((p) => [p.id, p.name]),
                  ["fake", "Demo fixture"],
                ],
                x.provider,
              ) +
                '<div id="modelField"></div>' +
                num(
                  "Timeout override in seconds",
                  "timeout",
                  x.timeout,
                  1,
                  3600,
                ) +
                select(
                  "Workspace permissions",
                  "tools",
                  [
                    ["", "Inherit role permissions"],
                    "read-only",
                    "workspace-write",
                  ],
                  x.tools || "",
                ),
            ) +
            field("Product definitions", "definitions", x.definitions, 2) +
            field("Additional rules", "rules", x.rules, 3) +
            field("Product guidelines", "guidelines", x.guidelines, 3) +
            field(
              "Additional prompt instructions",
              "instructions",
              x.instructions,
              4,
            ) +
            '<small>Context v1 · Discipline report v1 · Baseline rules are always included.</small><div id="guide"></div>'
          : select(
              "Stage type",
              "kind",
              [
                "agent",
                "agentGroup",
                "merge",
                "humanGate",
                "deterministic",
                "ci",
                "policyGate",
              ],
              x.kind,
            ) +
            choices("Depends on", "depends", ids, x.dependsOn) +
            '<div id="specific"></div><div id="predicate">' +
            grid(
              select(
                "Run only after",
                "condition",
                [["", "Always"], ...ids],
                x.when?.stage || "",
              ) +
                select(
                  "Required state",
                  "conditionStatus",
                  ["succeeded", "skipped"],
                  x.when?.status,
                ),
            ) +
            "</div>") +
        "<p>Used by " +
        esc(affected(x).join(", ") || "no other stages") +
        "</p>" +
        row(
          btn("apply", "Apply", "primary") +
            (adding ? "" : btn("copy", "Duplicate") + btn("remove", "Remove")),
        ),
    );
    if (agent) {
      const refresh = () => {
        $("#guide").innerHTML = guidance(val("roleSelect"));
        $("#customRole").disabled = !!val("roleSelect");
      };
      const updateModels = () => {
        const p = state.connections.find((p) => p.id === val("provider"));
        const current =
          val("provider") === x.provider ? x.model || "default" : "default";
        $("#modelField").innerHTML =
          select("Model", "model", modelChoices(p, current), current) +
          (p
            ? "<small>" +
              esc(providerStatus(p)) +
              " · " +
              (p.mode === "key" ? "API key" : "Subscription") +
              "</small>"
            : "");
      };
      $("#provider").onchange = updateModels;
      updateModels();
      $("#roleSelect").onchange = refresh;
      refresh();
    } else {
      function refresh() {
        const k = val("kind");
        $("#predicate").hidden = ![
          "agent",
          "agentGroup",
          "deterministic",
        ].includes(k);
        $("#specific").innerHTML = k.startsWith("agent")
          ? (k === "agent"
              ? select("Agent", "member", profiles, x.profile)
              : choices("Parallel agents", "members", profiles, x.profiles)) +
            field("Task", "taskName", x.task || "refine").replace(
              "<input",
              '<input list="phaseOptions"',
            ) +
            '<datalist id="phaseOptions">' +
            options(
              [
                "prd",
                "refine",
                "plan",
                "implement",
                "write-tests",
                "diagnose",
                "verify",
              ].map((k) => [k, phaseTitles[k]]),
            ) +
            "</datalist><small>Choose a delivery phase or enter a custom task.</small>"
          : k === "humanGate"
            ? grid(
                select(
                  "Approval subject",
                  "subject",
                  ["specification", "candidate-revision"],
                  x.subject,
                ) +
                  field(
                    "Approver role",
                    "approver",
                    x.requiredRole || "approver",
                  ),
              )
            : k === "deterministic"
              ? field(
                  "Task set from Integrations",
                  "taskSet",
                  x.taskSet || "repository-checks",
                )
              : k === "ci"
                ? select(
                    "GitHub Actions operation",
                    "operation",
                    ["publish-draft-and-observe", "mark-ready-and-confirm"],
                    x.operation,
                  )
                : k === "policyGate"
                  ? select(
                      "Rework target",
                      "rework",
                      [["", "Stop on failure"], ...ids],
                      x.onRework || "",
                    )
                  : "<p>Merge requirements and require conflict resolution.</p>";
      }
      $("#kind").onchange = refresh;
      refresh();
    }
    actions.apply = () => {
      const n = { id: val("nodeid"), enabled: checked("enabled") };
      if (
        !/^[a-zA-Z][\w.-]{0,79}$/.test(n.id) ||
        list.some((y) => y !== x && y.id === n.id)
      )
        throw Error("Use a unique identifier starting with a letter.");
      if (agent) {
        Object.assign(n, {
          role: val("roleSelect") || val("customRole"),
          provider: val("provider"),
          inputSchema: "context-v1",
          outputSchema: "discipline-report-v1",
        });
        for (const k of [
          "definitions",
          "rules",
          "guidelines",
          "instructions",
          "model",
          "tools",
          "timeout",
        ])
          if (val(k)) n[k] = k === "timeout" ? Number(val(k)) : val(k);
      } else {
        const k = (n.kind = val("kind"));
        n.dependsOn = chosen("depends");
        if (!$("#predicate").hidden && val("condition"))
          n.when = { stage: val("condition"), status: val("conditionStatus") };
        if (k.startsWith("agent")) {
          n.task = val("taskName");
          n.outputSchema = "discipline-report-v1";
          if (k === "agent") {
            n.profile = val("member");
            if (n.task === "implement") n.workspace = "isolated";
          } else {
            n.profiles = chosen("members");
            n.mode = "parallel";
          }
        }
        if (k === "merge") n.strategy = "require-resolution";
        if (k === "humanGate") {
          n.subject = val("subject");
          n.requiredRole = val("approver");
        }
        if (k === "ci") {
          n.provider = "github-actions";
          n.operation = val("operation");
        }
        if (k === "deterministic") n.taskSet = val("taskSet");
        if (k === "policyGate") {
          n.policy = "required-evidence-and-findings";
          if (val("rework")) n.onRework = val("rework");
        }
      }
      if (adding) list.push(n);
      else {
        list[i] = n;
        for (const s of definition.stages) {
          const rename = (id) => (id === x.id ? n.id : id);
          if (agent) {
            if (s.profile) s.profile = rename(s.profile);
            if (s.profiles) s.profiles = s.profiles.map(rename);
          } else {
            if (s.dependsOn) s.dependsOn = s.dependsOn.map(rename);
            if (s.when) s.when.stage = rename(s.when.stage);
            if (s.onRework) s.onRework = rename(s.onRework);
          }
        }
      }
      done();
    };
    actions.copy = () => {
      let id = x.id + "-copy";
      while (list.some((y) => y.id === id)) id += "2";
      list.push({ ...structuredClone(x), id });
      done();
    };
    actions.remove = () => {
      if (confirm("Remove " + x.id + "?")) {
        list.splice(i, 1);
        done();
      }
    };
  }
  async function save(a) {
    if (a === "publish" && !(await validate())) return;
    await api(
      "workflows/" + encodeURIComponent(definition.id) + "/" + a,
      { definition, revision: workflow.draft?.revision || 0 },
      a === "draft" ? "PUT" : "POST",
    );
    await load();
    $("#impact").textContent =
      a === "draft" ? "Draft saved" : "Version published";
  }
  Object.assign(actions, {
    edit: editor,
    add: () => editor(),
    validate: () => validate(true),
    draft: () => save("draft"),
    publish: () => save("publish"),
    restore: (i) => {
      if (confirm("Replace the current editor contents?")) {
        definition = structuredClone(workflow.versions.slice().reverse()[i]);
        edit();
      }
    },
    importYaml: async () => {
      const v = await api("workflows/" + definition.id + "/validate", {
        yaml: $("#yaml").value,
      });
      definition = v.definition;
      edit();
    },
    defaults: () => {
      dialog(
        "Workflow settings",
        field("Workflow ID", "workflowId", definition.id) +
          grid(
            num("Parallel agents", "parallel", limits.maxParallel, 1, 10) +
              num(
                "Default agent timeout in seconds",
                "limit",
                limits.agentTimeoutSeconds,
                1,
                3600,
              ) +
              num("Rework cycles", "cycles", limits.maxReworkCycles, 0, 10) +
              num("Optional token budget", "budget", limits.tokenBudget),
          ) +
          "<p>Codex is the default provider. Missing required evidence always blocks progression.</p>" +
          btn("apply", "Apply", "primary"),
      );
      actions.apply = () => {
        definition.id = val("workflowId");
        limits.maxParallel = +val("parallel");
        limits.agentTimeoutSeconds = +val("limit");
        limits.maxReworkCycles = +val("cycles");
        if (val("budget")) limits.tokenBudget = +val("budget");
        else delete limits.tokenBudget;
        done();
      };
    },
  });
}
function repeat(id, title, entries, render) {
  let n = 0;
  const container = $("#" + id);
  container.innerHTML = "<div></div>" + btn("add" + id, "＋ Add " + title);
  function append(entry = {}) {
    const key = id + n++,
      item = document.createElement("div");
    item.className = "item";
    item.dataset.key = key;
    item.innerHTML =
      render(entry, key) + btn("delete" + key, "Remove " + title);
    actions["delete" + key] = () => {
      if (confirm("Remove this " + title + "?")) item.remove();
    };
    container.firstElementChild.append(item);
  }
  entries.forEach(append);
  actions["add" + id] = () => append();
  return (fn) =>
    [...container.firstElementChild.children].map((x) => fn(x.dataset.key));
}
function policyEditor() {
  const p = state.policy;
  view.innerHTML =
    card(
      "Organization standards · v" + p.version,
      "<p>Every new run inherits these requirements. Each reviewer must provide a rationale and cite the candidate diff and checks. A failed or unknown assessment blocks release.</p>" +
        state.standards
          .map(
            (s) =>
              '<div class="item">' +
              badge(s.id) +
              " <b>" +
              esc(human(s.role)) +
              "</b><p>" +
              esc(s.rule) +
              "</p></div>",
          )
          .join(""),
    ) +
    card("Additional mandatory standards", '<div id="rules"></div>') +
    card(
      "Approval and evidence",
      grid(
        field("Policy owner", "owner", p.owner) +
          select(
            "Block open findings at or above",
            "threshold",
            ["info", "low", "medium", "high"],
            p.threshold,
          ) +
          num("Approval lifetime in hours", "ttl", p.ttlHours, 1, 720),
      ) +
        toggle("Require independent approval", "separate", p.separate) +
        toggle("Require CI evidence", "ci", p.controls.includes("ci")) +
        "<p>Local checks and independent reviews are mandatory. Existing runs retain their pinned requirements.</p>" +
        btn("saveSettings", "Publish policy", "primary"),
    );
  const rules = repeat(
    "rules",
    "standard",
    p.additional || [],
    (s, k) =>
      grid(
        field("Standard ID", k + "id", s.id) +
          select(
            "Accountable reviewer",
            k + "role",
            state.standards.map((x) => x.role),
            s.role,
          ),
      ) + field("Requirement and expected evidence", k + "rule", s.rule, 3),
  );
  actions.saveSettings = async () => {
    await api("policies", {
      version: p.version,
      owner: val("owner"),
      ttlHours: +val("ttl"),
      threshold: val("threshold"),
      separate: checked("separate"),
      controls: ["tests", "review", ...(checked("ci") ? ["ci"] : [])],
      additional: rules((k) => ({
        id: val(k + "id"),
        role: val(k + "role"),
        rule: val(k + "rule"),
      })),
    });
    await load();
  };
}
async function adminEditor() {
  const { users, days, audit, ...health } = await api("admin");
  view.innerHTML =
    card(
      "Access and retention",
      num("Retention in days", "days", days) +
        '<div id="users"></div>' +
        btn("saveSettings", "Save access and retention", "primary"),
    ) +
    card("System health", pre(health)) +
    card(
      "Audit history",
      audit
        .map((x) =>
          detail(
            x.record.timestamp +
              " · " +
              x.record.actor +
              " · " +
              x.record.action +
              " · " +
              x.record.target,
            x,
          ),
        )
        .join(""),
    );
  const roles = [
    "administrator",
    "workflow-editor",
    "run-operator",
    "reviewer",
    "approver",
    "product-owner",
    "release-approver",
  ];
  const read = repeat(
    "users",
    "user",
    Object.entries(users).map(([sub, u]) => ({ sub, ...u })),
    (u, k) =>
      field("OIDC subject", k + "sub", u.sub) +
      choices("Roles", k + "roles", roles, u.roles) +
      field(
        "Other approval roles, comma separated",
        k + "extra",
        u.roles?.filter((r) => !roles.includes(r)).join(", "),
      ) +
      choices(
        "Repositories",
        k + "repos",
        state.repositories.map((r) => [r.id, r.name]),
        u.repositories,
      ),
  );
  actions.saveSettings = async () => {
    const rows = read((k) => [
      val(k + "sub"),
      {
        roles: [
          ...chosen(k + "roles"),
          ...val(k + "extra")
            .split(",")
            .map((x) => x.trim())
            .filter(Boolean),
        ],
        repositories: chosen(k + "repos").map(
          (x) => state.repositories.find((r) => String(r.id) === x).id,
        ),
      },
    ]);
    if (new Set(rows.map((x) => x[0])).size !== rows.length)
      throw Error("User subjects must be unique");
    await api("admin", { days: +val("days"), users: Object.fromEntries(rows) });
    await load();
  };
}
const lines = (id) =>
  val(id)
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean);
function providerStatus(p) {
  if (!p.enabled) return "Disabled";
  if (!p.checked) return "Awaiting worker";
  if (!p.cli) return "CLI unavailable";
  if (p.mode === "key")
    return p.hasKey
      ? p.discovered?.length
        ? "Models loaded"
        : "Key saved"
      : "Key needed";
  return p.loggedIn ? "Signed in" : "Sign-in needed";
}
function modelChoices(p, selected, central = false) {
  if (!p) return [["default", "Demo fixture"]];
  const models = [...new Set([...p.models, ...(selected ? [selected] : [])])];
  return models.map((m) => [
    m,
    m === "default"
      ? central || p.model === "default"
        ? "CLI default"
        : "Use provider default · " + p.model
      : m,
  ]);
}
function providerPage() {
  view.innerHTML =
    card(
      "Model providers",
      '<p>Choose how each provider authenticates on the worker. Then choose a provider and model for each profile in <a href="#Agents">Agents</a>.</p><small>Live runs use the saved connection. The signed-addition walkthrough uses simulated agents. The local calculator uses live models.</small>',
    ) +
    grid(
      state.connections
        .map((p) =>
          card(
            p.name,
            row(
              badge(providerStatus(p)) +
                "<small>" +
                esc(p.cli || "Worker CLI") +
                "</small>",
            ) +
              "<p>" +
              esc(
                p.mode === "key"
                  ? "API key · usage billing"
                  : "Subscription · CLI sign-in",
              ) +
              "</p>" +
              "<p>Default model · <b>" +
              esc(p.model === "default" ? "CLI default" : p.model) +
              "</b></p>" +
              "<p>" +
              esc(p.models.length - 1) +
              " model choices · " +
              (p.hasKey ? "Encrypted key stored" : "No stored key") +
              "</p>" +
              (p.mode === "subscription"
                ? "<small>Sign in on the worker with <code>" +
                  (p.id === "codex" ? "codex login" : "claude auth login") +
                  "</code>, then check the connection. Your plan determines model access.</small>"
                : "<small>Refresh models to query this provider using the saved key. The list may include models unsupported by the CLI.</small>") +
              '<div class="flow">' +
              (state.admin
                ? btn("connection:" + p.id, "Configure", "primary") +
                  btn(
                    "refreshModels:" + p.id,
                    p.mode === "key" ? "Refresh models" : "Check sign-in",
                  )
                : "") +
              '</div><small id="status' +
              p.id +
              '" role="status"></small>',
          ),
        )
        .join(""),
    );
}
function editConnection(id) {
  const p = state.connections.find((p) => p.id === id);
  dialog(
    p.name,
    '<form id="providerForm" autocomplete="off">' +
      toggle("Enabled for live runs", "providerEnabled", p.enabled) +
      select(
        "Authentication",
        "authentication",
        [
          [
            "subscription",
            id === "codex"
              ? "ChatGPT subscription via Codex"
              : "Claude subscription via Claude Code",
          ],
          ["key", "API key · separate usage billing"],
        ],
        p.mode,
      ) +
      '<div id="subscriptionInfo"><p>Use the worker’s existing CLI session. Sign in on the worker with <code>' +
      (id === "codex" ? "codex login" : "claude auth login") +
      "</code>. No subscription password or token is needed here.</p></div>" +
      '<div id="keyEntry"><label>' +
      (p.hasKey ? "Replace API key · leave blank to keep" : "API key") +
      '<input id="providerKey" type="password" autocomplete="new-password" spellcheck="false"></label><p>Saved keys are encrypted. Refresh models after saving to retrieve the API catalog.</p></div>' +
      (p.hasKey ? toggle("Remove stored key", "removeKey", false) : "") +
      '<div id="defaultModelField"></div>' +
      field(
        "Additional model IDs · one per line",
        "extraModels",
        p.extra.join("\n"),
        3,
      ) +
      "<p>Defaults apply to new live runs. Agents with a specific model keep their selection.</p>" +
      '<button type="submit" class="primary">Save provider</button></form>',
  );
  function refresh() {
    const keyMode = val("authentication") === "key";
    $("#subscriptionInfo").hidden = keyMode;
    $("#keyEntry").hidden = !keyMode;
    const selected = $("#defaultModel")?.value || p.model;
    const models = [...new Set([...p.models, ...lines("extraModels")])];
    $("#defaultModelField").innerHTML = select(
      "Default model",
      "defaultModel",
      modelChoices({ ...p, models }, selected, true),
      selected,
    );
  }
  $("#authentication").onchange = refresh;
  $("#extraModels").oninput = refresh;
  refresh();
  $("#providerForm").onsubmit = async (event) => {
    event.preventDefault();
    const mode = val("authentication"),
      remove = !!$("#removeKey")?.checked;
    if (remove && !confirm("Remove this stored API key?")) return;
    await api("model-providers/" + id, {
      mode,
      version: p.version,
      enabled: checked("providerEnabled"),
      model: val("defaultModel"),
      extra: lines("extraModels"),
      remove,
      key: mode === "key" ? val("providerKey") : "",
    });
    $("#providerKey").value = "";
    modal.close();
    await load();
    $("#status" + id).textContent = "Provider saved";
  };
}
async function refreshModels(id) {
  const previous = state.connections.find((p) => p.id === id);
  const status = $("#status" + id);
  status.textContent = "Checking…";
  try {
    const response = await api("model-providers/" + id + "/refresh", {});
    if (response.pending) {
      let refreshed = false;
      for (let n = 0; n < 25; n++) {
        await new Promise((r) => setTimeout(r, 600));
        const p = (await api("providers")).connections.find((p) => p.id === id);
        if (p.checked !== previous.checked) {
          refreshed = true;
          break;
        }
      }
      if (!refreshed)
        throw Error("Worker did not respond. Check the worker is running.");
    }
    if (page === "Providers") {
      await load();
      $("#status" + id).textContent =
        "Checked " + new Date().toLocaleTimeString();
    }
  } finally {
    if (status.isConnected) status.textContent = "";
  }
}

function projectSummary(r) {
  const a = r.analysis;
  return (
    row("<b>" + esc(r.name) + "</b>" + badge(r.branch)) +
    "<p>" +
    esc(a.stacks.join(" · ") || "No supported runtime detected") +
    "</p><small>" +
    esc(
      a.files + " files · " + a.tests + " test files · " + r.sha.slice(0, 8),
    ) +
    "</small>"
  );
}
function connectGitHub(existing) {
  dialog(
    existing ? "Refresh GitHub project" : "Connect a GitHub project",
    field("GitHub URL or owner/repository", "ghName", existing?.name || "") +
      field(
        "Base branch (blank uses the default)",
        "ghBranch",
        existing?.branch || "",
      ) +
      select(
        "Authentication",
        "ghAuth",
        [
          ...(state.local
            ? [["cli", "Signed-in GitHub CLI on this computer"]]
            : []),
          ["app", "GitHub App"],
        ],
        existing?.auth || (state.local ? "cli" : "app"),
      ) +
      field(
        "GitHub App installation ID",
        "ghInstallation",
        existing?.installation || "",
      ) +
      "<p>Analysis checks out a temporary copy and inspects files, frameworks, tests and Actions workflows. It does not execute project scripts or publish changes.</p>" +
      btn("inspectGitHub", "Check out and analyze", "primary") +
      '<p id="scanStatus" role="status"></p>',
  );
  const toggleApp = () =>
    ($("#ghInstallation").parentElement.hidden = val("ghAuth") !== "app");
  $("#ghAuth").onchange = toggleApp;
  toggleApp();
  actions.inspectGitHub = async () => {
    const status = $("#scanStatus"),
      button = $('[data-a="inspectGitHub"]');
    button.disabled = true;
    status.textContent =
      "Checking repository access and analyzing the checkout…";
    try {
      const { scan, ticket, profiles } = await api("projects/inspect", {
        name: val("ghName"),
        branch: val("ghBranch"),
        auth: val("ghAuth"),
        installation: val("ghInstallation"),
      });
      if (!status.isConnected || !modal.open) return;
      const current = state.repositories.find((p) => p.id === scan.id);
      const a = scan.analysis;
      dialog(
        "Review project setup",
        projectSummary(scan) +
          "<h3>Proposed project agents</h3>" +
          profiles
            .map(
              (p) =>
                "<details><summary>" +
                esc(human(p.role)) +
                "</summary><p>" +
                esc(p.definitions) +
                "</p><p>" +
                esc(p.instructions) +
                "</p></details>",
            )
            .join("") +
          (current
            ? toggle(
                "Create a new agent draft from this scan. Keep the published team until I publish the draft.",
                "regenerate",
                false,
              )
            : "<p>These agents will have their own definitions, prompts and version history.</p>") +
          "<h3>Pull requests</h3>" +
          select(
            "GitHub Actions workflow",
            "ghWorkflow",
            [
              ["", "Draft only · no automatic promotion"],
              ...a.workflows.map((w) => [w.file, w.file]),
            ],
            current?.workflow || "",
          ) +
          field(
            "Required check names, one per line",
            "ghJobs",
            current?.required?.join("\n") || "",
            3,
          ) +
          "<small>Draft only leaves the PR open for human review. With Actions enabled, all required jobs, expert reviews and release approval must pass before marking ready. No automatic merge.</small>" +
          "<h3>Local verification</h3>" +
          (state.nativeNode
            ? toggle(
                "Use isolated local Node for standalone .mjs tests (no Docker)",
                "nativeNode",
                current?.nativeNode ?? false,
              )
            : "") +
          "<div id='dockerHelp'><small>Use a trusted Docker image with the required tools and dependencies. Container networking is disabled.</small><div id='projectChecks'></div></div>" +
          toggle(
            "Authorize pushing an aisdlc/ branch and creating draft PRs for this project",
            "authorizeGitHub",
            false,
          ) +
          btn("connectProject", "Save project", "primary"),
      );
      const jobs = () => {
        const w = a.workflows.find((x) => x.file === val("ghWorkflow"));
        $("#ghJobs").parentElement.hidden = !w;
        if (w) $("#ghJobs").value = w.jobs.join("\n");
      };
      $("#ghWorkflow").onchange = jobs;
      $("#ghJobs").parentElement.hidden = !val("ghWorkflow");
      const checks = repeat(
        "projectChecks",
        "check",
        current?.tasks || [a.runner],
        (t, k) =>
          grid(
            field("Container image", k + "image", t.image || a.runner.image) +
              field("Working directory", k + "cwd", t.cwd || ""),
          ) +
          field(
            "Command and arguments, one per line. Include {testFile} for generated tests.",
            k + "args",
            t.args?.join("\n") || "",
            3,
          ),
      );
      if ($("#nativeNode")) {
        $("#nativeNode").onchange = () =>
          ($("#dockerHelp").hidden = checked("nativeNode"));
        $("#nativeNode").onchange();
      }
      actions.connectProject = async () => {
        const project = await api("projects/connect", {
          ticket,
          workflow: val("ghWorkflow"),
          required: lines("ghJobs"),
          authorize: checked("authorizeGitHub"),
          nativeNode: !!$("#nativeNode") && checked("nativeNode"),
          regenerate: !!$("#regenerate") && checked("regenerate"),
          tasks: checks((k) => ({
            image: val(k + "image"),
            args: lines(k + "args"),
            cwd: val(k + "cwd"),
          })),
        });
        modal.close();
        activeProject = String(project.id);
        location.hash = "Agents";
      };
    } catch (e) {
      status.textContent = e.message;
    } finally {
      button.disabled = false;
    }
  };
}

async function integrations() {
  actions.github = () => connectGitHub(null);
  actions.rescan = (id) =>
    connectGitHub(state.repositories.find((x) => String(x.id) === id));
  actions.teamProject = (id) => {
    activeProject = id;
    location.hash = "Agents";
  };
  view.innerHTML =
    card(
      "GitHub projects",
      (state.admin
        ? row(
            "<span>Connect a repository to generate its own team.</span>" +
              btn("github", "Connect GitHub repository", "primary"),
          )
        : "") +
        state.repositories
          .filter((r) => r.analysis)
          .map(
            (r) =>
              '<div class="item">' +
              projectSummary(r) +
              row(
                btn("teamProject:" + r.id, "Project agents") +
                  (state.admin
                    ? btn("rescan:" + r.id, "Refresh & configure")
                    : "") +
                  badge(r.workflow || "Draft only"),
              ) +
              "</div>",
          )
          .join(""),
    ) +
    card(
      "Connections",
      state.repositories
        .map((r) =>
          row(
            "<b>" +
              esc(r.name) +
              "</b>" +
              btn("test:" + r.id, "Test connection"),
          ),
        )
        .join("") +
        "<p>" +
        esc(state.worker ? "Worker online" : "Worker offline") +
        " · " +
        (state.exportEnabled ? "Export enabled" : "SSE only") +
        "</p>",
    );
  if (!state.admin) return;
  const data = await api("integrations");
  view.innerHTML +=
    '<details class="settingsFold"><summary>Manual GitHub installations</summary>' +
    card(
      "GitHub installations",
      '<p>Credentials stay on the server. Authorize publication only for trusted test repositories.</p><div id="repos"></div>',
    ) +
    '</details><details class="settingsFold"><summary>Shared test commands</summary>' +
    card(
      "Repository checks",
      '<p>Tasks sharing a set run in the order shown. Use {testFile} on its own argument line to run each generated test. The local demo uses its built-in fixture.</p><div id="tasks"></div>',
    ) +
    '</details><details class="settingsFold"><summary>Pricing and exports</summary>' +
    card(
      "Model pricing",
      '<p>Estimated USD per million tokens.</p><div id="rates"></div>',
    ) +
    card(
      "Ethogram",
      toggle("Enable signed outbound delivery", "export", data.exportEnabled) +
        "<p>Configure the trusted destination and signing secret on the maintenance host.</p>",
    ) +
    "</details>" +
    btn("saveSettings", "Save integrations", "primary");
  const repos = repeat(
    "repos",
    "repository",
    data.repositories,
    (r, k) =>
      grid(
        field("Owner/repository", k + "name", r.name) +
          num("Repository ID", k + "id", r.id, 1, Number.MAX_SAFE_INTEGER) +
          num(
            "Installation ID",
            k + "app",
            r.installation,
            1,
            Number.MAX_SAFE_INTEGER,
          ) +
          field("Base branch", k + "branch", r.branch || "main") +
          field("Workflow filename", k + "workflow", r.workflow || "ci.yml"),
      ) +
      field(
        "Required job names, one per line",
        k + "required",
        r.required?.join("\n"),
        3,
      ) +
      choices(
        "Write permissions",
        k + "ops",
        [
          ["publish-draft-and-observe", "Push branch and open draft"],
          ["mark-ready-and-confirm", "Mark approved draft ready"],
        ],
        r.operations,
      ) +
      toggle("Dispatch workflow on aisdlc/*", k + "dispatch", !!r.dispatch),
  );
  const tasks = repeat(
    "tasks",
    "task",
    Object.entries(data.taskSets).flatMap(([set, ts]) =>
      ts.map((t) => ({ ...t, set })),
    ),
    (t, k) =>
      grid(
        field("Task set", k + "set", t.set || "repository-checks") +
          field("Container image", k + "image", t.image) +
          field("Working directory", k + "cwd", t.cwd) +
          num("Timeout in seconds", k + "time", t.timeout || 60, 1, 3600),
      ) +
      field(
        "Program and arguments, one per line",
        k + "args",
        t.args?.join("\n"),
        4,
      ),
  );
  const rates = repeat(
    "rates",
    "model",
    Object.entries(data.prices?.models || {}).map(([model, r]) => ({
      model,
      ...r,
    })),
    (r, k) =>
      grid(
        field("Model", k + "model", r.model) +
          num("Input USD", k + "in", r.input, 0) +
          num("Output USD", k + "out", r.output, 0),
      ),
  );
  actions.saveSettings = async () => {
    await api("integrations", {
      version: data.version,
      exportEnabled: checked("export"),
      repositories: repos((k) => ({
        id: +val(k + "id"),
        name: val(k + "name"),
        installation: +val(k + "app"),
        branch: val(k + "branch"),
        workflow: val(k + "workflow"),
        required: lines(k + "required"),
        operations: chosen(k + "ops"),
        dispatch: checked(k + "dispatch"),
      })),
      tasks: tasks((k) => ({
        set: val(k + "set"),
        image: val(k + "image"),
        cwd: val(k + "cwd"),
        timeout: +val(k + "time"),
        args: lines(k + "args"),
      })),
      rates: rates((k) => ({
        model: val(k + "model"),
        input: +val(k + "in"),
        output: +val(k + "out"),
      })),
    });
    await load();
  };
}

const phaseTitles = {
  prd: "Write the user PRD",
  refine: "Add expert requirements",
  merge: "Assemble the PRD",
  reconcile: "Resolve questions with Product",
  specification: "Approve the PRD",
  plan: "Write the technical plan",
  implement: "Build the change",
  "write-tests": "Author independent tests",
  deterministic: "Run the test suite",
  diagnose: "Diagnose test failures",
  "publish-draft-and-observe": "Check the draft in CI",
  verify: "Review the candidate",
  policyGate: "Combine expert feedback",
  "candidate-revision": "Approve release",
  "mark-ready-and-confirm": "Confirm readiness",
};
const phaseKey = (s) => s?.task || s?.subject || s?.operation || s?.kind;
const phaseName = (s) => phaseTitles[phaseKey(s)] || human(s?.id || "complete");
function configureTeam() {
  const groups = ["refine", "write-tests", "verify"].map((task) =>
    definition.stages.find((s) => s.task === task && s.enabled !== false),
  );
  if (!groups.every((s) => s?.kind === "agentGroup"))
    throw Error("Configure each individual stage first.");
  const eligible = definition.profiles.filter(
    (p) => p.enabled !== false && p.role !== "implementation",
  );
  const input = (g, p, i) =>
    '<td><input type="checkbox" aria-label="' +
    esc(p.id + " " + g.task) +
    '" id="team' +
    i +
    g.task +
    '" ' +
    (g.profiles?.includes(p.id) ? "checked" : "") +
    "></td>";
  dialog(
    "Expert assignments",
    '<p>Product writes the brief first. All selected contributors must respond before approval. Each contributor also reviews the finished change.</p><div class="tableWrap"><table><thead><tr><th>Profile</th><th>PRD input</th><th>Write tests</th><th>Review</th></tr></thead><tbody>' +
      eligible
        .map(
          (p, i) =>
            "<tr><th>" +
            esc(human(p.id)) +
            "</th>" +
            groups.map((g) => input(g, p, i)).join("") +
            "</tr>",
        )
        .join("") +
      "</tbody></table></div><p>Organization standards require the five specialist disciplines and a Product review. Add or duplicate profiles in Agents to include more experts. A single objection triggers one consolidated revision.</p>" +
      num(
        "Maximum correction rounds",
        "teamLimit",
        definition.defaults.maxReworkCycles,
        0,
        10,
      ) +
      btn("apply", "Apply assignments", "primary"),
  );
  eligible.forEach((p, i) => {
    $("#team" + i + "refine").onchange = (e) => {
      if (e.target.checked) $("#team" + i + "verify").checked = true;
    };
  });
  actions.apply = async () => {
    const next = structuredClone(definition);
    for (const g of groups)
      next.stages.find((s) => s.id === g.id).profiles = eligible
        .filter((p, i) => checked("team" + i + g.task))
        .map((p) => p.id);
    next.defaults.maxReworkCycles = +val("teamLimit");
    await api("workflows/" + definition.id + "/validate", { definition: next });
    definition = next;
    modal.close();
    edit();
  };
}
function prdView(r) {
  const p = r.spec?.prd || r.productBrief?.prd;
  if (!p) return "<p>Product is preparing the user brief.</p>";
  return (
    "<h3>User and problem</h3><p>" +
    esc(p.user) +
    " · " +
    esc(p.problem) +
    "</p><p>" +
    esc(p.journey) +
    "</p><small>In scope</small><p>" +
    esc(p.scope) +
    "</p><small>Out of scope</small><p>" +
    esc(p.exclusions) +
    "</p><h3>Key measurable outcomes</h3>" +
    grid(
      p.kmos
        .map(
          (k) =>
            '<div class="kmo"><small>' +
            esc(k.metric) +
            "</small><b>" +
            esc(k.target) +
            "</b>" +
            esc(k.measurement) +
            "</div>",
        )
        .join(""),
    ) +
    "<h3>Acceptance requirements</h3>" +
    (r.spec?.contributions || [r.productBrief])
      .map(
        (o) =>
          '<div class="item"><b>' +
          esc(human(o.role)) +
          "</b>" +
          bullets(o.requirements.map((q) => q.id + " · " + q.statement)) +
          (o.findings?.length
            ? bullets(o.findings.map((f) => f.summary))
            : "") +
          "</div>",
      )
      .join("")
  );
}
function statusFor(s) {
  if (s.reusedAt) return "plan reused";
  if (s.routedTo === "Product") return "sent to Product";
  if (
    s.status === "succeeded" &&
    s.report &&
    (s.report.verdict !== "pass" ||
      s.report.assessments?.some((a) => a.outcome !== "pass") ||
      s.report.requirementChecks?.some((a) => a.outcome !== "pass") ||
      s.report.findings?.some(
        (f) => f.status === "open" && ["high", "critical"].includes(f.severity),
      ))
  )
    return "changes requested";
  if (s.phase === "diagnose" && s.report?.diagnosis)
    return s.report.diagnosis.cause + " issue";
  return String(s.status ?? "unknown").replaceAll("_", " ");
}
function handoffDetail(id) {
  const matches = run.steps.filter((x) => x.stepExecutionId === id);
  if (!id || matches.length !== 1)
    return dialog("Handoff", "Execution unavailable");
  const s = matches[0],
    o = s.report,
    stage = run.stages.find((x) => x.id === s.stage);
  const file = (key, title) => (key ? btn("file:" + key, title) : "");
  const gate = run.gates.find((g) => g.stepExecutionId === id);
  const docs = run.artifacts.filter(
    (a) =>
      a.producer?.stepExecutionId === id &&
      !["context", "report"].includes(a.name),
  );
  const from = s.handoff?.from || stage.dependsOn || ["request"],
    to =
      s.message?.to ||
      run.stages.filter((x) => x.dependsOn?.includes(s.stage)).map((x) => x.id);
  const label = (x) =>
    phaseName(run.stages.find((v) => v.id === x) || { id: x });
  dialog(
    phaseName(stage),
    row(
      badge(statusFor(s)) +
        "<small>" +
        date(s.started) +
        " · Attempt " +
        esc(s.attempt) +
        "</small>",
    ) +
      '<div class="route">' +
      esc(from.map(label).join(", ")) +
      " → <b>" +
      esc(human(s.member || "controller")) +
      "</b> → " +
      esc(s.routedTo || to.map(label).join(", ") || "Complete") +
      "</div>" +
      (s.reusedAt
        ? "<p>Saved plan reused on " +
          date(s.reusedAt) +
          ". Outstanding ownership and evidence checks moved to release.</p>"
        : s.error
          ? code(s.error, "log")
          : "") +
      (o?.prd ? prdView({ productBrief: o }) : "") +
      (o?.requirements?.length && !o.prd
        ? bullets(o.requirements.map((x) => x.id + " · " + x.statement))
        : "") +
      (o?.requirementChecks?.length
        ? "<h3>PRD verification</h3>" +
          bullets(
            o.requirementChecks.map(
              (x) => x.id + " · " + x.outcome + " · " + x.rationale,
            ),
          )
        : "") +
      (o?.feedback ? prose(o.feedback) : "") +
      (o?.assessments?.length
        ? bullets(
            o.assessments.map(
              (a) => a.id + " · " + a.outcome + " · " + a.rationale,
            ),
          )
        : "") +
      (o?.findings?.length
        ? bullets(o.findings.map((f) => f.summary + " " + f.recommendedAction))
        : "") +
      (o?.decisions?.length
        ? o.decisions
            .map((d) =>
              card(
                d.topic,
                "<p>" +
                  esc(d.recommendation) +
                  "</p><small>" +
                  esc(d.rationale) +
                  "</small>",
              ),
            )
            .join("")
        : "") +
      (o?.questions?.length ? bullets(o.questions) : "") +
      (o?.technicalPlan ? pre(o.technicalPlan) : "") +
      (o?.changeSet
        ? "<h3>Change set</h3>" +
          pre(o.changeSet) +
          "<h3>Technical debt</h3>" +
          pre(o.technicalDebt)
        : "") +
      (o?.tests
        ? o.tests
            .map(
              (t) =>
                "<p>" +
                esc(t.requirementRefs.join(", ")) +
                "</p>" +
                code(t.content, t.extension),
            )
            .join("")
        : "") +
      (o?.diagnosis ? pre(o.diagnosis) : "") +
      (s.summary?.reviewers
        ? "<h3>" +
          s.summary.reviewers.length +
          " reviews received</h3>" +
          (s.summary.reasons.length
            ? bullets(s.summary.reasons)
            : "<p>Everyone accepted this revision.</p>")
        : "") +
      (gate
        ? "<p>" +
          esc(gate.actor || gate.role) +
          " · " +
          esc(gate.outcome || "Waiting for a decision") +
          " " +
          esc(gate.reason) +
          "</p>"
        : "") +
      '<div class="flow">' +
      file(s.context, "Received context") +
      file(s.output, "Sent report") +
      docs.map((a) => file(a.id, human(a.name))).join("") +
      "</div>" +
      detail("Execution record", s),
  );
}
let historyRound = null;
function deliveryMap(r) {
  const current = r.stages[r.index],
    key = phaseKey(current);
  const i = r.index,
    steps = r.steps.filter(
      (s) =>
        s.cycle === r.cycle &&
        s.stage === current?.id &&
        s.status === "succeeded",
    );
  const next = r.stages
    .slice(i + 1)
    .find(
      (s) =>
        !(s.task === "diagnose" && r.checks?.pass && !r.failure) &&
        !(
          s.operation === "publish-draft-and-observe" &&
          r.checks?.pass === false
        ),
    );
  const messages = {
    prd: "Product is turning the request into a user journey and measurable outcomes.",
    refine:
      "Each expert receives the same Product brief. We wait for all contributions before merging.",
    reconcile:
      "Product is grouping related questions, resolving conflicting advice and recommending an answer for each decision.",
    specification:
      "Check the outcomes and resolve any open questions before planning starts.",
    plan: "Implementation is planning one change against the approved PRD.",
    implement: "Implementation is working in an isolated checkout.",
    "write-tests":
      "Test authors are writing executable checks against the approved requirements.",
    deterministic:
      "Running generated tests and repository checks on the same candidate.",
    diagnose:
      "Test is checking whether the failure comes from the code, tests or environment.",
    verify:
      "Reviewers work independently. Implementation waits for every response, then receives one combined list of changes.",
    policyGate: "Every reviewer must accept the same revision.",
    "candidate-revision":
      "All required reviewers accepted this revision. Review the evidence and decide whether to mark it ready.",
  };
  const focus =
    r.status === "draft_created"
      ? "Draft PR ready for human review"
      : r.status === "succeeded"
        ? "Ready for review"
        : r.status === "needs_attention"
          ? "Investigation needed"
          : r.status === "failed"
            ? "Run stopped"
            : r.status === "cancelled"
              ? "Cancelled"
              : phaseName(current);
  const msg =
    r.status === "draft_created"
      ? "Checks and expert reviews completed. This project leaves the PR in draft without approving release."
      : r.status === "succeeded"
        ? "All configured steps are complete. No deployment was performed."
        : r.error ||
          (["failed", "cancelled"].includes(r.status)
            ? "No further steps will run."
            : messages[key] || "The controller is processing this step.");
  const progress = phases;
  const index = progress.findLastIndex(
    ([, task]) => r.stages.findIndex((s) => phaseKey(s) === task) <= i,
  );
  return (
    '<div class="progress">' +
    progress
      .map(
        ([name], j) =>
          '<button data-a="phase:' +
          j +
          '" class="' +
          (j < index || r.status === "succeeded"
            ? "done"
            : j === index
              ? "here"
              : "") +
          '">' +
          (j < index || r.status === "succeeded" ? "✓ " : j + 1 + " · ") +
          name +
          "</button>",
      )
      .join("") +
    '</div><div class="now" aria-live="polite">' +
    row(
      "<h2>" +
        esc(focus) +
        "</h2>" +
        (current?.members.length > 1
          ? badge(steps.length + " of " + current.members.length + " received")
          : ""),
    ) +
    "<p>" +
    esc(msg) +
    "</p>" +
    row(
      "<small>" +
        (next && ["running", "queued", "waiting_approval"].includes(r.status)
          ? "Next · " + esc(phaseName(next))
          : "") +
        "</small>" +
        (r.productBrief ? btn("prd", "Read PRD & outcomes") : ""),
    ) +
    "</div>"
  );
}
function communication(r) {
  const round = historyRound ?? r.cycle;
  const selected = r.steps.filter((x) => x.cycle === round);
  const packets = r.artifacts.filter((a) => a.name === "feedback");
  const previous = packets.find((a) => a.cycle === round - 1);
  const outgoing = packets.find((a) => a.cycle === round);
  const rounds = Array.from({ length: r.cycle + 1 }, (_, i) =>
    btn(
      "round:" + i,
      (i === 0 ? "Initial delivery" : "Correction " + i) +
        (i === r.cycle ? " · latest" : ""),
      round === i ? "selected" : "",
    ),
  ).join("");
  const lane = (stage, index) => {
    const members = selected.filter((x) => x.stage === stage.id);
    const active =
      round === r.cycle &&
      index === r.index &&
      !["cancelled", "failed"].includes(r.status);
    if (!members.length && !active) return "";
    if (
      members.length === 1 &&
      members[0].status === "skipped" &&
      stage.task === "diagnose"
    )
      return "";
    const last = members.at(-1);
    const cells =
      members
        .map((s) => {
          const state = statusFor(s);
          const color =
            state === "changes requested" ||
            state === "failed" ||
            state === "code issue"
              ? "issue"
              : state === "succeeded"
                ? "ok"
                : "";
          return (
            '<button class="person ' +
            color +
            '" data-a="handoff:' +
            esc(s.stepExecutionId) +
            '"><b>' +
            esc(human(s.member || stage.requiredRole || "controller")) +
            "</b><small>" +
            esc(state) +
            " · " +
            new Date(s.started).toLocaleTimeString() +
            "</small></button>"
          );
        })
        .join("") +
      (active
        ? stage.members
            .filter((id) => !members.some((s) => s.member === id))
            .map(
              (id) =>
                '<span class="person"><b>' +
                esc(human(id)) +
                "</b><small>Waiting</small></span>",
            )
            .join("")
        : "");
    const join =
      stage.members.length > 1
        ? "<small>" +
          new Set(
            members
              .filter((s) => s.status === "succeeded")
              .map((s) => s.member),
          ).size +
          " / " +
          stage.members.length +
          " reports</small>"
        : "";
    return (
      '<div class="lane ' +
      (active ? "active" : "") +
      '"><div class="point">' +
      (index + 1) +
      '</div><div class="stageName"><b>' +
      esc(phaseName(stage)) +
      "</b>" +
      join +
      '</div><div class="branches">' +
      cells +
      "</div></div>" +
      (last?.summary?.reasons?.length
        ? '<div class="return"><b>Combined feedback</b>' +
          bullets(last.summary.reasons) +
          "</div>"
        : "")
    );
  };
  return card(
    "Communication history",
    '<p>Select a participant to read the handoff, report and evidence.</p><div class="flow">' +
      rounds +
      "</div>" +
      (previous
        ? '<div class="return">' +
          btn("file:" + previous.id, "↳ Incoming corrections") +
          "</div>"
        : "") +
      r.stages.map(lane).join("") +
      (outgoing
        ? '<div class="return">' +
          btn(
            "file:" + outgoing.id,
            "↻ One feedback packet sent to Implementation",
          ) +
          "</div>"
        : "") +
      '<div class="flow">' +
      r.artifacts
        .filter(
          (a) =>
            a.cycle === round &&
            [
              "technical-plan",
              "technical-debt",
              "change-set",
              "checks",
              "diagnosis",
              "review-summary",
            ].includes(a.name),
        )
        .map((a) => btn("file:" + a.id, human(a.name)))
        .join("") +
      "</div>",
  );
}

function approvalQuestions(g, spec) {
  if (g.decisions?.length)
    return (
      '<section class="decision-items"><h3>Product recommendations</h3><p>' +
      g.questions.length +
      " open items grouped into " +
      g.decisions.length +
      " decisions. Edit any answer below. Approve to accept all answers as shown and send them to Implementation.</p>" +
      g.decisions
        .map(
          (d, i) =>
            '<div class="recommendation"><h4>' +
            esc(d.topic) +
            "</h4><p>" +
            esc(d.rationale) +
            "</p><details><summary>Original items (" +
            d.sources.length +
            ")</summary>" +
            bullets(d.sources.map((n) => g.questions[n - 1])) +
            "</details>" +
            field("Recommended answer", "answer" + i, d.recommendation, 4) +
            btn("restoreAnswer:" + i, "Restore recommendation") +
            "</div>",
        )
        .join("") +
      "</section>"
    );
  if (!g.questions.length) return "";
  const remaining = new Set(g.questions);
  const groups = [];
  for (const c of spec?.contributions || []) {
    const items = (c.questions || []).filter((q) => remaining.delete(q));
    if (items.length)
      groups.push("<h4>" + esc(c.role) + "</h4>" + bullets(items));
  }
  const statuses = [...remaining].filter((q) => /^[\w-]+ unknown$/.test(q));
  const issues = [...remaining].filter((q) => !statuses.includes(q));
  return (
    '<section class="decision-items"><h3>Resolution required before approval</h3><p>Review the items below. Write one response covering all decisions. You can answer repeated questions together. The agents will receive your response with the approved specification.</p><div class="decision-list" tabindex="0" aria-label="Open questions and review findings">' +
    groups.join("") +
    (issues.length ? "<h4>Other open items</h4>" + bullets(issues) : "") +
    (statuses.length
      ? "<h4>Reviewers with an unresolved verdict</h4>" + bullets(statuses)
      : "") +
    "</div></section>"
  );
}
function evidenceGroups(rows, recorded) {
  const groups = new Map();
  rows.forEach((row, index) => {
    const key = JSON.stringify([
      row.category,
      [...row.requirementRefs].sort(),
      recorded?.[index]?.owner,
      recorded?.[index]?.evidence,
    ]);
    if (!groups.has(key)) groups.set(key, { ...row, actions: [], indices: [] });
    const group = groups.get(key);
    group.actions.push(row.action);
    group.indices.push(index);
  });
  return [...groups.values()];
}
function obligationsView(r, g, waiting) {
  const rows = r.resumableObligations || r.obligations || [];
  if (!rows.length) return "";
  const pending = waiting && g?.subject === "candidate-revision";
  const evidence = g?.evidence;
  const intro = r.resumableObligations
    ? "The plan passed. These items are due before release. Resume to reuse the saved plan and begin implementation, or send the questions to Product."
    : pending
      ? "Record the accountable owner and evidence for this tested revision. Do not enter credentials or sensitive data."
      : "Implementation and testing can proceed. Each item needs an owner and evidence before release approval.";
  return card(
    evidence ? "Recorded release evidence" : "Required before release",
    "<p>" +
      (evidence
        ? "Evidence recorded for revision " + esc(g.digest.slice(0, 12))
        : intro) +
      "</p>" +
      evidenceGroups(rows, evidence)
        .map(
          (x, i) =>
            '<div class="recommendation"><strong>' +
            esc(human(x.category)) +
            "</strong><p>" +
            esc(x.actions.reduce((a, b) => (a.length > b.length ? a : b))) +
            "</p>" +
            (x.actions.length > 1
              ? "<details><summary>All agent instructions (" +
                x.actions.length +
                ")</summary>" +
                bullets(x.actions) +
                "</details>"
              : "") +
            "<small>" +
            esc(x.requirementRefs.join(" · ")) +
            "</small>" +
            (pending
              ? field("Accountable owner", "releaseOwner" + i, "") +
                field("Evidence or record reference", "releaseProof" + i, "", 3)
              : evidence?.[x.indices[0]]
                ? "<p>" +
                  esc(evidence[x.indices[0]].owner) +
                  " · " +
                  esc(evidence[x.indices[0]].evidence) +
                  "</p>"
                : "") +
            "</div>",
        )
        .join("") +
      (r.resumableObligations
        ? row(
            btn("resume", "Resume from saved plan", "primary") +
              btn("clarify", "Send to Product"),
          )
        : ""),
  );
}
function renderRun() {
  const r = run,
    delivery = r.workflow.schemaVersion === "2.0",
    g = r.gates.at(-1),
    stage = r.stages[r.index],
    waiting = r.status === "waiting_approval";
  view.innerHTML =
    card(
      r.task,
      (r.repo.demo
        ? '<p class="notice">' +
          (r.task !== state.demoTask
            ? "This run used a scripted addition example. It did not process your request."
            : "Scripted walkthrough. These are example outputs.") +
          "</p>" +
          (state.repositories.some((x) => !x.demo)
            ? btn("new:" + r.id, "Retry with live agents", "primary")
            : "")
        : "") +
        row(
          badge(r.status) +
            "<small>" +
            esc(r.repo.name) +
            (r.repo.demo ? " · Demo" : "") +
            " · Round " +
            esc(r.cycle + 1) +
            " · " +
            esc(r.workflow.version) +
            "</small>" +
            (r.risk
              ? "<small>" +
                esc(human(r.risk.level)) +
                " risk · " +
                esc(r.risk.basis) +
                "</small>"
              : "") +
            (/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/.test(
              r.pull?.url,
            )
              ? '<a class="pr-link" rel="noopener noreferrer" target="_blank" href="' +
                esc(r.pull.url) +
                '">' +
                (r.pull.draft ? "Draft PR" : "Pull request") +
                " #" +
                esc(r.pull.prNumber) +
                " ↗</a>"
              : "") +
            btn("fork", "Fork") +
            ([
              "queued",
              "running",
              "waiting_approval",
              "needs_attention",
            ].includes(r.status)
              ? btn("cancel", "Cancel")
              : "") +
            (r.status === "needs_attention" &&
            !r.resumableObligations &&
            !/budget/i.test(r.error)
              ? btn(
                  "resume",
                  r.retryChecks ? "Retry tests on this revision" : "Resume",
                )
              : ""),
        ) +
        (delivery
          ? deliveryMap(r)
          : (r.error ? code(r.error, "log") : "") +
            '<div class="flow">' +
            r.stages
              .map((s, i) =>
                btn(
                  "step:" + i,
                  (i < r.index ? "✓ " : i === r.index ? "● " : "") + s.id,
                  i === r.index ? "selected" : "",
                ),
              )
              .join("") +
            "</div>" +
            grid(
              r.steps
                .filter(
                  (x) =>
                    x.stage === (stage || r.stages.at(-1)).id &&
                    x.cycle === r.cycle,
                )
                .map(
                  (x) =>
                    "<div>" +
                    esc(x.role || x.phase) +
                    " " +
                    badge(x.status) +
                    "</div>",
                )
                .join(""),
            ) +
            '<div id="inspect"></div>'),
    ) +
    '<article id="workflowGraph"></article>' +
    runTabs() +
    '<div data-pane="summary">' +
    (r.environmentRetries?.length
      ? '<details class="settingsFold"><summary>Test environment · ' +
        (r.checks?.pass ? "Recovered" : "Retry history") +
        "</summary>" +
        card(
          "Test environment",
          row(
            badge(
              r.checks?.pass && r.checks.sha === r.sha
                ? "Checks passed"
                : r.retryChecks
                  ? "Needs attention"
                  : "Retry recorded",
            ) + esc(r.environmentRetries.length + " clean retries"),
          ) +
            "<p>Tests rerun on the same revision. No implementation round was used.</p>" +
            detail("Retry history", r.environmentRetries),
        ) +
        "</details>"
      : "") +
    (r.obligations?.length && !r.resumableObligations && !(waiting && r.sha)
      ? '<details class="settingsFold"><summary>Release obligations · ' +
        evidenceGroups(r.obligations).length +
        " groups</summary>" +
        obligationsView(r, g, waiting) +
        "</details>"
      : obligationsView(r, g, waiting)) +
    (waiting
      ? card(
          (g.clarification
            ? "Planning clarification · "
            : "Decision required · ") + g.role,
          "<small>Expires " +
            date(g.expires) +
            " · " +
            esc(g.digest.slice(0, 12)) +
            "</small>" +
            (delivery && !r.sha && !g.decisions
              ? row(
                  btn(
                    "requestReview",
                    "Ask Product to group and resolve questions",
                    "primary",
                  ),
                )
              : "") +
            (g.questions.length
              ? row(
                  btn(
                    "reviewItems",
                    g.decisions
                      ? "Review Product recommendations"
                      : "Review open items and enter a resolution",
                  ),
                )
              : "") +
            (delivery
              ? r.sha
                ? "<p>" +
                  r.stages.find((s) => s.task === "verify").members.length +
                  " expert reviews complete. Inspect the tested change before approving.</p>"
                : '<details class="specReview"><summary>Read the full PRD and expert requirements</summary>' +
                  prdView(r) +
                  "</details>"
              : detail("Proposed specification", r.spec)) +
            (r.diff ? btn("file:" + r.diff, "Inspect diff") : "") +
            approvalQuestions(g, r.spec) +
            field(
              g.questions.length && !g.decisions
                ? "Your resolution (required to approve)"
                : "Decision note (optional for approval)",
              "reason",
              "",
              g.questions.length && !g.decisions ? 6 : 2,
            ) +
            '<small>Changes and rejection require a reason.</small><p role="alert" id="decisionError" hidden></p>' +
            row(
              ["approve", "changes", "reject", "abstain"]
                .map((x) =>
                  btn("decide:" + x, x, x === "approve" ? "primary" : ""),
                )
                .join(""),
            ),
        )
      : "") +
    (!waiting
      ? card(
          "Run details",
          row(
            "<span>" +
              esc(
                r.profiles.filter((x) => x.enabled !== false).length +
                  " agents",
              ) +
              " · " +
              esc(r.steps.length + " steps recorded") +
              "</span>" +
              btn("panel:history", "Explore handoffs"),
          ) +
            (r.checks
              ? row(
                  badge(r.checks.pass ? "Tests passed" : "Tests failed") +
                    btn(
                      "file:" +
                        r.artifacts.findLast((a) => a.name === "checks")?.id,
                      "View test results",
                    ),
                )
              : "") +
            (r.diff ? btn("file:" + r.diff, "View change set") : ""),
        )
      : "") +
    '</div><div data-pane="history" id="communication">' +
    (delivery ? communication(r) : "See the workflow steps above.") +
    '</div><div data-pane="events">' +
    card(
      "Live activity",
      row(
        "<small>Redacted · latest first</small>" +
          btn("pause", paused ? "Resume" : "Pause"),
      ) + '<div id="feed"></div>',
    ) +
    '</div><div data-pane="evidence">' +
    card(
      "Revision evidence",
      pre({ base: r.baseSha, candidate: r.sha, cost: "unknown" }) +
        (r.policy.standards || [])
          .map((x) => {
            const a = r.steps
              .findLast(
                (s) =>
                  s.cycle === r.cycle &&
                  s.role === x.role &&
                  s.status === "succeeded" &&
                  s.report?.subjectDigest === r.sha &&
                  s.report.assessments?.some((a) => a.id === x.id),
              )
              ?.report.assessments.find((a) => a.id === x.id);
            return (
              '<div class="item">' +
              row(
                "<b>" +
                  esc(x.id) +
                  " · " +
                  esc(human(x.role)) +
                  "</b>" +
                  badge(a?.outcome || "pending"),
              ) +
              "<small>" +
              esc(x.rule) +
              "</small><p>" +
              esc(a?.rationale) +
              "</p>" +
              (a?.evidenceRefs || [])
                .map((id) =>
                  btn(
                    "file:" + id,
                    r.artifacts.find((a) => a.id === id)?.name || id,
                  ),
                )
                .join(" ") +
              "</div>"
            );
          })
          .join("") +
        detail("Requirements and sources", r.spec) +
        detail("Checks and CI", [r.checks, r.ci]) +
        detail("Decision history", r.gates) +
        detail("Exceptions", r.exceptions || []) +
        (r.status === "needs_attention" && stage?.kind === "policyGate"
          ? btn("exception", "Approve exception")
          : "") +
        detail("Attribution", r.links) +
        r.artifacts
          .map(
            (a) =>
              '<div class="item">' +
              btn(
                "file:" + a.id,
                a.name +
                  " · " +
                  (a.producer.role || a.producer.kind) +
                  " · " +
                  a.cycle,
              ) +
              " <code>" +
              a.digest.slice(0, 9) +
              "</code></div>",
          )
          .join(""),
    ) +
    "</div>";
  showPanel(runPanel);
  if (selection != null) actions.step(selection);
}
let feedFrame;
function scheduleFeed() {
  feedFrame ??= requestAnimationFrame(() => {
    feedFrame = null;
    feed();
  });
}
function feed() {
  if ($("#feed") && runPanel === "events")
    $("#feed").innerHTML = events
      .slice(-300)
      .reverse()
      .map((e) =>
        detail(e.sequence + "  " + e.type + "  " + (e.producer?.role || ""), e),
      )
      .join("");
}
function graphDetail(key) {
  const node = model?.nodes.get(key);
  if (!node) return;
  selectedNode = key;
  const html = graph.nodeDetail(node, esc);
  if (modal.open && $("#nodeDetail")) $("#nodeDetail").innerHTML = html;
  else {
    dialog(
      node.approval ? "Approval details" : "Execution details",
      '<div id="nodeDetail">' + html + "</div>",
    );
    modal.querySelector("button").setAttribute("aria-label", "Close details");
  }
}
function nodeButton(key) {
  return [...view.querySelectorAll("[data-node]")].find(
    (el) => el.dataset.node === key,
  );
}
modal.addEventListener("close", () => {
  if (selectedNode && !modal.open) {
    nodeButton(selectedNode)?.focus();
    selectedNode = null;
    if (modal.querySelector("output")) document.body.append($("output"));
    modal.replaceChildren();
  }
});
function refreshWarning() {
  $("#refreshWarning")?.remove();
  view.insertAdjacentHTML(
    "afterbegin",
    '<p id="refreshWarning" role="alert">Updates delayed. ' +
      btn("refreshRun", "Retry refresh") +
      "</p>",
  );
}
function applyRun(next) {
  $("#refreshWarning")?.remove();
  if (run && run.seq === next.seq && run.removed === next.removed && model) {
    return;
  }
  const old = $(".graphScroll"),
    focused = document.activeElement;
  const sameGate =
    run?.status === "waiting_approval" &&
    next.status === "waiting_approval" &&
    run.gates.at(-1)?.id === next.gates.at(-1)?.id &&
    run.gates.at(-1)?.digest === next.gates.at(-1)?.digest;
  const drafts = sameGate
    ? [...view.querySelectorAll("textarea,input")].map((el) => [
        el.id,
        el.value,
        el.checked,
      ])
    : [];
  if (next.removed) {
    if (modal.querySelector("output")) document.body.append($("output"));
    events = [];
    pending = [];
    modal.setAttribute("aria-label", "");
    modal.close();
    modal.replaceChildren();
    selectedNode = null;
  }
  model?.observer?.disconnect();
  run = next;
  model = null;
  try {
    renderRun();
  } catch {
    view.innerHTML =
      '<article id="workflowGraph"></article>' +
      card(
        "Run details",
        detail("Executions", run.steps) + detail("Decision history", run.gates),
      );
  }
  for (const [id, value, checked] of drafts) {
    const el = document.getElementById(id);
    if (el && view.contains(el)) {
      el.value = value;
      el.checked = checked;
      if (el.id === focused.id) el.focus({ preventScroll: true });
    }
  }
  const host = $("#workflowGraph");
  try {
    model = graph.project(run, statusFor);
    host.innerHTML = graph.graphHTML(run, model, esc);
    const region = $(".graphScroll");
    graph.connectStages(region, model);
    if (old) {
      region.scrollTop = old.scrollTop;
      region.scrollLeft = old.scrollLeft;
    }
    if (old && focused === old) region.focus({ preventScroll: true });
    if (focused?.dataset.node) {
      const target = nodeButton(focused.dataset.node);
      target?.focus({ preventScroll: true });
      target?.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
    if (selectedNode && modal.open) {
      if (model.nodes.has(selectedNode)) {
        if ($("#nodeDetail")) graphDetail(selectedNode);
      } else {
        selectedNode = null;
        modal.close();
        modal.replaceChildren();
      }
    }
  } catch {
    model?.observer?.disconnect();
    model = null;
    if (selectedNode) {
      selectedNode = null;
      modal.close();
      modal.replaceChildren();
    }
    host.innerHTML = "Graph unavailable. " + btn("refreshRun", "Retry graph");
  }
  $("#runStatus").textContent =
    run.status +
    " · " +
    (run.stages[run.index]?.id || "No current stage") +
    " · Update " +
    run.seq;
}
function subscribe(id) {
  $("header").insertAdjacentHTML(
    "beforeend",
    '<small id="runStatus" role="status"></small>',
  );
  live = watchRun(id, {
    read: api,
    stream: token ? null : (path) => new EventSource("/api/v1/" + path),
    append: (event) => {
      if (paused) {
        pending.push(event);
        if (pending.length > 300) pending.shift();
      } else {
        events.push(event);
        if (events.length > 300) events.shift();
        scheduleFeed();
      }
    },
    apply: applyRun,
    delayed: refreshWarning,
    denied: () => {
      route++;
      clearRun();
      view.innerHTML = card("Run unavailable", btn("reloadRun", "Retry"));
    },
  });
  live.refresh();
}
const actions = {
  reloadRun: load,
  refreshRun: async () => {
    const current = live;
    graph ??= await import("./graph.js").catch(() => null);
    if (current === live) current?.refresh();
  },
  phase: inspectPhase,
  panel: showPanel,
  connection: editConnection,
  refreshModels,
  team: configureTeam,
  prd: () => dialog("Product requirements", prdView(run)),
  handoff: handoffDetail,
  round: (id) => {
    historyRound = +id === run.cycle ? null : +id;
    $("#communication").innerHTML = communication(run);
  },
  exception: () =>
    dialog(
      "Revision exception",
      field("Role", "role", "") +
        field("Finding ID", "finding", "") +
        field("Owner", "owner", "") +
        field("Justification", "why", "") +
        field(
          "Expiration UTC",
          "expires",
          new Date(Date.now() + 86400000).toISOString(),
        ) +
        btn("grant", "Approve exception"),
    ),
  grant: async () => {
    await api("runs/" + run.id + "/exceptions", {
      sha: run.sha,
      role: $("#role").value,
      finding: $("#finding").value,
      owner: $("#owner").value,
      reason: $("#why").value,
      expires: $("#expires").value,
    });
    modal.close();
    await load();
  },
  close: () => modal.close(),
  theme: () => document.body.classList.toggle("dark"),
  login: () => {
    token = $("#token").value;
    return load();
  },
  new: async (retryId) => {
    const version = route;
    const prior = retryId && run?.id === retryId ? run : null;
    const globalVersions = (
      await api("workflows?limit=500")
    ).versions.reverse();
    if (version !== route || (prior && prior !== run)) return;
    let vs = globalVersions;
    dialog(
      "Start a delivery run",
      field("Task", "task", prior?.task || "", 3) +
        '<label>Repository<select id="repo">' +
        options(state.repositories.map((r, i) => [i, r.name])) +
        '</select></label><label>Workflow<select id="wf">' +
        options(vs.map((v, i) => [i, v.id + " · " + v.version])) +
        '</select></label><label>Demo scenario<select id="scenario">' +
        options([
          ["journey", "Test failure, then two reviewer objections"],
          ["pass", "First pass success"],
          ["multi", "Two reviewers request changes"],
          ["rework", "Security requests changes"],
          ["checks", "Code defect found by tests"],
          ["environment", "Recover from an unavailable test environment"],
          ["blocked", "Exhaust the correction budget"],
          ["conflict", "Resolve a PRD question"],
        ]) +
        '</select></label><label>Change risk<select id="risk"><option value="auto">Automatic · task and repository</option><option value="elevated">Elevated · require independent risk evidence</option></select></label><p id="runInfo"></p><div id="plan"></div>' +
        btn("launch", "Start run", "primary"),
    );
    const preview = () =>
      ($("#plan").innerHTML =
        "<details><summary>Plan, permissions and budgets</summary>" +
        summary(vs[$("#wf").value]) +
        "</details>");
    preview();
    $("#wf").onchange = preview;
    const preferred = state.repositories.findIndex((x) => x.playground);
    const live = state.repositories.findIndex((x) => !x.demo);
    const selected = state.repositories.findIndex(
      (x) => String(x.id) === activeProject,
    );
    $("#repo").selectedIndex =
      selected >= 0
        ? selected
        : preferred >= 0
          ? preferred
          : live >= 0
            ? live
            : 0;
    const task = $("#task");
    task.required = true;
    task.placeholder =
      "Describe the change you want, for example, add support for multiplication.";
    let draft = task.value;
    const demoVisibility = () => {
      const repo = state.repositories[$("#repo").value];
      if (!task.readOnly) draft = task.value;
      task.readOnly = !!repo.demo;
      task.value = repo.demo ? state.demoTask : draft;
      $("#scenario").parentElement.hidden = !repo.demo;
      $("#runInfo").textContent = repo.demo
        ? "Scripted walkthrough only. Select a live repository to use your own task."
        : repo.playground
          ? "Live agents use your configured models and quota. Each run starts with a fresh copy of the calculator. Changes stay local. GitHub checks and publishing are skipped."
          : "Live agents use your configured models and may publish changes to GitHub.";
    };
    const refreshVersions = async () => {
      demoVisibility();
      const repo = state.repositories[$("#repo").value],
        launch = $('[data-a="launch"]');
      launch.disabled = true;
      const versions = !repo.demo
        ? (
            await api("workflows?limit=500&project=" + repo.id)
          ).versions.reverse()
        : globalVersions;
      if (!launch.isConnected || state.repositories[$("#repo").value] !== repo)
        return;
      vs = versions;
      $("#wf").innerHTML = options(
        vs.map((v, i) => [i, v.id + " · " + v.version]),
      );
      preview();
      launch.disabled = false;
      if (repo.analysis)
        $("#runInfo").textContent =
          vs[0].profiles.filter((p) => p.enabled !== false).length +
          " project agents · " +
          repo.branch +
          " · " +
          (repo.workflow || "Draft PR only") +
          (repo.nativeNode ? " · local Node" : " · requires Docker");
    };
    $("#repo").onchange = refreshVersions;
    await refreshVersions();
    actions.launch = async () => {
      if (!task.reportValidity()) return;
      const v = vs[$("#wf").value],
        repo = state.repositories[$("#repo").value];
      if (
        !repo.demo &&
        !confirm(
          repo.playground
            ? "Use your configured model quota for this local task?"
            : "Authorize live agents and draft publication on GitHub?",
        )
      )
        return;
      const r = await api(prior ? "runs/" + prior.id + "/fork" : "runs", {
        task: $("#task").value,
        repo: repo.id,
        workflow: v.id,
        version: v.version,
        risk: $("#risk").value,
        scenario: repo.demo ? $("#scenario").value : undefined,
      });
      modal.close();
      location.hash = "Runs/" + r.id;
    };
  },
  pause: () => {
    paused = !paused;
    if (!paused) {
      events.push(...pending);
      pending = [];
      feed();
      $("[data-a=pause]").textContent = "Pause";
    } else $("[data-a=pause]").textContent = "Resume";
  },
  step: (i) => {
    selection = i;
    $("#inspect").innerHTML =
      grid(
        run.steps
          .filter((s) => s.stage === run.stages[i].id)
          .map((s) =>
            card((s.role || s.phase) + " · attempt " + s.attempt, pre(s)),
          )
          .join(""),
      ) || "Pending";
  },
  file: async (id) => {
    const current = live,
      origin = selectedNode,
      snapshot = run;
    if (
      !/^[\w-]+$/.test(id) ||
      run.artifacts.filter((a) => a.id === id).length !== 1
    )
      return;
    let v;
    try {
      v = await api(
        "runs/" + run.id + "/artifacts/" + id,
        undefined,
        "GET",
        true,
      );
    } catch (error) {
      if (current === live) current?.failure(error);
      return;
    }
    if (
      current !== live ||
      origin !== selectedNode ||
      (origin && !modal.open) ||
      run.removed ||
      snapshot.artifacts.find((a) => a.id === id)?.digest !==
        run.artifacts.find((a) => a.id === id)?.digest
    )
      return;
    const a = run.artifacts.find((a) => a.id === id);
    if (a?.mediaType === "application/json") {
      try {
        v = JSON.parse(v);
      } catch {
        return dialog("Artifact", "Content unavailable");
      }
    }
    const title = human(a?.name || "artifact");
    if (a?.name === "feedback")
      return dialog(
        "Feedback to Implementation",
        "<p>Round " +
          (v.cycle + 1) +
          " · " +
          esc(v.revision.slice(0, 12)) +
          "</p>" +
          (v.diagnosis
            ? "<h3>Root cause</h3>" +
              esc(v.diagnosis.rootCause) +
              "<h3>Required change</h3>" +
              esc(v.diagnosis.action)
            : "") +
          (v.reviews.length
            ? "<h3>All " +
              v.reviews.length +
              " reviews</h3>" +
              v.reviews
                .map(
                  (x) =>
                    '<div class="item">' +
                    badge(x.report.verdict) +
                    " <b>" +
                    esc(human(x.member)) +
                    "</b><p>" +
                    esc(x.report.feedback) +
                    "</p></div>",
                )
                .join("")
            : "") +
          detail("Full packet and evidence", v),
      );
    if (a?.name === "checks")
      return dialog(
        "Test results",
        v.results
          .map(
            (x) =>
              '<div class="item">' +
              badge(x.code === 0 ? "succeeded" : "failed") +
              code(x.args.join(" "), "bash") +
              btn("file:" + x.stdout, "Output") +
              btn("file:" + x.stderr, "Errors") +
              "</div>",
          )
          .join(""),
      );
    if (a?.name === "review-summary")
      return dialog(
        "Review decision",
        bullets(v.reviewers.map(human)) +
          (v.reasons.length
            ? bullets(v.reasons)
            : "<p>All reviewers accepted this change.</p>"),
      );
    dialog(title, artifactView(a, v));
  },
  requestReview: async () => {
    const gate = run.gates.at(-1);
    if (
      !confirm(
        "Send this PRD back to Product for recommendations? This replaces the pending approval and uses the configured agent. Unsaved notes will be lost.",
      )
    )
      return;
    await api("approvals/" + gate.id + "/review", { digest: gate.digest });
    await load();
  },
  restoreAnswer: (i) => {
    const input = $("#answer" + i);
    input.value = run.gates.at(-1).decisions[i].recommendation;
    input.setCustomValidity("");
    input.focus();
  },
  reviewItems: () => {
    const list = $("#answer0") || $(".decision-list");
    list.scrollIntoView({ block: "center" });
    list.focus({ preventScroll: true });
  },
  clarify: async () => {
    if (
      !confirm(
        "Use the configured Product agent to review these planning questions before continuing?",
      )
    )
      return;
    await api("runs/" + run.id + "/resume", {});
    await load();
  },
  decide: async (outcome) => {
    const g = run.gates.at(-1);
    const note = $("#reason"),
      message = $("#decisionError");
    const reason = note.value.trim();
    const evidence = [];
    if (outcome === "approve" && g.obligations?.length) {
      for (const [i, group] of evidenceGroups(g.obligations).entries()) {
        const owner = $("#releaseOwner" + i),
          proof = $("#releaseProof" + i);
        for (const input of [owner, proof])
          if (!input.value.trim()) {
            input.setCustomValidity("Required before release approval.");
            input.oninput = () => input.setCustomValidity("");
            input.reportValidity();
            return;
          }
        for (const index of group.indices)
          evidence[index] = {
            owner: owner.value.trim(),
            evidence: proof.value.trim(),
          };
      }
    }
    const answers =
      outcome === "approve"
        ? g.decisions?.map((_, i) => $("#answer" + i).value.trim())
        : undefined;
    if (answers?.includes("")) {
      const empty = $("#answer" + answers.indexOf(""));
      empty.setCustomValidity("Enter an answer or restore the recommendation.");
      empty.oninput = () => empty.setCustomValidity("");
      empty.reportValidity();
      return;
    }
    const resolving =
      outcome === "approve" && !g.decisions && g.questions.length > 0;
    if (!reason && (resolving || ["changes", "reject"].includes(outcome))) {
      message.textContent = resolving
        ? "Enter a resolution covering the open items before approving."
        : "Explain your decision before submitting.";
      message.hidden = false;
      note.setAttribute("aria-invalid", "true");
      note.setAttribute("aria-describedby", "decisionError");
      note.oninput = () => {
        if (note.value.trim()) {
          message.hidden = true;
          note.removeAttribute("aria-invalid");
        }
      };
      note.focus();
      return;
    }
    await api("approvals/" + g.id + "/decisions", {
      outcome,
      digest: g.digest,
      answers,
      evidence,
      reason,
    });
    await load();
  },
  test: async (id) =>
    dialog(
      "Connection",
      pre(
        await api("providers", {
          repo: state.repositories.find((r) => String(r.id) === id).id,
        }),
      ),
    ),
};
for (const a of ["cancel", "resume", "fork"])
  actions[a] = async () => {
    if (
      a === "fork" &&
      (run.repo.playground || (run.repo.demo && run.task !== state.demoTask))
    )
      return actions.new(run.id);
    const reuse =
      a === "resume" && run.resumableObligations
        ? run.steps.at(-1).stepExecutionId
        : undefined;
    if (
      !confirm(
        a === "resume" && run.retryChecks
          ? "Retry all local checks on the same revision and continue the workflow?"
          : reuse
            ? "Reuse the passing plan and start implementation using configured model quota? Release evidence remains required."
            : a + " this run?",
      )
    )
      return;
    const r = await api("runs/" + run.id + "/" + a, { reuse });
    if (a === "fork") location.hash = "Runs/" + r.id;
    else await load();
  };
document.onclick = async (e) => {
  const node = e.target.closest("[data-node]");
  if (node) return graphDetail(node.dataset.node);
  const action = e.target.closest("[data-a]")?.dataset.a;
  if (action) {
    const [a, id] = action.split(":");
    await actions[a](id);
  }
};
window.onhashchange = load;
load();
