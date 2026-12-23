import hljs from "/vendor/highlight.js";
import MarkdownIt from "/vendor/markdown.js";

const escape = (hljsString) =>
  String(hljsString ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const label = (s) =>
  s
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/[-_]/g, " ")
    .replace(/^./, (c) => c.toUpperCase());
const aliases = {
  js: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  jsx: "javascript",
  tsx: "typescript",
  ts: "typescript",
  py: "python",
  rb: "ruby",
  rs: "rust",
  cs: "csharp",
  sh: "bash",
  yml: "yaml",
  htm: "html",
  md: "markdown",
};
const names = {
  javascript: "JavaScript",
  typescript: "TypeScript",
  json: "JSON",
  yaml: "YAML",
  html: "HTML",
  css: "CSS",
  sql: "SQL",
  bash: "Shell",
  plaintext: "Text",
};
function language(value) {
  const key = (value || "").toLowerCase();
  return Object.hasOwn(aliases, key)
    ? aliases[key]
    : hljs.getLanguage(key)
      ? key
      : "plaintext";
}
const parsers = {
  javascript: ["babel", "babel", "estree"],
  typescript: ["typescript", "typescript", "estree"],
  html: ["html", "html"],
  css: ["css", "postcss"],
  scss: ["scss", "postcss"],
  yaml: ["yaml", "yaml"],
};
async function format(source, lang) {
  const [parser, ...modules] = parsers[lang];
  const [{ format }, ...plugins] = await Promise.all([
    import("/vendor/prettier.js"),
    ...modules.map((m) => import("/vendor/" + m + ".js")),
  ]);
  return (
    await format(source, { parser, plugins, printWidth: 86, tabWidth: 2 })
  ).trimEnd();
}
export function code(source, syntax = "plaintext") {
  const text = String(source ?? "");
  if (!text.trim()) return '<p class="emptyOutput">No output recorded.</p>';
  const lang = syntax === "log" ? "log" : language(syntax);
  return (
    '<div class="source" data-lang="' +
    escape(lang) +
    '"><div class="codebar"><b>' +
    escape(names[lang] || label(lang)) +
    '</b><button type="button" data-wrap aria-pressed="false">Wrap</button><button type="button" data-copy>Copy</button></div><pre tabindex="0"><code>' +
    escape(text) +
    "</code></pre></div>"
  );
}
function highlight(source, lang) {
  if (source.length > 150000) return escape(source);
  if (lang === "diff" || lang === "log") {
    let lexer = "plaintext";
    return source
      .split("\n")
      .map((line) => {
        let category = "";
        if (lang === "diff") {
          if (line.startsWith("+++ ")) lexer = language(line.split(".").at(-1));
          if (/^(diff |index |--- |\+\+\+ |new file |deleted file )/.test(line))
            category = "meta";
          else if (line.startsWith("@@")) category = "hunk";
          else if (line.startsWith("+")) category = "added";
          else if (line.startsWith("-")) category = "deleted";
        } else {
          if (
            /\b(fail(?:ed|ure)?|error|exception|assertionerror|fatal)\b/i.test(
              line,
            )
          )
            category = "deleted";
          else if (/\b(pass(?:ed)?|ok|success|succeeded)\b/i.test(line))
            category = "added";
          else if (/\bwarn(?:ing)?\b/i.test(line)) category = "hunk";
        }
        const content =
          lang === "diff" &&
          ["added", "deleted", ""].includes(category) &&
          lexer !== "plaintext"
            ? escape(line.slice(0, 1)) +
              hljs.highlight(line.slice(1), { language: lexer }).value
            : escape(line);
        return '<span class="line ' + category + '">' + content + "</span>";
      })
      .join("\n");
  }
  return hljs.highlight(source, { language: lang, ignoreIllegals: true }).value;
}
// Highlight only visible blocks. A live run can contain hundreds of collapsed events.
async function paint(block) {
  if (block.dataset.ready || !block.getClientRects().length) return;
  block.dataset.ready = "true";
  const node = block.querySelector("code"),
    lang = block.dataset.lang,
    source = node.textContent;
  let shown = source;
  if (Object.hasOwn(parsers, lang) && source.length < 80000) {
    try {
      shown = await format(source, lang);
    } catch {
      /* Preserve incomplete snippets verbatim. */
    }
  }
  if (!block.isConnected) return;
  if (source !== shown) {
    const toggle = document.createElement("button");
    toggle.textContent = "Original";
    toggle.onclick = () => {
      const raw = toggle.textContent === "Original";
      node.innerHTML = highlight(raw ? source : shown, lang);
      toggle.textContent = raw ? "Formatted" : "Original";
    };
    block.querySelector("[data-wrap]").before(toggle);
  }
  node.innerHTML = highlight(shown, lang);
}
function scan(root) {
  if (root.matches?.(".source")) paint(root);
  root.querySelectorAll?.(".source:not([data-ready])").forEach(paint);
}
new MutationObserver((records) => {
  for (const record of records)
    for (const n of record.addedNodes) if (n.nodeType === 1) scan(n);
}).observe(document.body, { childList: true, subtree: true });
document.addEventListener(
  "toggle",
  (e) => {
    if (e.target.open) scan(e.target);
  },
  true,
);
document.addEventListener("click", async (e) => {
  const button = e.target.closest("[data-copy],[data-wrap]");
  if (!button) return;
  const block = button.closest(".source");
  if (button.hasAttribute("data-wrap"))
    button.setAttribute("aria-pressed", String(block.classList.toggle("wrap")));
  else {
    try {
      await navigator.clipboard.writeText(
        block.querySelector("code").textContent,
      );
      button.textContent = "Copied";
    } catch {
      button.textContent = "Copy unavailable";
    }
    setTimeout(() => (button.textContent = "Copy"), 1500);
  }
});
const md = new MarkdownIt({
  html: false,
  linkify: false,
  breaks: true,
}).disable(["image", "link", "autolink"]);
md.renderer.rules.fence = (tokens, i) =>
  code(tokens[i].content, tokens[i].info.trim().split(/\s/)[0]);
md.renderer.rules.code_block = (tokens, i) => code(tokens[i].content);
export function prose(value) {
  return '<div class="prose">' + md.render(String(value ?? "")) + "</div>";
}
export function detail(title, value) {
  const json = JSON.stringify(value, null, 2);
  return (
    '<details class="outputDetail"><summary>' +
    escape(title) +
    "</summary>" +
    code(json, "json") +
    "</details>"
  );
}
const hashes =
  /^(sha|digest|base|candidate|revision|.*Sha|.*Digest|.*Id|id|timestamp|created|ended|started)$/;
function render(value, key, depth, parent) {
  if (value == null || value === "") return "<small>Not recorded</small>";
  if (Array.isArray(value)) {
    if (!value.length) return "<small>None</small>";
    if (value.every((x) => typeof x !== "object"))
      return (
        "<ul>" +
        value.map((x) => "<li>" + escape(x) + "</li>").join("") +
        "</ul>"
      );
    if (depth >= 3 || value.length > 30)
      return detail(value.length + " records", value);
    return value
      .map(
        (x, i) =>
          '<div class="record">' + render(x, key, depth + 1, value) + "</div>",
      )
      .join("");
  }
  if (typeof value === "object") {
    if (depth >= 4) return detail("Show fields", value);
    return (
      '<dl class="fields">' +
      Object.entries(value)
        .map(([k, v]) => {
          const nested =
            (typeof v === "object" && v !== null) ||
            String(v).length > 120 ||
            String(v).includes("\n");
          return (
            '<div class="' +
            (nested ? "wide" : "") +
            '"><dt>' +
            escape(label(k)) +
            "</dt><dd>" +
            render(v, k, depth + 1, value) +
            "</dd></div>"
          );
        })
        .join("") +
      "</dl>"
    );
  }
  if (key === "content" && parent.extension)
    return code(value, parent.extension);
  if (key === "diff") return code(value, "diff");
  if (key === "log") return code(value, "log");
  if (hashes.test(key))
    return '<code class="identifier">' + escape(value) + "</code>";
  if (["status", "verdict", "outcome", "severity"].includes(key))
    return (
      '<span class="result">' + escape(value).replaceAll("_", " ") + "</span>"
    );
  if (
    (typeof value === "string" && value.includes("\n")) ||
    [
      "feedback",
      "technicalPlan",
      "technicalDebt",
      "changeSet",
      "rationale",
      "statement",
      "summary",
      "recommendedAction",
    ].includes(key)
  )
    return prose(value);
  return escape(value);
}
export function output(value) {
  if (typeof value === "string") return prose(value);
  return '<div class="structured">' + render(value, "", 0, {}) + "</div>";
}
export function artifactView(a, value) {
  if (a?.name === "diff") return code(value, "diff");
  if (["stdout", "stderr"].includes(a?.name)) {
    const text = String(value);
    try {
      const parsed = JSON.parse(text);
      if (parsed && typeof parsed === "object")
        return code(JSON.stringify(parsed, null, 2), "json");
    } catch {}
    return code(text.replace(/\x1b\[[0-9;]*m/g, ""), "log");
  }
  return (
    output(value) +
    (value && typeof value === "object" ? detail("View JSON", value) : "")
  );
}
