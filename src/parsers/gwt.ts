import type { Criterion, SourceStep } from "../types.js";
import type { ParseInput, RequirementParser } from "./types.js";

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
 * previous clause. Preserve required list items and testing instructions
 * even if there is no executable mapping for them.
 */
export function parseGwt(text: string): Criterion[] {
  const criteria: Criterion[] = [];
  let current: Criterion | null = null;
  let lastClause: "given" | "when" | "then" | null = null;

  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  let section: "criteria" | "tests" | undefined;
  let sectionLevel = 0;
  let fence = "";
  let lastLine = 0;
  function append(clause: SourceStep["clause"], value: string, line: number, raw: string) {
    if (!current) {
      lastLine = 0;
      current = {index: criteria.length + 1, raw: "", steps: [], given: [], when: [], then: []};
      criteria.push(current);
    }
    if (lastLine !== line) current.raw += (current.raw ? "\n" : "") + raw;
    lastLine = line;
    if (clause !== "unsupported") current[clause].push(value);
    const texts = clause === "unsupported" ? [value] : splitConjunctions(value);
    for (const text of texts.length ? texts : [value]) {
      current.steps.push({id: `${current.index}.${current.steps.length + 1}`, line, clause, text});
    }
  }

  for (const [i, line] of lines.entries()) {
    const marker = /^\s*(```+|~~~+)/.exec(line)?.[1];
    if (marker && (!fence || fence === marker)) {
      fence = fence ? "" : marker;
      continue;
    }
    if (fence) continue;
    const cleaned = cleanLine(line);
    if (!cleaned) continue;
    const heading = cleaned.replace(/^#+\s*/, "").replace(/:$/, "");
    const level = /^#+(?=\s)/.exec(cleaned)?.[0].length ?? 0;
    if (/^(?:testing steps|test steps|how to test|steps to test)$/i.test(heading)) {
      section = "tests";
      sectionLevel = level;
      lastClause = null;
      continue;
    }
    if (level || /^acceptance criteria$/i.test(heading)) {
      if (section && level > sectionLevel && !/^acceptance criteria$/i.test(heading)) continue;
      section = /^acceptance criteria$/i.test(heading) ? "criteria" : undefined;
      sectionLevel = level;
      current = null;
      lastClause = null;
      continue;
    }

    const segments = splitClauses(cleaned);
    if (segments.length === 0) {
      // Continuation such as "And the total reads 35.00".
      const cont = /^(and|but)\b[:,]?\s*(.*)$/i.exec(cleaned);
      if (cont && lastClause && cont[2]) {
        append(lastClause, cont[2].trim(), i + 1, cleaned);
      } else if (section === "tests" && /^(?:click |enter |type |select |the page is reloaded\b)/i.test(cleaned)) {
        append("when", cleaned.replace(/\.$/, ""), i + 1, cleaned);
        lastClause = "when";
      } else if (section === "tests" || (section === "criteria" && lastClause) ||
                 ((section === "criteria" || lastClause) && /^\s*(?:>\s*)?(?:[-*+]|\d+[.)])\s+/.test(line))) {
        append("unsupported", cleaned, i + 1, cleaned);
      }
      continue;
    }

    for (const seg of segments) {
      if (seg.clause === "given") current = null;
      append(seg.text ? seg.clause : "unsupported", seg.text || cleaned, i + 1, cleaned);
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
  const matches = [...line.matchAll(re)].filter(m => line.slice(0, m.index).split('"').length % 2 === 1);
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

/** Split a clause on "and" outside quotes so each step can be sent to the model. */
export function splitConjunctions(text: string): string[] {
  const parts: string[] = [];
  let buf = "";
  for (const token of text.split(/(\s*,?\s+and\s+|,\s+)/i)) {
    if (/^(\s*,?\s+and\s+|,\s+)$/i.test(token) && buf.split('"').length % 2 === 1) {
      parts.push(buf.trim());
      buf = "";
    } else buf += token;
  }
  return [...parts, buf.trim()].filter(Boolean);
}

function tagCriteria(criteria: Criterion[], input: ParseInput): Criterion[] {
  for (const criterion of criteria) {
    criterion.sourceFormat = "gwt";
    if (input.filePath) criterion.sourceFile = input.filePath;
  }
  return criteria;
}

function detectGwt(input: ParseInput): number {
  const clauses = new Set(
    parseGwt(input.text)
      .flatMap((criterion) => criterion.steps.map((step) => step.clause))
      .filter((clause) => clause !== "unsupported"),
  );
  if (clauses.size === 0) return 0;
  if (clauses.has("given") && clauses.has("then")) return 1;
  if (clauses.has("given") || clauses.has("then")) return 0.6;
  return 0.4;
}

/** Built-in Given/When/Then adapter. */
export const gwtParser: RequirementParser = {
  id: "gwt",
  detect: detectGwt,
  parse(input: ParseInput): Criterion[] {
    return tagCriteria(parseGwt(input.text), input);
  },
};
