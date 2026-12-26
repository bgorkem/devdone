import { canonicalJson, sha256Bytes } from "../provenance/hash.js";
import { compile, exactKeys, type Action, type Plan } from "./contracts.js";
import { resolveQuote, type Source } from "./source.js";

/** The planner proposes checks. The runner supplies the source digest and action permissions. */
interface Draft extends Omit<Plan, "source"> {
  /** Each claim cites at least one passage. The planner labels any inference it makes. */
  citations: { claim: string; line: number; quote: string; basis: "explicit" | "inferred" }[];
  /** A reason for leaving an entire nonblank line uncited. */
  exclusions: { line: number; kind: "context" | "unresolved" | "out-of-scope"; reason: string }[];
}

/**
 * Validate and freeze what the browser must do and what counts as success.
 *
 * “Commit” means fixing those decisions in memory before the navigator sees
 * the app. For example, if a claim requires one visible row after a search,
 * the navigator cannot replace that check with “the search box is visible”.
 * The runner later measures the row count and the evaluator scores the claim.
 *
 * @param source The original requirements, indexed by line and UTF-8 byte offset.
 * @param value The untrusted planner response, expected to have the shape of a Draft.
 * @param allowed Actions authorized by the fixture owner. Each exact operation,
 *   target name and input value combination may appear at most once.
 * @returns A frozen commitment with three parts:
 *   - `contract` holds the ordered checks and the digest used to identify their journal events.
 *   - `spans` links each claim to the exact source bytes it cites.
 *   - `uncovered` lists uncited text, including exclusions and unexplained omissions.
 * @throws If the plan is invalid, an action lacks permission or repeats, a claim
 *   lacks a valid citation, or an exclusion conflicts with a citation.
 *
 * A valid citation proves the quoted text exists. Whether the proposed checks
 * capture its meaning still needs review. Uncovered text remains visible even
 * when every planned check passes.
 */
export function commitPlan(source: Source, value: unknown, allowed: readonly Action[]) {
  if (!exactKeys(value, ["stages", "claims", "citations", "exclusions"])) throw new Error("Invalid plan envelope");
  // Work on a private copy. compile validates stage order, dependencies, typed
  // observations and the mandatory observations for each claim.
  const draft = structuredClone(value) as Draft;
  const { stages, claims, citations, exclusions } = draft;
  const contract = compile({ source: source.sha256, stages, claims });

  // Deleting a permission consumes it. A second identical action fails here
  // even if the planner gave it a different stage ID.
  const available = new Set(allowed.map(canonicalJson));
  for (const stage of stages) {
    if (stage.action && !available.delete(canonicalJson(stage.action))) throw new Error("Unauthorized plan action");
  }

  // Resolve quotes locally. Two claims may share a passage, but a single
  // claim cannot cite the same byte range twice.
  if (!Array.isArray(citations) || !Array.isArray(exclusions)) throw new Error("Missing coverage");
  const covered = new Set<string>();
  const spans = citations.map(c => {
    if (!exactKeys(c, ["claim", "line", "quote", "basis"]) || !claims.some(x => x.id === c.claim)
        || !["explicit", "inferred"].includes(c.basis)) throw new Error("Invalid claim citation");
    const span = resolveQuote(source, c.line, c.quote);
    const key = c.claim + "/" + span.startByte + "/" + span.endByte;
    if (covered.has(key)) throw new Error("Duplicate citation");
    covered.add(key);
    return Object.freeze({ claim: c.claim, basis: c.basis, ...span });
  });
  if (claims.some(c => !spans.some(s => s.claim === c.id))) throw new Error("Uncited claim");

  // Exclusions apply to whole lines. A partially cited line must still
  // expose any remaining clauses as omissions.
  const excluded = new Map<number, Draft["exclusions"][number]>();
  for (const item of exclusions) {
    if (!exactKeys(item, ["line", "kind", "reason"]) || !Number.isSafeInteger(item.line)
        || !source.lines[item.line - 1]?.text.trim() || excluded.has(item.line) || spans.some(s => s.line === item.line)
        || !["context", "unresolved", "out-of-scope"].includes(item.kind)
        || typeof item.reason !== "string" || !item.reason.trim()) throw new Error("Invalid exclusion");
    excluded.set(item.line, item);
  }

  // Walk cited ranges from left to right. The cursor tracks the furthest
  // covered byte so overlapping quotes cannot create a false gap.
  const bytes = Buffer.from(source.text);
  const coverage = source.lines.filter(l => l.text.trim()).flatMap(row => {
    const parts = spans.filter(s => s.line === row.line).sort((a, b) => a.startByte - b.startByte);
    const gaps = [];
    let cursor = row.startByte;
    for (const part of parts) {
      if (part.startByte > cursor) gaps.push([cursor, part.startByte] as const);
      cursor = Math.max(cursor, part.endByte);
    }
    if (cursor < row.endByte) gaps.push([cursor, row.endByte] as const);
    return gaps.filter(([a, b]) => bytes.subarray(a, b).toString().trim()).map(([startByte, endByte]) => Object.freeze({
      startByte, endByte, line: row.line, kind: excluded.get(row.line)?.kind ?? "omitted",
      reason: excluded.get(row.line)?.reason ?? "No citation",
    }));
  });

  // Bind the journal to the source, checks and coverage decisions together.
  // Even a change to an exclusion reason invalidates replay under the new plan.
  const digest = sha256Bytes(canonicalJson({ contract: contract.digest, spans, coverage }));
  return Object.freeze({ contract: Object.freeze({ ...contract, digest }), spans: Object.freeze(spans),
    uncovered: Object.freeze(coverage) });
}
