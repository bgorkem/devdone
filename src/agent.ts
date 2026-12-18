import type { Page } from "playwright";
import {
  criteriaKey,
  emptyCache,
  pieceKey,
  recordFromCandidate,
  saveCache,
  type CacheEntry,
  type CacheFile,
  type ControlRecord,
} from "./cache.js";
import { chooseControl, listControls, rankCandidates, domHash, type ControlCandidate, type DiscoverHint } from "./discover.js";
import {
  beginCriterion,
  runRulePiece,
  type RunContext,
  type StepMapper,
} from "./mapper.js";
import { asStep, Budget, chosenIndex, ModelFailure, type ModelClient, type StructuredStep } from "./model.js";
import { setOverlay } from "./overlay.js";
import {
  AssertionFailed,
  click,
  clickNamed,
  fill,
  locate,
  openApp,
  reload,
} from "./tools.js";
import { verifySource } from "./verify.js";
import type { CriterionResult, StepResult } from "./types.js";

type Clause = "given" | "when" | "then";

class DiscoveryGap extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DiscoveryGap";
  }
}

interface RunState {
  hash: string;
  entry: CacheEntry;
  cache: CacheFile;
  scenarioKey: string;
  /** Purposes that existed on a DOM hash this run replaced. */
  priorPurposes: Set<string>;
  allowModel: boolean;
  modelCalls: number;
  rediscovered: string[];
  dirty: boolean;
}

/**
 * LLM agent in front of the deterministic tools. On a cache hit for a clause,
 * the model is not called. When the model cannot resolve a clause, the generic
 * rule table runs. A miss there is unmapped, and a model outage is labelled as
 * a model failure rather than a failed assertion.
 */
export const agentMapper: StepMapper = {
  name: "agent",
  async run(page, ctx, criterion) {
    beginCriterion(criterion.raw);
    const first: Clause = criterion.given.length ? "given" : criterion.when.length ? "when" : "then";
    if (ctx.overlay !== false) await setOverlay(page, shorten(criterion.raw), clauseName(first));
    await openApp(page, ctx.url);
    if (ctx.overlay !== false) await setOverlay(page, shorten(criterion.raw), clauseName(first));
    const steps: StepResult[] = criterion.steps.map(s => ({...s, status:"blocked"}));
    const unsupported = steps.filter(s => s.clause === "unsupported");
    if (unsupported.length || steps.at(-1)?.clause !== "then") {
      for (const s of unsupported) s.status = "unmapped";
      const detail = unsupported.length
        ? unsupported.map(s => `unsupported instruction at line ${s.line}: ${s.text}`).join("; ")
        : "criterion has no final Then clause";
      return { criterion, steps, verdict: "unmapped", detail };
    }

    const cache = ctx.cache ?? emptyCache();
    ctx.cache = cache;
    if (!cache.scenarios) cache.scenarios = {};
    const hash = await domHash(page);
    const priorPurposes = new Set<string>();
    const current = cache.entries.filter((item) => item.domHash === hash);
    const dropped = cache.entries.length - current.length;
    for (const item of cache.entries) {
      if (item.domHash === hash) continue;
      for (const control of item.controls) priorPurposes.add(control.purpose);
    }
    cache.entries = current;
    let entry = current[0];
    if (!entry) {
      entry = { domHash: hash, appVersion: ctx.appVersion ?? null, controls: [] };
      cache.entries.push(entry);
    }
    const scenarioKey = criteriaKey(criterion.raw);
    const state: RunState = {
      hash,
      entry,
      cache,
      scenarioKey,
      priorPurposes,
      allowModel: true,
      modelCalls: 0,
      rediscovered: [],
      dirty: dropped > 0,
    };
    if (!ctx.budget) ctx.budget = new Budget(8000);
    const budget = ctx.budget;
    const scenario = cache.scenarios[scenarioKey];
    const scenarioHit = scenario !== undefined;
    const learned: Record<string, StructuredStep> = {};

    for (const step of steps) {
      const {clause, text: piece} = step;
      if (clause === "unsupported") throw new Error("unsupported instruction escaped preflight");
      try {
        if (ctx.overlay !== false) await setOverlay(page, shorten(piece), clauseName(clause));
        const cached = playableStep(scenario?.pieces[pieceKey(clause, piece)], clause);
        if (clause === "then" || (scenarioHit && !cached)) {
          const result = (clause === "then" ? await verifySource(page, piece) : undefined)
            ?? await runRulePiece(page, ctx, clause, piece);
          step.status = result.status === "ok" ? "pass" : result.status;
          step.detail = result.detail;
        } else if (cached) {
          state.allowModel = false;
          try {
            await executeStep(page, ctx, state, cached);
          } finally {
            state.allowModel = true;
          }
          step.status = "pass";
        } else {
          const outcome = await resolvePiece(page, ctx, state, budget, clause, piece, learned);
          step.status = outcome.verdict ?? "pass";
          step.detail = outcome.detail;
        }
      } catch (err) {
        step.status = err instanceof DiscoveryGap ? "unmapped" : err instanceof AssertionFailed ? "fail" : "error";
        step.detail = err instanceof Error ? err.message.split("\n")[0] : "error";
      }
      if (step.status !== "pass") {
        if (state.dirty && ctx.cachePath) await saveCache(ctx.cachePath, cache);
        return {criterion, steps, verdict:step.status, detail:step.detail, modelCalls:state.modelCalls};
      }
      if (ctx.delayMs) await page.waitForTimeout(ctx.delayMs);
    }

    if (!scenarioHit) {
      cache.scenarios[scenarioKey] = { pieces: learned };
      state.dirty = true;
    }
    if (state.dirty && ctx.cachePath) await saveCache(ctx.cachePath, cache);
    const rediscovered = [...new Set(state.rediscovered)];
    return {
      criterion,
      steps,
      verdict: "pass",
      modelCalls: state.modelCalls,
      ...(rediscovered.length ? { detail: `rediscovered: ${rediscovered.join(", ")}` } : {}),
    };
  },
};

async function resolvePiece(
  page: Page,
  ctx: RunContext,
  state: RunState,
  budget: Budget,
  clause: Clause,
  piece: string,
  learned: Record<string, StructuredStep>,
): Promise<Partial<CriterionResult> & { verdict?: CriterionResult["verdict"] }> {
  let modelFailed: string | undefined;
  if (ctx.model && budget.canSpend()) {
    try {
      state.modelCalls += 1;
      const response = await ctx.model.complete({ kind: "parse", clause, text: piece });
      budget.add(response.tokens);
      const step = asStep(response.json, clause);
      if (!step) {
        modelFailed = `model returned a step that failed validation: ${snippet(response.json)}`;
      } else if (step.unresolved) {
        modelFailed = "model left the step unresolved";
      } else {
        state.allowModel = true;
        await executeStep(page, ctx, state, step);
        learned[pieceKey(clause, piece)] = step;
        return {};
      }
    } catch (err) {
      if (err instanceof AssertionFailed) return { verdict: "fail", detail: err.message };
      if (err instanceof DiscoveryGap || err instanceof ModelFailure) {
        modelFailed = err.message;
      } else {
        const message = err instanceof Error ? err.message.split("\n")[0] : "error";
        return { verdict: "fail", detail: `${clause} "${piece}" could not run: ${message}` };
      }
    }
  } else if (ctx.model && !budget.canSpend()) {
    modelFailed = "model token budget exhausted";
  }

  const rule = await runRulePiece(page, ctx, clause, piece);
  if (rule.status === "ok") return {};
  if (rule.status === "fail") return { verdict: "fail", detail: rule.detail };
  if (modelFailed) return { verdict: "unmapped", detail: `model failure: ${modelFailed}` };
  return { verdict: "unmapped", detail: rule.detail };
}

function snippet(value: unknown): string {
  const text = JSON.stringify(value) ?? "";
  return text.length > 180 ? `${text.slice(0, 179)}…` : text;
}

function playableStep(value: unknown, clause: Clause): StructuredStep | undefined {
  if (value === undefined) return undefined;
  const step = asStep(value, clause);
  if (!step || step.unresolved) return undefined;
  return step;
}

async function executeStep(page: Page, ctx: RunContext, state: RunState, step: StructuredStep): Promise<void> {
  if (step.unresolved || step.intent === "noop") {
    throw new DiscoveryGap(`refusing ${step.intent} on ${step.clause}`);
  }
  if (step.intent === "reload") {
    await reload(page);
    return;
  }
  if (step.intent === "click") {
    if (step.target?.name) {
      await clickNamed(page, step.target.name);
      return;
    }
    const control = await resolveControl(page, ctx, state, step.target?.purpose ?? "click-target", "button");
    await click(locate(page, control));
    return;
  }
  if (step.intent === "fill") {
    const control = await resolveControl(page, ctx, state, step.target?.purpose ?? step.target?.name ?? "field", "text");
    await fill(locate(page, control), step.value ?? "");
    return;
  }
  if (step.intent === "add-item") {
    const value = step.item?.value;
    if (typeof value !== "number") throw new DiscoveryGap("add-item needs a numeric value");
    const valueControl = await resolveControl(page, ctx, state, step.fields?.value?.purpose ?? "value-field", "numeric");
    await fill(locate(page, valueControl), String(value));
    if (step.item?.name) {
      const nameControl = await resolveControl(page, ctx, state, step.fields?.name?.purpose ?? "name-field", "text");
      await fill(locate(page, nameControl), step.item.name);
    }
    const submit = await resolveControl(page, ctx, state, step.target?.purpose ?? "submit-add", "submit");
    await click(locate(page, submit));
    return;
  }
  throw new DiscoveryGap(`not an action: ${step.intent}`);
}

async function resolveControl(
  page: Page,
  ctx: RunContext,
  state: RunState,
  purpose: string,
  hint: DiscoverHint,
): Promise<ControlRecord> {
  const cached = state.entry.controls.find((control) => control.purpose === purpose);
  if (cached && (await locate(page, cached).count().catch(() => 0)) > 0) return cached;

  const candidates = await listControls(page);
  let chosen = chooseControl(candidates, purpose, hint);
  if (chosen === "ambiguous" && state.allowModel && ctx.model && ctx.budget?.canSpend()) {
    const ranked = rankCandidates(candidates, purpose, hint).slice(0, 8);
    if (ranked.length && ctx.budget) {
      state.modelCalls += 1;
      const response = await ctx.model.complete({
        kind: "disambiguate",
        purpose,
        candidates: ranked.map((candidate, index) => ({
          index,
          role: candidate.role,
          name: candidate.name,
          inputType: candidate.inputType,
          tag: candidate.tag,
        })),
      });
      ctx.budget.add(response.tokens);
      const index = chosenIndex(response.json, ranked.length);
      const pick = index === null ? undefined : ranked[index];
      if (!pick) throw new DiscoveryGap(`ambiguous control for ${purpose}`);
      chosen = pick;
    }
  }
  if (chosen === "ambiguous" || chosen === "none") {
    throw new DiscoveryGap(chosen === "none" ? `no control for ${purpose}` : `ambiguous control for ${purpose}`);
  }
  return rememberControl(state, purpose, chosen);
}

function rememberControl(state: RunState, purpose: string, candidate: ControlCandidate): ControlRecord {
  if (state.priorPurposes.has(purpose)) state.rediscovered.push(purpose);
  const record = recordFromCandidate(purpose, candidate);
  state.entry.controls = state.entry.controls.filter((control) => control.purpose !== purpose);
  state.entry.controls.push(record);
  state.dirty = true;
  return record;
}

function clauseName(clause: Clause): string {
  return clause[0]!.toUpperCase() + clause.slice(1);
}

function shorten(text: string, max = 90): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}
