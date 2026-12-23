import { check } from "./workflow.ts";
import { standards } from "./disciplines.ts";
const identifier = (x) =>
  typeof x === "string" && /^[a-zA-Z][\w.-]{0,79}$/.test(x);
const strings = (a) =>
  Array.isArray(a) && a.every((x) => typeof x === "string" && x.trim());
const positive = (n) => Number.isSafeInteger(n) && n > 0;
export function policyInput(b) {
  const { threshold, owner, ttlHours, separate, controls, additional = [] } = b;
  check(
    ["info", "low", "medium", "high"].includes(threshold) &&
      typeof owner === "string" &&
      owner.trim() &&
      positive(ttlHours) &&
      ttlHours <= 720 &&
      typeof separate === "boolean" &&
      strings(controls) &&
      ["tests", "review"].every((c) => controls.includes(c)) &&
      Array.isArray(additional),
    "Policy requires an owner, tests, reviews and a threshold no higher than high",
  );
  const ids = new Set(standards.map((x) => x.id));
  for (const s of additional) {
    check(
      identifier(s.id) &&
        !ids.has(s.id) &&
        standards.some((x) => x.role === s.role) &&
        typeof s.rule === "string" &&
        s.rule.trim(),
      "Provide a unique standard ID, reviewer and evidence requirement",
    );
    ids.add(s.id);
  }
  return {
    threshold,
    owner,
    ttlHours,
    separate,
    controls,
    additional: additional.map(({ id, role, rule }) => ({ id, role, rule })),
  };
}
export function integrationInput(b) {
  check(
    Array.isArray(b.repositories) &&
      Array.isArray(b.tasks) &&
      Array.isArray(b.rates) &&
      typeof b.exportEnabled === "boolean",
    "Invalid integration settings",
  );
  const ids = new Set();
  const repositories = b.repositories.map(
    ({
      id,
      installation,
      name,
      branch,
      workflow,
      required,
      operations,
      dispatch,
    }) => {
      check(
        positive(id) &&
          !ids.has(id) &&
          positive(installation) &&
          /^[\w.-]+\/[\w.-]+$/.test(name) &&
          /^[\w][\w./-]*$/.test(branch) &&
          !branch.includes("..") &&
          /^[\w.-]+\.ya?ml$/.test(workflow) &&
          strings(required) &&
          required.length &&
          strings(operations) &&
          operations.every((x) =>
            ["publish-draft-and-observe", "mark-ready-and-confirm"].includes(x),
          ),
        "Check repository and installation IDs, owner/name, branch, workflow filename and required jobs",
      );
      ids.add(id);
      return {
        id,
        installation,
        name,
        branch,
        workflow,
        required,
        operations,
        ...(dispatch
          ? { dispatch: { files: [workflow], refs: ["aisdlc/*"] } }
          : {}),
      };
    },
  );
  const taskSets = Object.create(null);
  for (const { set, image, cwd = "", args, timeout } of b.tasks) {
    check(
      identifier(set) &&
        typeof image === "string" &&
        /^[a-z0-9][a-z0-9._/@:-]*$/.test(image) &&
        typeof cwd === "string" &&
        /^[\w./-]*$/.test(cwd) &&
        !cwd.includes("..") &&
        strings(args) &&
        args.length &&
        positive(timeout) &&
        timeout <= 3600,
      "Check task name, image, working directory, command arguments and timeout",
    );
    (taskSets[set] ??= []).push({ image, cwd, args, timeout });
  }
  const models = Object.create(null);
  for (const { model, input, output } of b.rates) {
    check(
      identifier(model) &&
        !models[model] &&
        [input, output].every((x) => Number.isFinite(x) && x >= 0),
      "Use unique models and nonnegative rates",
    );
    models[model] = { input, output };
  }
  return { repositories, taskSets, models, exportEnabled: b.exportEnabled };
}
