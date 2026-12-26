import { canonicalJson, isSha256Hex } from "../provenance/hash.js";
import { exactKeys, type Actual, type Contract, type Disposition, type Read } from "./contracts.js";
import { quietMs, windowMs, type Event } from "./journal.js";

/** One fact's result, the observed value when available and the event numbers that justify it. */
export interface Finding {
  id: string;
  disposition: Disposition;
  evidence: number[];
  actual?: Actual;
  reason?: string;
}

function valid(condition: unknown): asserts condition {
  if (!condition) throw new Error("Invalid exploration evidence");
}

/**
 * Compare a qualified value with its expectation. Row checks match the requested
 * cells in order from the start of a single row. Values from two different rows
 * cannot jointly establish a match.
 */
function matches(read: Read, actual: Actual) {
  if (read.kind === "rowContains" || read.kind === "rowAbsent") {
    valid(Array.isArray(actual));
    const found = actual.some(row => read.expected.every((cell, i) => row[i] === cell));
    return read.kind === "rowContains" ? found : !found;
  }
  return actual === read.expected;
}

/** Check the recorded value's shape. Null is valid evidence of an unavailable read and cannot satisfy a predicate. */
function qualified(read: Read, value: Actual) {
  if (value === null) return true; // Missing or ambiguous, never a negative measurement.
  if (read.kind === "rowContains" || read.kind === "rowAbsent") {
    return Array.isArray(value) && value.every(row => Array.isArray(row) && row.length > 0
      && row.every(cell => typeof cell === "string"));
  }
  if (read.kind === "rowCount") return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
  return typeof value === typeof read.expected;
}

/**
 * Replay one committed attempt without calling the browser or the provider.
 *
 * A wrong count after a verified search contradicts the count requirement.
 * If the input never retained the query, the same count leaves that conditional
 * requirement unverified. The runner can also replay a prefix before deciding
 * whether the next action has all its prerequisites.
 *
 * @param contract Frozen plan and digest used to record this attempt.
 * @param events Ordered journal from the start of the attempt, possibly incomplete.
 * @returns Individual facts, claims with supporting event references, and the
 *   stop event if present. A contradiction takes precedence over an error,
 *   then an unverified fact. Support requires every mandatory fact to pass.
 * @throws If the journal mixes attempts, changes the plan identity, violates
 *   action order or claims a settled result without consistent samples.
 */
export function evaluate({ plan, digest }: Contract, events: readonly Event[]) {
  const first = events[0];
  valid(first && typeof first.attempt === "string" && first.attempt.length > 0);
  const facts = new Map<string, Finding>();
  let index = 0;
  let intent = 0;
  let receipt = 0;
  let lastMs = 0;
  let windowStart = 0;
  let generation = 0;
  let samples: Event[] = [];
  let stop: Extract<Event["payload"], { type: "stop" }> | undefined;

  for (const [i, event] of events.entries()) {
    valid(!stop && exactKeys(event, ["attempt", "contract", "seq", "ms", "payload"]));
    valid(event.seq === i + 1 && event.contract === digest && event.attempt === first.attempt);
    valid(Number.isSafeInteger(event.ms) && event.ms >= lastMs);
    lastMs = event.ms;
    const p = event.payload;
    valid(p && typeof p === "object");
    if (i === 0) {
      valid(p.type === "start" && exactKeys(p, ["type", "build"]) && typeof p.build === "string" && isSha256Hex(p.build));
      windowStart = event.ms;
      continue;
    }
    if (p.type === "stop") {
      valid(exactKeys(p, ["type", "reason", "detail"]) && typeof p.detail === "string");
      valid(["finish", "complete", "error", "blocked", "unstable"].includes(p.reason));
      valid((p.reason === "complete") === (index === plan.stages.length));
      stop = p;
      continue;
    }
    const stage = plan.stages[index];
    valid(stage && p.type !== "start" && p.stage === stage.id);
    valid(stage.requires.every(id => facts.get(id)?.disposition === "supported"));
    if (stage.action && !intent) {
      valid(p.type === "intent" && exactKeys(p, ["type", "stage", "action"])
        && canonicalJson(p.action) === canonicalJson(stage.action));
      intent = event.seq;
    } else if (intent && !receipt) {
      valid(p.type === "receipt" && exactKeys(p, ["type", "stage", "intent"]) && p.intent === intent);
      receipt = event.seq;
      windowStart = event.ms;
    } else if (p.type === "sample") {
      valid(exactKeys(p, ["type", "stage", "generation", "values"]));
      valid(Number.isSafeInteger(p.generation) && p.generation >= generation);
      generation = p.generation;
      valid(Array.isArray(p.values) && stage.reads.length === p.values.length
        && stage.reads.every((r, j) => qualified(r, p.values[j]!)));
      const table = stage.reads.flatMap((read, j) => "name" in read ? [] : [p.values[j]]);
      const rows = table.find(Array.isArray);
      if (rows) {
        valid(table.every(v => Array.isArray(v) ? canonicalJson(v) === canonicalJson(rows) : v === rows.length));
      } else if (table.includes(null)) valid(table.every(v => v === null));
      samples.push(event);
    } else {
      valid(p.type === "settled" && exactKeys(p, ["type", "stage", "samples"]));
      const a = samples.at(-2), b = samples.at(-1);
      valid(a && b && b.payload.type === "sample" && b.ms - a.ms >= quietMs && b.ms - windowStart >= windowMs);
      valid(canonicalJson(p.samples) === canonicalJson([a.seq, b.seq])
        && canonicalJson(a.payload) === canonicalJson(b.payload));
      const values = b.payload.values;
      for (const [j, read] of stage.reads.entries()) {
        const actual = values[j]!;
        const prerequisites = [...stage.requires, ...read.requires].map(id => facts.get(id)!);
        const missing = prerequisites.find(f => f.disposition !== "supported");
        const evidence = [...new Set([...prerequisites.flatMap(f => f.evidence),
          ...(intent ? [intent, receipt] : []), a.seq, b.seq, event.seq])];
        const reason = missing ? "requires " + missing.id : actual === null ? "no unique ready subject" : undefined;
        facts.set(read.id, { id: read.id, actual, evidence, reason,
          disposition: reason ? "unverified" : matches(read, actual) ? "supported" : "contradicted" });
      }
      index++;
      samples = [];
      intent = receipt = 0;
    }
  }

  for (const stage of plan.stages) {
    for (const read of stage.reads) {
      if (!facts.has(read.id)) facts.set(read.id, {
        id: read.id, disposition: stop?.reason === "error" ? "error" : "unverified",
        reason: stop?.detail || "incomplete attempt", evidence: [],
      });
    }
  }
  const claims = plan.claims.map(({ id, mandatory }) => {
    const parts = mandatory.map(key => facts.get(key)!);
    const order: Disposition[] = ["contradicted", "error", "unverified", "supported"];
    const disposition = order.find(d => parts.some(f => f.disposition === d))!;
    return { id, disposition, mandatory, evidence: [...new Set(parts.flatMap(f => f.evidence))] };
  });
  return { facts: [...facts.values()], claims, stop };
}
