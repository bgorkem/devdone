import type { Criterion, CriterionResult } from "./types.js";
import type { Locator, Page } from "playwright";
import { setOverlay } from "./overlay.js";

/**
 * Turn one Given/When/Then criterion into browser actions and assertions,
 * run them, and return a verdict.
 *
 * This is a first, rule-based version: each clause is matched against a small
 * table of phrase patterns (see RULES below). Anything that matches no rule is
 * reported as "unmapped", never as a pass, so DevDone only says "proven" when
 * every clause was actually checked.
 *
 * TODO(core): extend the rule table as the reference app stages need it
 * (lists, totals, filters, charts), or swap in an LLM mapper behind the same
 * StepMapper interface.
 */
export interface StepMapper {
  readonly name: string;
  run(page: Page, ctx: RunContext, criterion: Criterion): Promise<CriterionResult>;
}

export interface RunContext {
  /** The app URL, used to (re)open the page. */
  url: string;
  /** Pause in milliseconds after each step, so headed and recorded runs are watchable. Default 0. */
  delayMs?: number;
  /** Show the criterion text in the step overlay. Default true. */
  overlay?: boolean;
}

type Clause = "given" | "when" | "then";
type RuleClause = Clause | "any" | readonly Clause[];

interface Rule {
  clause: RuleClause;
  pattern: RegExp;
  run(page: Page, ctx: RunContext, m: RegExpMatchArray): Promise<void>;
}

function clauseAccepts(ruleClause: RuleClause, clause: Clause): boolean {
  if (ruleClause === "any") return true;
  if (Array.isArray(ruleClause)) return ruleClause.includes(clause);
  return ruleClause === clause;
}

class AssertionFailed extends Error {}

const TIMEOUT = 3000;

/** A field found by its label, falling back to placeholder. */
function field(page: Page, name: string): Locator {
  const re = new RegExp("^\\s*" + escapeRe(name), "i");
  return page.getByLabel(re).or(page.getByPlaceholder(re)).first();
}

function button(page: Page, name: string): Locator {
  return page
    .getByRole("button", { name, exact: true })
    .or(page.locator(`input[type=submit][value="${name}"]`))
    .first();
}

async function expectVisible(locator: Locator, what: string): Promise<void> {
  try {
    await locator.first().waitFor({ state: "visible", timeout: TIMEOUT });
  } catch {
    throw new AssertionFailed(`${what} is not visible`);
  }
}

async function expectHidden(locator: Locator, what: string): Promise<void> {
  const visible = await locator.first().isVisible().catch(() => false);
  if (visible) throw new AssertionFailed(`${what} is visible but should not be`);
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const Q = '"([^"]+)"'; // a double-quoted name
const NAME = '([^"]+?)'; // a field name: no quotes, so "and" joins are not swallowed

const RULES: Rule[] = [
  // ---- setup / no-ops ----
  {
    clause: "any",
    pattern: /^(the )?(app|page|form) (is |are )?(opened|shown|loaded|open)$|^(the )?page loads$/i,
    async run() {},
  },

  // ---- navigation ----
  {
    clause: "any",
    pattern: /^(the )?page (is reloaded|reloads)$/i,
    async run(page) {
      await page.reload({ waitUntil: "load" });
    },
  },

  // Before the generic "X is empty" field rule, which would treat "list" as a field name.
  // Given only: Then "the list is empty" must stay unmapped until a real assertion exists.
  {
    clause: "given",
    pattern: /^(?:the |an )?list is empty$|^an empty list$/i,
    async run() {},
  },

  // ---- filling fields ----
  // Given the Name field is empty
  {
    clause: "given",
    pattern: new RegExp(`^(?:the )?${NAME}(?: field)? is (?:left )?(?:empty|blank)$`, "i"),
    async run(page, _ctx, m) {
      await field(page, m[1]!.trim()).fill("");
    },
  },
  // Given the name is "Bulent"
  {
    clause: "given",
    pattern: new RegExp(`^(?:the )?${NAME} (?:is|field is|=) ${Q}$`, "i"),
    async run(page, _ctx, m) {
      await field(page, m[1]!.trim()).fill(m[2]!);
    },
  },
  // When I enter "Bulent" in the Name field
  {
    clause: "when",
    pattern: new RegExp(`^(?:I |the user )?(?:enter|type|fill in)s? ${Q} (?:in|into) (?:the )?${NAME}(?: field)?$`, "i"),
    async run(page, _ctx, m) {
      await field(page, m[2]!.trim()).fill(m[1]!);
    },
  },

  // ---- clicking / selecting ----
  {
    clause: "when",
    pattern: new RegExp(`^${Q} (?:is clicked|is pressed)$|^(?:I |the user )?click(?:s)? (?:on )?${Q}(?: button)?$`, "i"),
    async run(page, _ctx, m) {
      await button(page, (m[1] ?? m[2])!).click();
    },
  },
  {
    clause: "when",
    pattern: new RegExp(`^(?:I |the user )?select(?:s)? ${Q} (?:in|from|for) (?:the )?${NAME}(?: filter| dropdown| field)?$`, "i"),
    async run(page, _ctx, m) {
      await field(page, m[2]!.trim()).selectOption({ label: m[1]! });
    },
  },
  {
    // Given/When only. A Then phrase must not perform the add, or a failed
    // action could still be "proved" by the mapper submitting the form itself.
    clause: ["given", "when"],
    pattern: /^£(\d+(?:\.\d{1,2})?) ([A-Za-z][A-Za-z ]*?) (?:is|was) added$/i,
    async run(page, _ctx, m) {
      await field(page, "Amount").fill(m[1]!);
      await field(page, "Category").fill(m[2]!.trim());
      const date = page.getByLabel(/^\s*date/i).first();
      if ((await date.inputValue()) === "") await date.fill("2026-12-18");
      await button(page, "Add expense").click();
    },
  },
  {
    clause: "then",
    pattern: /^the list shows (\d+) rows?$/i,
    async run(page, _ctx, m) {
      const expected = Number(m[1]);
      const count = await page.locator("table tbody tr").count();
      if (count !== expected) throw new AssertionFailed(`the list shows ${count} rows, not ${expected}`);
    },
  },

  // ---- assertions ----
  {
    clause: "then",
    pattern: new RegExp(`^(?:the )?(?:heading|title) ${Q} is (?:visible|shown|displayed)$`, "i"),
    async run(page, _ctx, m) {
      await expectVisible(page.getByRole("heading", { name: m[1]!, exact: true }), `heading "${m[1]}"`);
    },
  },
  {
    clause: "then",
    pattern: /^(?:(?:it|the form|the page) has )?(?:a |an )?(?:field|input)(?: labelled| labeled| called| named)? "([^"]+)"$/i,
    async run(page, _ctx, m) {
      await expectVisible(field(page, m[1]!), `field "${m[1]}"`);
    },
  },
  {
    clause: "then",
    pattern: new RegExp(
      `^(?:(?:it|the form|the page) has )?(?:a |an |the )?${Q} button(?: is (?:visible|shown))?$`,
      "i",
    ),
    async run(page, _ctx, m) {
      await expectVisible(button(page, m[1]!), `button "${m[1]}"`);
    },
  },
  {
    clause: "then",
    pattern: /^(?:an? )?error(?: message)?(?: "([^"]+)")? is (?:shown|displayed|visible)$/i,
    async run(page, _ctx, m) {
      const alert = page.getByRole("alert").or(page.locator(".error"));
      await expectVisible(m[1] ? alert.filter({ hasText: m[1] }) : alert, m[1] ? `error "${m[1]}"` : "an error");
    },
  },
  {
    clause: "then",
    pattern: /^(?:a |the )?confirmation(?: message)?(?: "([^"]+)")? (?:appears|is shown|is displayed|is visible)$/i,
    async run(page, _ctx, m) {
      const status = page.getByRole("status").or(page.locator(".confirmation"));
      await expectVisible(m[1] ? status.filter({ hasText: m[1] }) : status, m[1] ? `confirmation "${m[1]}"` : "a confirmation");
    },
  },
  {
    clause: "then",
    pattern: new RegExp(`^(?:the )?(?:text )?${Q} is not (?:visible|shown|displayed)$`, "i"),
    async run(page, _ctx, m) {
      await expectHidden(page.getByText(m[1]!, { exact: false }), `"${m[1]}"`);
    },
  },
  {
    clause: "then",
    pattern: new RegExp(`^(?:the )?(?:text )?${Q} is (?:visible|shown|displayed)$`, "i"),
    async run(page, _ctx, m) {
      await expectVisible(page.getByText(m[1]!, { exact: false }), `"${m[1]}"`);
    },
  },
  {
    clause: "then",
    pattern: /^(?:an? )?(?:empty )?(?:area|section|region|panel) labelled "([^"]+)" is (?:visible|shown)$/i,
    async run(page, _ctx, m) {
      const region = page.getByRole("region", { name: m[1]! }).or(page.getByRole("heading", { name: m[1]!, exact: true }));
      await expectVisible(region, `area labelled "${m[1]}"`);
    },
  },
  {
    clause: "then",
    pattern: /^(?:the )?form (?:is cleared|clears|is reset)$/i,
    async run(page) {
      const inputs = page.locator("form input:not([type=submit]):not([type=button]), form textarea");
      for (const el of await inputs.all()) {
        const v = await el.inputValue();
        if (v !== "") throw new AssertionFailed(`form is not cleared (a field still contains "${v}")`);
      }
    },
  },
];

/** True when a rule would run this phrase for this clause. */
export function hasRule(clause: Clause, text: string): boolean {
  const whole = RULES.find((r) => clauseAccepts(r.clause, clause) && r.pattern.test(text));
  if (whole) return true;
  const pieces = splitConjunctions(text);
  return pieces.length > 0 && pieces.every((piece) => RULES.some((r) => clauseAccepts(r.clause, clause) && r.pattern.test(piece)));
}

/** Split "A and B" / "A, and B" / "A, B" into parts, keeping quoted text intact. */
export function splitConjunctions(text: string): string[] {
  const parts: string[] = [];
  let buf = "";
  const tokens = text.split(/(\s*,?\s+and\s+|,\s+)/i);
  for (const t of tokens) {
    const quoted = (buf.match(/"/g) ?? []).length;
    if (/^(\s*,?\s+and\s+|,\s+)$/i.test(t) && quoted % 2 === 0) {
      parts.push(buf.trim());
      buf = "";
      continue;
    }
    buf += t;
  }
  if (buf.trim()) parts.push(buf.trim());
  return parts.filter(Boolean);
}

interface ClauseOutcome {
  status: "ok" | "fail" | "unmapped";
  detail?: string;
}

async function runClause(page: Page, ctx: RunContext, clause: Clause, text: string): Promise<ClauseOutcome> {
  const whole = RULES.find((r) => clauseAccepts(r.clause, clause) && r.pattern.test(text));
  const pieces = whole ? [text] : splitConjunctions(text);
  for (const piece of pieces) {
    const rule = RULES.find((r) => clauseAccepts(r.clause, clause) && r.pattern.test(piece));
    if (!rule) return { status: "unmapped", detail: `no rule for ${clause} "${piece}"` };
    if (showOverlay(ctx)) await setOverlay(page, shorten(currentRaw), clauseName(clause));
    try {
      await rule.run(page, ctx, piece.match(rule.pattern)!);
      if (ctx.delayMs) await page.waitForTimeout(ctx.delayMs);
    } catch (err) {
      if (err instanceof AssertionFailed) return { status: "fail", detail: err.message };
      const msg = (err as Error).message.split("\n")[0] ?? "error";
      return { status: "fail", detail: `${clause} "${piece}" could not run: ${msg}` };
    }
  }
  return { status: "ok" };
}

export const ruleMapper: StepMapper = {
  name: "rules",
  async run(page, ctx, criterion) {
    currentRaw = criterion.raw;
    const first: Clause = criterion.given.length ? "given" : criterion.when.length ? "when" : "then";
    if (showOverlay(ctx)) await setOverlay(page, shorten(criterion.raw), clauseName(first));
    // Each criterion starts from a fresh load. Drop saved expenses so a
    // previous criterion does not leak through localStorage.
    await page.goto(ctx.url, { waitUntil: "load" });
    await page.evaluate(() => localStorage.removeItem("devdone-finance-expenses"));
    await page.reload({ waitUntil: "load" });
    if (showOverlay(ctx)) await setOverlay(page, shorten(criterion.raw), clauseName(first));
    if (criterion.then.length === 0) {
      return { criterion, verdict: "unmapped", detail: "criterion has no Then clause" };
    }
    const clauses: [Clause, string[]][] = [
      ["given", criterion.given],
      ["when", criterion.when],
      ["then", criterion.then],
    ];
    for (const [clause, texts] of clauses) {
      for (const text of texts) {
        const out = await runClause(page, ctx, clause, text);
        if (out.status === "fail") return { criterion, verdict: "fail", detail: out.detail };
        if (out.status === "unmapped") return { criterion, verdict: "unmapped", detail: out.detail };
      }
    }
    return { criterion, verdict: "pass" };
  },
};

let currentRaw = "";

function showOverlay(ctx: RunContext): boolean {
  return ctx.overlay !== false;
}

function clauseName(clause: Clause): string {
  return clause[0]!.toUpperCase() + clause.slice(1);
}

/** Shorten the criterion text for the overlay, ending with an ellipsis if too long. */
function shorten(text: string, max = 90): string {
  const t = text.replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}
