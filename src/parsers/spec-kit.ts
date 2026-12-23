import type { Criterion, SourceStep } from "../types.js";
import { parseEars } from "./ears.js";
import { parseGwt, splitConjunctions } from "./gwt.js";
import type { ParseInput, RequirementParser } from "./types.js";

const USER_STORY_RE = /^user story\s+(\d+)\b/i;
const FR_ID_RE = /^(FR-\d+)\b\s*[:.\-–]?\s*/i;
const LIST_ITEM_RE = /^\s*(?:>\s*)?(?:[-*+]|\d+[.)])\s+/;
const NUMBERED_ITEM_RE = /^\s*(?:>\s*)?(\d+)[.)]\s+/;
const MUST_WORD_RE = /\bMUST\b/i;

type Section = "story" | "scenarios" | "requirements" | "edges";

interface ClausePart {
  clause: SourceStep["clause"];
  text: string;
}

/**
 * Parse a GitHub Spec Kit `spec.md` into the canonical Criterion representation.
 *
 * Reads User Story acceptance scenarios, Functional Requirements, and Edge
 * Cases. Fenced code is ignored. Unparsed requirement or edge-case items are
 * kept as `clause: "unsupported"` so nothing is silently dropped.
 */
export function parseSpecKit(input: ParseInput): Criterion[] {
  const criteria: Criterion[] = [];
  const lines = input.text.replace(/\r\n?/g, "\n").split("\n");
  let fence: { char: string; length: number } | undefined;
  let section: Section | undefined;
  let sectionLevel = 0;
  let storyNumber: number | undefined;
  let scenarioIndex = 0;
  let requirementIndex = 0;
  let edgeIndex = 0;
  let lastScenario: Criterion | undefined;
  let lastClause: "given" | "when" | "then" | undefined;

  const pushCriterion = (
    raw: string,
    line: number,
    specId: string,
    clauses: ClausePart[],
  ): Criterion => {
    const criterion: Criterion = {
      index: criteria.length + 1,
      raw,
      steps: [],
      given: [],
      when: [],
      then: [],
      specId,
      sourceFormat: "spec-kit",
    };
    if (input.filePath) criterion.sourceFile = input.filePath;
    for (const { clause, text } of clauses) {
      if (clause !== "unsupported") criterion[clause].push(text);
      const texts = clause === "unsupported" ? [text] : splitConjunctions(text);
      for (const part of texts.length ? texts : [text]) {
        criterion.steps.push({
          id: `${criterion.index}.${criterion.steps.length + 1}`,
          line,
          clause,
          text: part,
        });
      }
    }
    criteria.push(criterion);
    return criterion;
  };

  const emitUnsupported = (raw: string, line: number, specId: string, text: string) =>
    pushCriterion(raw, line, specId, [{ clause: "unsupported", text }]);

  for (const [i, line] of lines.entries()) {
    const marker = readFence(line);
    if (marker) {
      if (!fence) {
        fence = { char: marker.char, length: marker.length };
        continue;
      }
      if (marker.char === fence.char && marker.length >= fence.length && marker.closing) {
        fence = undefined;
        continue;
      }
    }
    if (fence) continue;

    const cleaned = cleanLine(line);
    if (!cleaned) continue;

    const heading = cleaned.replace(/^#+\s*/, "").replace(/:$/, "");
    const level = /^#+(?=\s)/.exec(cleaned)?.[0].length ?? 0;
    const lineNo = i + 1;

    const story = USER_STORY_RE.exec(heading);
    if (story && (level > 0 || /^user story\s+\d+/i.test(cleaned))) {
      storyNumber = Number(story[1]);
      scenarioIndex = 0;
      section = "story";
      sectionLevel = level || sectionLevel;
      lastScenario = undefined;
      lastClause = undefined;
      continue;
    }

    if (/^acceptance scenarios$/i.test(heading)) {
      section = "scenarios";
      if (level) sectionLevel = level;
      lastScenario = undefined;
      lastClause = undefined;
      continue;
    }

    if (/^functional requirements$/i.test(heading)) {
      section = "requirements";
      sectionLevel = level || sectionLevel;
      lastScenario = undefined;
      lastClause = undefined;
      continue;
    }

    if (/^edge cases$/i.test(heading)) {
      section = "edges";
      sectionLevel = level || sectionLevel;
      lastScenario = undefined;
      lastClause = undefined;
      continue;
    }

    if (level) {
      if (section && level > sectionLevel) continue;
      section = undefined;
      sectionLevel = level;
      storyNumber = undefined;
      lastScenario = undefined;
      lastClause = undefined;
      continue;
    }

    if (section === "story" || section === "scenarios") {
      if (storyNumber === undefined) continue;
      const numbered = NUMBERED_ITEM_RE.exec(line);
      const listItem = LIST_ITEM_RE.test(line);
      if (!numbered && !listItem && lastScenario && /^(and|but)\b/i.test(cleaned)) {
        const cont = /^(?:and|but)\b[:,]?\s*(.*)$/i.exec(cleaned);
        if (cont?.[1] && lastClause) {
          appendContinuation(lastScenario, lastClause, cont[1].trim(), lineNo, cleaned);
        }
        continue;
      }
      if (!numbered && !listItem) continue;

      scenarioIndex = numbered ? Number(numbered[1]) : scenarioIndex + 1;
      const specId = `US${storyNumber}.S${scenarioIndex}`;
      const mapped = mapGwt(cleaned);
      if (mapped) {
        lastScenario = pushCriterion(cleaned, lineNo, specId, mapped.clauses);
        lastClause = mapped.lastClause;
      } else {
        lastScenario = emitUnsupported(cleaned, lineNo, specId, cleaned);
        lastClause = undefined;
      }
      continue;
    }

    if (section === "requirements") {
      const explicit = FR_ID_RE.exec(cleaned);
      const listItem = LIST_ITEM_RE.test(line);
      if (!explicit && !listItem) continue;
      requirementIndex += 1;
      const specId = explicit ? explicit[1]!.toUpperCase() : `FR-${String(requirementIndex).padStart(3, "0")}`;
      const statement = explicit ? cleaned.slice(explicit[0].length).trim() : cleaned;
      const mapped = mapRequirement(statement);
      if (mapped) pushCriterion(cleaned, lineNo, specId, mapped);
      else emitUnsupported(cleaned, lineNo, specId, statement || cleaned);
      continue;
    }

    if (section === "edges") {
      if (!LIST_ITEM_RE.test(line) && !cleaned) continue;
      if (!LIST_ITEM_RE.test(line)) continue;
      edgeIndex += 1;
      const specId = `EC-${edgeIndex}`;
      const mapped = mapEdgeCase(cleaned);
      if (mapped) pushCriterion(cleaned, lineNo, specId, mapped);
      else emitUnsupported(cleaned, lineNo, specId, cleaned);
    }
  }

  return criteria;
}

function appendContinuation(
  criterion: Criterion,
  clause: "given" | "when" | "then",
  text: string,
  line: number,
  raw: string,
) {
  criterion.raw += `\n${raw}`;
  criterion[clause].push(text);
  const texts = splitConjunctions(text);
  for (const part of texts.length ? texts : [text]) {
    criterion.steps.push({
      id: `${criterion.index}.${criterion.steps.length + 1}`,
      line,
      clause,
      text: part,
    });
  }
}

function mapGwt(text: string): { clauses: ClausePart[]; lastClause?: "given" | "when" | "then" } | undefined {
  const parsed = parseGwt(text);
  if (parsed.length !== 1) return undefined;
  const criterion = parsed[0]!;
  const clauses = clausesFromCriterion(criterion);
  if (!clauses.some((part) => part.clause !== "unsupported")) return undefined;
  const last = [...clauses].reverse().find((part) => part.clause !== "unsupported");
  return {
    clauses,
    lastClause: last && last.clause !== "unsupported" ? last.clause : undefined,
  };
}

function mapRequirement(text: string): ClausePart[] | undefined {
  // MUST and EARS first: a WHEN/SHALL or WHEN/MUST line would otherwise be
  // claimed by the GWT parser as a When-only criterion and lose the Then.
  return mapMust(text) ?? mapEars(text) ?? mapGwt(text)?.clauses;
}

function mapEdgeCase(text: string): ClausePart[] | undefined {
  // EARS and MUST first: a WHEN/SHALL or WHEN/MUST line would otherwise be
  // claimed by the GWT parser as a When-only criterion and lose the Then.
  return mapEars(text) ?? mapMust(text) ?? mapGwt(text)?.clauses;
}

function clausesFromCriterion(criterion: Criterion): ClausePart[] {
  const clauses: ClausePart[] = [];
  for (const value of criterion.given) clauses.push({ clause: "given", text: value });
  for (const value of criterion.when) clauses.push({ clause: "when", text: value });
  for (const value of criterion.then) clauses.push({ clause: "then", text: value });
  for (const step of criterion.steps) {
    if (step.clause === "unsupported") clauses.push({ clause: "unsupported", text: step.text });
  }
  return clauses;
}

function mapEars(text: string): ClausePart[] | undefined {
  const parsed = parseEars({ text });
  const recognized = parsed.find((criterion) =>
    criterion.steps.some((step) => step.clause !== "unsupported"),
  );
  if (!recognized) return undefined;
  return clausesFromCriterion(recognized).filter((part) => part.clause !== "unsupported");
}

function mapMust(text: string): ClausePart[] | undefined {
  const mustMatch = MUST_WORD_RE.exec(text);
  if (!mustMatch || mustMatch.index === undefined) return undefined;
  const before = text.slice(0, mustMatch.index).trim().replace(/[,:]+$/, "").trim();
  const then = text
    .slice(mustMatch.index + mustMatch[0].length)
    .trim()
    .replace(/[.\s]+$/, "");
  if (!then) return undefined;

  const prefix = parseMustPrefix(before);
  if (!prefix) return undefined;
  const clauses: ClausePart[] = [];
  for (const value of prefix.given) clauses.push({ clause: "given", text: value });
  for (const value of prefix.when) clauses.push({ clause: "when", text: value });
  clauses.push({ clause: "then", text: then });
  return clauses;
}

function parseMustPrefix(prefix: string): { given: string[]; when: string[] } | undefined {
  if (!prefix) return { given: [], when: [] };

  const given: string[] = [];
  const when: string[] = [];
  let rest = prefix;

  const take = (keyword: string): string | undefined => {
    const open = new RegExp(`^${keyword}\\b[:,]?\\s*`, "i");
    if (!open.test(rest)) return undefined;
    rest = rest.replace(open, "");
    const next = /(?:,\s*|\s+)(?=(?:where|while|when|if)\b)/i.exec(rest);
    const value = (next ? rest.slice(0, next.index) : rest).replace(/[,:\s]+$/, "").trim();
    rest = next ? rest.slice(next.index).replace(/^,\s*/, "").trim() : "";
    return value;
  };

  const where = take("where");
  if (where !== undefined) {
    if (!where) return undefined;
    given.push(stripMustSubject(where));
  }
  const state = take("while");
  if (state !== undefined) {
    if (!state) return undefined;
    given.push(stripMustSubject(state));
  }
  const trigger = take("when");
  if (trigger !== undefined) {
    if (!trigger) return undefined;
    when.push(stripMustSubject(trigger));
  } else {
    const condition = take("if");
    if (condition !== undefined) {
      const cleaned = stripMustSubject(
        condition.replace(/,?\s*then\b.*$/i, "").replace(/[,:\s]+$/, "").trim(),
      );
      if (!cleaned) return undefined;
      when.push(cleaned);
      rest = rest.replace(/^then\b[:,]?\s*/i, "").trim();
    }
  }

  if (rest && !isMustSubject(rest)) return undefined;
  return { given, when };
}

/** Drop a trailing subject such as "the system" left in a WHEN/IF prefix. */
function stripMustSubject(text: string): string {
  return text.replace(/,?\s+(?:the\s+)?(?:system|user|users|application|app)\s*$/i, "").trim();
}

function isMustSubject(text: string): boolean {
  if (!text || /[,:;]/.test(text)) return false;
  const words = text.split(/\s+/);
  if (words.length === 0 || words.length > 6) return false;
  return words.every((word) => !/^(?:where|while|when|if|then|must|given|shall)$/i.test(word));
}

/** Strip list markers, checkboxes, blockquotes and bold/backtick markers. */
function cleanLine(line: string): string {
  return line
    .replace(/^\s*(?:>\s*)?/, "")
    .replace(/^(?:[-*+]|\d+[.)])\s+/, "")
    .replace(/^\[[ xX]\]\s*/, "")
    .replace(/\*\*|__/g, "")
    .replace(/`/g, "")
    .trim();
}

function readFence(line: string): { char: string; length: number; closing: boolean } | undefined {
  const match = /^\s*(`{3,}|~{3,})(.*)$/.exec(line);
  if (!match) return undefined;
  const marker = match[1]!;
  return { char: marker[0]!, length: marker.length, closing: (match[2] ?? "").trim() === "" };
}

function detectSpecKit(input: ParseInput): number {
  const parsed = parseSpecKit({ text: input.text });
  if (parsed.length === 0) return 0;
  const structured = parsed.filter((criterion) =>
    criterion.steps.some((step) => step.clause !== "unsupported"),
  );
  if (structured.length === 0) return 0.8;
  return 1;
}

/** Built-in GitHub Spec Kit adapter. */
export const specKitParser: RequirementParser = {
  id: "spec-kit",
  detect: detectSpecKit,
  parse: parseSpecKit,
};
