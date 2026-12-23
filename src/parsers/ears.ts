import type { Criterion, SourceStep } from "../types.js";
import { splitConjunctions } from "./gwt.js";
import type { ParseInput, RequirementParser } from "./types.js";

const SPEC_ID_RE = /^(?:\[|\()?((?:REQ|EARS|AC)-\d+(?:\.\d+)*)(?:\]|\))?\s*[:.\-–]?\s*/i;
const SHALL_WORD_RE = /\bshall\b/i;
const THE_WORD_RE = /\bthe\b/gi;
const LIST_ITEM_RE = /^\s*(?:>\s*)?(?:[-*+]|\d+[.)])\s+/;

interface EarsMatch {
  given: string[];
  when: string[];
  then: string;
  specId?: string;
}

interface RequirementContext {
  number?: string;
  headingId?: string;
  itemIndex: number;
}

/**
 * Parse EARS / AWS Kiro requirements into the canonical Criterion representation.
 *
 * Recognizes the five EARS patterns, including complex combinations, Kiro
 * `requirements.md` headings, and standalone EARS Markdown. Fenced code is
 * ignored. Unparsed requirement lines inside a requirements or acceptance
 * criteria section are kept as `clause: "unsupported"`.
 */
export function parseEars(input: ParseInput): Criterion[] {
  const criteria: Criterion[] = [];
  const lines = input.text.replace(/\r\n?/g, "\n").split("\n");
  let fence: { char: string; length: number } | undefined;
  let section: "requirements" | "requirement" | "acceptance" | undefined;
  let sectionLevel = 0;
  let requirement: RequirementContext | undefined;
  let unheadedIndex = 0;
  let sawEars = false;
  const pendingStandalone: { text: string; line: number; raw: string }[] = [];

  const nextSpecId = (explicit?: string): string => {
    if (requirement) {
      requirement.itemIndex += 1;
      if (explicit) {
        const synced = itemIndexFromExplicit(explicit, requirement);
        if (synced !== undefined) requirement.itemIndex = Math.max(requirement.itemIndex, synced);
        return explicit;
      }
      if (requirement.number) return `REQ-${requirement.number}.${requirement.itemIndex}`;
      if (requirement.headingId) return `${requirement.headingId}.${requirement.itemIndex}`;
    }
    unheadedIndex += 1;
    if (explicit) {
      const synced = /^EARS-(\d+)$/i.exec(explicit);
      if (synced) unheadedIndex = Math.max(unheadedIndex, Number(synced[1]));
      return explicit;
    }
    return `EARS-${unheadedIndex}`;
  };

  const pushCriterion = (
    raw: string,
    line: number,
    specId: string,
    clauses: { clause: SourceStep["clause"]; text: string }[],
  ) => {
    const criterion: Criterion = {
      index: criteria.length + 1,
      raw,
      steps: [],
      given: [],
      when: [],
      then: [],
      specId,
      sourceFormat: "ears",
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
  };

  const emitUnsupported = (text: string, line: number, raw: string, explicit?: string) => {
    pushCriterion(raw, line, nextSpecId(explicit), [{ clause: "unsupported", text }]);
  };

  const flushStandalone = () => {
    for (const item of pendingStandalone) emitUnsupported(item.text, item.line, item.raw);
    pendingStandalone.length = 0;
  };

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
    if (level) {
      if (/^acceptance criteria$/i.test(heading)) {
        section = "acceptance";
        sectionLevel = level;
        continue;
      }
      const req = parseRequirementHeading(heading);
      if (req) {
        requirement = { ...req, itemIndex: 0 };
        section = "requirement";
        sectionLevel = level;
        continue;
      }
      if (/^requirements?$/i.test(heading)) {
        section = "requirements";
        sectionLevel = level;
        requirement = undefined;
        continue;
      }
      if (section && level > sectionLevel) continue;
      section = undefined;
      sectionLevel = level;
      requirement = undefined;
      continue;
    }

    if (/^user story\b/i.test(cleaned)) continue;

    const explicit = extractSpecId(cleaned);
    const statement = explicit ? cleaned.slice(explicit.length).trim() : cleaned;
    const matched = matchEars(statement);
    const lineNo = i + 1;
    const inSection = section === "requirements" || section === "requirement" || section === "acceptance";
    const listItem = LIST_ITEM_RE.test(line);

    if (matched) {
      sawEars = true;
      if (pendingStandalone.length) flushStandalone();
      const specId = nextSpecId(matched.specId ?? explicit?.id);
      const clauses: { clause: SourceStep["clause"]; text: string }[] = [];
      for (const text of matched.given) clauses.push({ clause: "given", text });
      for (const text of matched.when) clauses.push({ clause: "when", text });
      clauses.push({ clause: "then", text: matched.then });
      pushCriterion(cleaned, lineNo, specId, clauses);
      continue;
    }

    const candidate = inSection
      ? section === "acceptance" || listItem || Boolean(explicit)
      : listItem;
    if (!candidate) continue;

    if (inSection) {
      emitUnsupported(cleaned, lineNo, cleaned, explicit?.id);
    } else if (sawEars) {
      emitUnsupported(cleaned, lineNo, cleaned, explicit?.id);
    } else {
      pendingStandalone.push({ text: cleaned, line: lineNo, raw: cleaned });
    }
  }

  if (sawEars) flushStandalone();
  return criteria;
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

function extractSpecId(text: string): { id: string; length: number } | undefined {
  const match = SPEC_ID_RE.exec(text);
  if (!match) return undefined;
  return { id: match[1]!.toUpperCase(), length: match[0].length };
}

function readFence(line: string): { char: string; length: number; closing: boolean } | undefined {
  const match = /^\s*(`{3,}|~{3,})(.*)$/.exec(line);
  if (!match) return undefined;
  const marker = match[1]!;
  return { char: marker[0]!, length: marker.length, closing: (match[2] ?? "").trim() === "" };
}

function itemIndexFromExplicit(explicit: string, requirement: RequirementContext): number | undefined {
  if (requirement.number) {
    const match = new RegExp(`^REQ-${requirement.number}\\.(\\d+)$`, "i").exec(explicit);
    if (match) return Number(match[1]);
  }
  if (requirement.headingId) {
    const match = new RegExp(`^${requirement.headingId}\\.(\\d+)$`, "i").exec(explicit);
    if (match) return Number(match[1]);
  }
  return undefined;
}

function parseRequirementHeading(heading: string): { number?: string; headingId?: string } | undefined {
  const numbered = /^requirement\s+(\d+(?:\.\d+)*)\b/i.exec(heading);
  if (numbered) return { number: numbered[1] };
  const named = /^requirement\s+((?:REQ|EARS|AC)-\d+(?:\.\d+)*)\b/i.exec(heading);
  if (named) return { headingId: named[1]!.toUpperCase() };
  const bare = /^((?:REQ|EARS|AC)-\d+(?:\.\d+)*)$/i.exec(heading);
  if (bare) return { headingId: bare[1]!.toUpperCase() };
  if (/^requirement\b/i.test(heading)) return {};
  return undefined;
}

function matchEars(text: string): EarsMatch | undefined {
  const explicit = extractSpecId(text);
  const body = explicit ? text.slice(explicit.length).trim() : text;
  const shall = findShallClause(body);
  if (!shall) return undefined;
  if (!shall.prefix && !/^the\b/i.test(body)) return undefined;
  const prefix = parsePrefix(shall.prefix);
  if (!prefix) return undefined;
  return {
    given: prefix.given,
    when: prefix.when,
    then: shall.response,
    specId: explicit?.id,
  };
}

function findShallClause(text: string): { prefix: string; response: string } | undefined {
  const shallMatch = SHALL_WORD_RE.exec(text);
  if (!shallMatch || shallMatch.index === undefined) return undefined;
  const before = text.slice(0, shallMatch.index);
  THE_WORD_RE.lastIndex = 0;
  const theMatches = [...before.matchAll(THE_WORD_RE)];
  const lastThe = theMatches.at(-1);
  if (!lastThe || lastThe.index === undefined) return undefined;
  const system = before.slice(lastThe.index + lastThe[0].length).trim();
  const response = text.slice(shallMatch.index + shallMatch[0].length).trim().replace(/[.\s]+$/, "");
  if (!isSystemName(system) || !response) return undefined;
  const prefix = text.slice(0, lastThe.index).trim().replace(/[,:]+$/, "").trim();
  return { prefix, response };
}

/** System names are short noun phrases, not prose that happens to contain "shall". */
function isSystemName(system: string): boolean {
  if (!system || /[,:;]/.test(system)) return false;
  const words = system.split(/\s+/);
  if (words.length === 0 || words.length > 6) return false;
  return words.every((word) => !/^(?:where|while|when|if|then|shall|given)$/i.test(word));
}

function parsePrefix(prefix: string): { given: string[]; when: string[] } | undefined {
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
    given.push(where);
  }
  const state = take("while");
  if (state !== undefined) {
    if (!state) return undefined;
    given.push(state);
  }
  const trigger = take("when");
  if (trigger !== undefined) {
    if (!trigger) return undefined;
    when.push(trigger);
  } else {
    const condition = take("if");
    if (condition !== undefined) {
      const cleaned = condition.replace(/\s+then$/i, "").replace(/[,:\s]+$/, "").trim();
      if (!cleaned) return undefined;
      when.push(cleaned);
      rest = rest.replace(/^then\b[:,]?\s*/i, "").trim();
    }
  }

  if (rest) return undefined;
  if (given.length === 0 && when.length === 0) return undefined;
  return { given, when };
}

function detectEars(input: ParseInput): number {
  const recognized = parseEars({ text: input.text }).filter((criterion) =>
    criterion.steps.some((step) => step.clause !== "unsupported"),
  );
  return recognized.length === 0 ? 0 : 1;
}

/** Built-in EARS / AWS Kiro adapter. */
export const earsParser: RequirementParser = {
  id: "ears",
  detect: detectEars,
  parse: parseEars,
};
