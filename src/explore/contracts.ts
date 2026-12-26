import { canonicalJson, sha256Bytes } from "../provenance/hash.js";

/** One permitted browser operation, including the exact accessible name and any input value. */
export type Action =
  | { op: "click"; name: string }
  | { op: "fill"; name: string; value: string }
  | { op: "select"; name: string; value: string };

/**
 * A measurement and its expected result. The browser records the actual value.
 * The evaluator compares it only after the required earlier facts are supported.
 */
export type Read = { id: string; requires: string[] } & (
  | { kind: "value" | "selectedLabel" | "text"; name: string; expected: string }
  | { kind: "pressed"; name: string; expected: boolean }
  | { kind: "rowCount"; expected: number }
  | { kind: "rowContains" | "rowAbsent"; expected: string[] }
);

/** One checkpoint. The first captures the starting state. Each later one performs an action before reading. */
export interface Stage {
  id: string;
  requires: string[];
  action?: Action;
  reads: Read[];
}

/** Ordered checkpoints and the mandatory facts needed to support each claim. */
export interface Plan {
  source: string;
  stages: Stage[];
  claims: { id: string; mandatory: string[] }[];
}

/** A measured value. Null marks an unavailable reading, distinct from false, zero or an empty table. */
export type Actual = string | boolean | number | string[][] | null;
export type Disposition = "supported" | "contradicted" | "unverified" | "error";
export type Proposal = { stage: string; op: Action["op"] } | { op: "finish" };

/** Check the exact set of own enumerable string keys on a JSON object. Callers validate each field's value separately. */
export function exactKeys(value: unknown, keys: string[]): boolean {
  return !!value && typeof value === "object" && !Array.isArray(value)
    && Object.keys(value).length === keys.length && keys.every(k => Object.hasOwn(value, k));
}

function check(ok: unknown): asserts ok {
  if (!ok) throw new Error("Invalid exploration plan");
}

function label(value: unknown): value is string {
  return typeof value === "string" && !!value.trim() && value.length <= 512;
}

function freeze<T>(value: T): T {
  if (value && typeof value === "object") {
    for (const item of Object.values(value)) freeze(item);
    Object.freeze(value);
  }
  return value;
}

/**
 * Validate a linear journey and freeze a private copy for execution and replay.
 *
 * Each dependency must refer to a fact defined earlier. For example, a reset
 * action can require evidence that filtering worked. A later observation cannot
 * retroactively supply that prerequisite.
 *
 * @param input Ordered stages and claims. The caller supplies the source identifier.
 * @returns The immutable plan and a digest of its canonical JSON. For provider
 *   drafts, commitPlan also checks permissions and binds citations to the digest.
 * @throws For malformed checks, duplicate IDs, forward references, unsupported
 *   actions, empty claims or plans exceeding the size limits.
 */
export function compile(input: Plan) {
  const plan = structuredClone(input);
  check(exactKeys(plan, ["source", "stages", "claims"]) && label(plan.source));
  check(Array.isArray(plan.stages) && plan.stages.length >= 1 && plan.stages.length <= 13);
  check(Array.isArray(plan.claims) && plan.claims.length > 0 && plan.claims.length <= 64);
  const ids = new Set<string>();
  const facts = new Set<string>();
  function register(id: string) {
    check(label(id) && /^[a-zA-Z][a-zA-Z0-9_.-]{0,63}$/.test(id) && !ids.has(id));
    ids.add(id);
  }
  function dependencies(list: string[]) {
    check(Array.isArray(list) && new Set(list).size === list.length && list.every(id => facts.has(id)));
  }
  for (const [i, stage] of plan.stages.entries()) {
    check(exactKeys(stage, ["id", "requires", "reads", ...(i ? ["action"] : [])]));
    register(stage.id);
    dependencies(stage.requires);
    if (i) {
      const a = stage.action;
      check(a && label(a.name) && stage.requires.length > 0);
      if (a.op === "click") check(exactKeys(a, ["op", "name"]));
      else check((a.op === "fill" || a.op === "select") && exactKeys(a, ["op", "name", "value"]) && label(a.value));
    }
    check(Array.isArray(stage.reads) && stage.reads.length > 0 && stage.reads.length <= 32);
    for (const read of stage.reads) {
      const keys = ["id", "kind", "expected", "requires"];
      const table = ["rowCount", "rowContains", "rowAbsent"].includes(read.kind);
      check(exactKeys(read, table ? keys : [...keys, "name"]));
      register(read.id);
      dependencies(read.requires);
      if ("name" in read) check(label(read.name));
      switch (read.kind) {
        case "rowCount": check(Number.isSafeInteger(read.expected) && read.expected >= 0); break;
        case "rowContains": case "rowAbsent":
          check(Array.isArray(read.expected) && read.expected.length > 0 && read.expected.every(label)); break;
        case "pressed": check(typeof read.expected === "boolean"); break;
        case "text": case "value": case "selectedLabel":
          check(typeof read.expected === "string" && read.expected.length <= 512); break;
        default: check(false);
      }
      facts.add(read.id);
    }
  }
  for (const claim of plan.claims) {
    check(exactKeys(claim, ["id", "mandatory"]));
    register(claim.id);
    dependencies(claim.mandatory);
    check(claim.mandatory.length > 0);
  }
  return freeze({ plan, digest: sha256Bytes(canonicalJson(plan)) });
}
export type Contract = ReturnType<typeof compile>;

/**
 * Check the fixture owner's single-use action permissions. Use the same
 * operation, target and value rules for scripted runs, agents and replay.
 * @returns A private map keyed by canonical action JSON.
 * @throws For unknown operations, invalid fields, duplicates or excessive permissions.
 */
export function actionPermissions(actions: readonly Action[]) {
  if (!Array.isArray(actions) || actions.length > 12) throw new Error("Invalid action limits");
  const remaining = new Map<string, Action>();
  for (const action of structuredClone(actions)) {
    const keys = action.op === "click" ? ["op", "name"] : ["op", "name", "value"];
    if (!exactKeys(action, keys) || !["click", "fill", "select"].includes(action.op)
        || typeof action.name !== "string" || !action.name.trim()
        || (action.op !== "click" && typeof action.value !== "string")) throw new Error("Invalid action policy");
    remaining.set(canonicalJson(action), action);
  }
  if (remaining.size !== actions.length) throw new Error("Invalid action limits");
  return remaining;
}
