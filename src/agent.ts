import type { Page } from "playwright";
import { asStep, Budget, DEFAULT_BUDGET_TOKENS, ModelFailure, type ModelClient, type StructuredStep } from "./model.js";
import { AssertionFailed, browserSession, DiscoveryGap, type BrowserSession } from "./browser.js";
import type { Criterion, CriterionResult, StepResult } from "./types.js";

type Clause = "given" | "when" | "then";

interface RunContext {
  url: string;
  delayMs?: number;
  overlay?: boolean;
  model: ModelClient;
  budget?: Budget;
}

/**
 * Agent operations. The model names each element and operation.
 * The agent does not translate the sentence itself.
 */
export const agent = {
  /**
   * Prove one criterion in source order. Ask the model for each clause,
   * run only that command, and stop at the first step that does not pass.
   */
  async prove(target: Page, ctx: RunContext, criterion: Criterion): Promise<CriterionResult> {
    const page = browserSession(target);
    const first: Clause = criterion.given.length ? "given" : criterion.when.length ? "when" : "then";
    await page.open(ctx.url);
    if (ctx.overlay !== false) await page.overlay(shorten(criterion.raw), clauseName(first));
    const steps: StepResult[] = criterion.steps.map(s => ({...s, status:"blocked"}));
    const unsupported = steps.filter(s => s.clause === "unsupported");
    if (unsupported.length || steps.at(-1)?.clause !== "then") {
      for (const s of unsupported) s.status = "unmapped";
      const detail = unsupported.length
        ? unsupported.map(s => `unsupported instruction at line ${s.line}: ${s.text}`).join("; ")
        : "criterion has no final Then clause";
      return { criterion, steps, verdict: "unmapped", detail };
    }

    if (!ctx.budget) ctx.budget = new Budget(DEFAULT_BUDGET_TOKENS);
    const budget = ctx.budget;
    let modelCalls = 0;

    for (const step of steps) {
      const {clause, text} = step;
      if (clause === "unsupported") throw new Error("unsupported instruction escaped preflight");
      try {
        if (ctx.overlay !== false) await page.overlay(shorten(text), clauseName(clause));
        const outcome = await proveStep(page, ctx, budget, clause, text);
        modelCalls += outcome.calls;
        step.status = outcome.verdict ?? "pass";
        step.detail = outcome.detail;
      } catch (err) {
        step.status = err instanceof DiscoveryGap ? "unmapped" : err instanceof AssertionFailed ? "fail" : "error";
        step.detail = err instanceof Error ? err.message.split("\n")[0] : "error";
      }
      if (step.status !== "pass") {
        return {criterion, steps, verdict:step.status, detail:step.detail, modelCalls};
      }
      if (ctx.delayMs) await page.delay(ctx.delayMs);
    }

    return { criterion, steps, verdict: "pass", modelCalls };
  },
};

async function proveStep(
  page: BrowserSession,
  ctx: RunContext,
  budget: Budget,
  clause: Clause,
  text: string,
): Promise<{ verdict?: CriterionResult["verdict"]; detail?: string; calls: number }> {
  if (!budget.canSpend()) return { calls: 0, verdict: "unmapped", detail: "model token budget exhausted" };
  try {
    const response = await ctx.model.complete({ clause, text, page: await page.snapshot() });
    budget.add(response.tokens);
    const step = asStep(response.json, clause);
    if (!step) return { calls: 1, verdict: "unmapped", detail: `model returned a step that failed validation: ${snippet(response.json)}` };
    if (step.unresolved || !step.op) return { calls: 1, verdict: "unmapped", detail: "model left the step unresolved" };
    await executeStep(page, step);
    return { calls: 1 };
  } catch (err) {
    if (err instanceof AssertionFailed) return { calls: 1, verdict: "fail", detail: err.message };
    if (err instanceof DiscoveryGap) return { calls: 1, verdict: "unmapped", detail: err.message };
    if (err instanceof ModelFailure) return { calls: 1, verdict: "unmapped", detail: `model failure: ${err.message}` };
    const message = err instanceof Error ? err.message.split("\n")[0] : "error";
    return { calls: 1, verdict: "fail", detail: `${clause} "${text}" could not run: ${message}` };
  }
}

function snippet(value: unknown): string {
  const text = JSON.stringify(value) ?? "";
  return text.length > 180 ? `${text.slice(0, 179)}…` : text;
}

async function executeStep(page: BrowserSession, step: StructuredStep): Promise<void> {
  if (!step.op || step.unresolved) throw new DiscoveryGap(`refusing an unresolved ${step.clause}`);
  if (step.op === "check") {
    if (!step.target || !step.expect) throw new DiscoveryGap("model did not name an element");
    await page.verify({ target: step.target, expect: step.expect, expected: step.expected });
    return;
  }
  if (step.clause === "then") throw new DiscoveryGap("cannot perform an action during verification");
  if (step.op === "reload") {
    await page.perform({ kind: "reload" });
    return;
  }
  if (!step.target) throw new DiscoveryGap("model did not name an element");
  await page.perform({ kind: step.op, target: step.target, value: step.value });
}

function clauseName(clause: Clause): string {
  return clause[0]!.toUpperCase() + clause.slice(1);
}

function shorten(text: string, max = 90): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}
