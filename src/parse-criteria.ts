import type { Criterion } from "./types.js";

/**
 * Parse Given/When/Then acceptance criteria from issue (or markdown file) text.
 *
 * Accepts the common shapes:
 *   - Given ..., when ..., then ...
 *   - Given ..., then ...
 *   Given ...
 *   When ...
 *   Then ...
 *   **Given** ... **Then** ...
 *
 * A new criterion starts at each "Given". "And"/"But" lines continue the
 * previous clause. Lines that are not part of a criterion (headings, prose)
 * are ignored.
 */
export function parseCriteria(text: string): Criterion[] {
  const criteria: Criterion[] = [];
  let current: Criterion | null = null;
  let lastClause: "given" | "when" | "then" | null = null;

  const lines = text.replace(/\r\n?/g, "\n").split("\n");

  for (const line of lines) {
    const cleaned = cleanLine(line);
    if (!cleaned) continue;

    const segments = splitClauses(cleaned);
    if (segments.length === 0) {
      // Continuation such as "And the total reads £35.00".
      const cont = /^(and|but)\b[:,]?\s*(.*)$/i.exec(cleaned);
      if (cont && current && lastClause && cont[2]) {
        current[lastClause].push(cont[2].trim());
      }
      continue;
    }

    for (const seg of segments) {
      if (seg.clause === "given" || current === null) {
        if (seg.clause === "given") {
          current = {
            index: criteria.length + 1,
            raw: cleaned,
            given: [],
            when: [],
            then: [],
          };
          criteria.push(current);
        } else {
          // A When/Then before any Given: start an implicit criterion.
          current = {
            index: criteria.length + 1,
            raw: cleaned,
            given: [],
            when: [],
            then: [],
          };
          criteria.push(current);
        }
      }
      if (seg.text) current[seg.clause].push(seg.text);
      lastClause = seg.clause;
    }
  }

  return criteria;
}

/** Strip list markers, checkboxes, blockquotes and bold markers. */
function cleanLine(line: string): string {
  return line
    .replace(/^\s*(?:>\s*)?/, "")
    .replace(/^(?:[-*+]|\d+[.)])\s+/, "")
    .replace(/^\[[ xX]\]\s*/, "")
    .replace(/\*\*|__/g, "")
    .replace(/`/g, "")
    .trim();
}

type Clause = "given" | "when" | "then";

/**
 * Split one line into clauses. Only keywords at the start of the line or
 * after a comma, semicolon or full stop count, so "then" inside quoted text
 * is left alone.
 */
function splitClauses(line: string): { clause: Clause; text: string }[] {
  const re = /(^|[,;.]\s+)(given|when|then)\b[:,]?\s*/gi;
  const matches = [...line.matchAll(re)];
  if (matches.length === 0) return [];
  // The first keyword must open the line.
  if (matches[0]!.index !== 0) return [];

  const out: { clause: Clause; text: string }[] = [];
  for (let i = 0; i < matches.length; i++) {
    const m = matches[i]!;
    const start = m.index! + m[0].length;
    const end = i + 1 < matches.length ? matches[i + 1]!.index! : line.length;
    const text = line
      .slice(start, end)
      .replace(/[,;.\s]+$/, "")
      .trim();
    out.push({ clause: m[2]!.toLowerCase() as Clause, text });
  }
  return out;
}
