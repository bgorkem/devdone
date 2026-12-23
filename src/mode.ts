import { appendFile } from "node:fs/promises";
import type {
  CriterionResult,
  ProvenanceSummary,
  SensorFailingStep,
  SensorFailure,
  SensorFeedback,
  TriageResult,
  Verdict,
  VerifyJsonSummary,
  VerifyMode,
} from "./types.js";

const VERIFY_MODES: readonly VerifyMode[] = ["sensor", "gate"];
const FAILING_STEP_STATUSES = new Set(["fail", "unmapped", "error"]);

export class ModeUsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ModeUsageError";
  }
}

/** Parse `--mode`. Omitted values stay undefined so default verify is unchanged. */
export function parseVerifyMode(value: string | undefined): VerifyMode | undefined {
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  if (trimmed === "sensor" || trimmed === "gate") return trimmed;
  throw new ModeUsageError(
    `--mode must be ${VERIFY_MODES.map((mode) => `"${mode}"`).join(" or ")}, got "${value}".`,
  );
}

/** First step whose status is fail, unmapped, or error. Blocked steps are skipped. */
export function firstFailingStep(result: CriterionResult): SensorFailingStep | undefined {
  const step = result.steps.find((entry) => FAILING_STEP_STATUSES.has(entry.status));
  if (!step) return undefined;
  return {
    id: step.id,
    clause: step.clause,
    text: step.text,
    status: step.status,
    ...(step.detail ? { detail: step.detail } : {}),
  };
}

/** Non-passing criteria, with the first failing step and screenshot path. */
export function collectFailures(results: CriterionResult[]): SensorFailure[] {
  return results
    .filter((result) => result.verdict !== "pass")
    .map((result) => {
      const failingStep = firstFailingStep(result);
      return {
        criterionIndex: result.criterion.index,
        ...(result.criterion.specId ? { specId: result.criterion.specId } : {}),
        verdict: result.verdict,
        raw: result.criterion.raw,
        ...(failingStep ? { failingStep } : {}),
        ...(result.detail ? { detail: result.detail } : {}),
        ...(result.screenshot ? { screenshot: result.screenshot } : {}),
      };
    });
}

export function durationMsBetween(startedAt: string, finishedAt: string): number {
  const started = Date.parse(startedAt);
  const finished = Date.parse(finishedAt);
  if (!Number.isFinite(started) || !Number.isFinite(finished)) return 0;
  return Math.max(0, finished - started);
}

export interface FeedbackCounts {
  passedCount: number;
  criteriaCount: number;
  stoppedEarly: boolean;
  skippedCount: number;
}

export function buildSensorFeedback(opts: {
  overall: Verdict;
  counts: FeedbackCounts;
  modelCalls: number;
  durationMs: number;
  manifestSha256: string;
  results: CriterionResult[];
}): SensorFeedback {
  return {
    schemaVersion: "1",
    mode: "sensor",
    overall: opts.overall,
    proven: opts.overall === "pass",
    passedCount: opts.counts.passedCount,
    criteriaCount: opts.counts.criteriaCount,
    stoppedEarly: opts.counts.stoppedEarly,
    skippedCount: opts.counts.skippedCount,
    modelCalls: opts.modelCalls,
    durationMs: opts.durationMs,
    manifestSha256: opts.manifestSha256,
    failures: collectFailures(opts.results),
  };
}

export function buildVerifyJsonSummary(opts: {
  mode?: VerifyMode;
  overall: Verdict;
  counts: FeedbackCounts;
  modelCalls: number;
  durationMs: number;
  triage?: TriageResult;
  provenance?: ProvenanceSummary;
  manifestSha256: string;
  results: CriterionResult[];
}): VerifyJsonSummary {
  const summary: VerifyJsonSummary = {
    mode: opts.mode ?? null,
    verdict: opts.overall,
    proven: opts.overall === "pass",
    passedCount: opts.counts.passedCount,
    criteriaCount: opts.counts.criteriaCount,
    stoppedEarly: opts.counts.stoppedEarly,
    skippedCount: opts.counts.skippedCount,
    modelCalls: opts.modelCalls,
    durationMs: opts.durationMs,
    triage: opts.triage ?? null,
    provenance: opts.provenance ?? null,
    manifestSha256: opts.manifestSha256,
    failures: collectFailures(opts.results),
  };
  if (opts.mode === "sensor") {
    summary.schemaVersion = "1";
    summary.overall = opts.overall;
  }
  return summary;
}

export function isolationStatusLabel(opts: {
  builderModel?: string;
  independentModel: boolean;
  strictIsolation: boolean;
  isolationViolation: boolean;
}): string {
  if (!opts.builderModel) return "builder model unset";
  if (opts.isolationViolation) return "strict isolation violation";
  if (opts.strictIsolation && opts.independentModel) return "strict isolation passed";
  return opts.independentModel ? "independent" : "not independent";
}

/** Compact Markdown block appended to `GITHUB_STEP_SUMMARY` in gate mode. */
export function formatGateSummary(opts: {
  overall: Verdict;
  passedCount: number;
  criteriaCount: number;
  triageVerdict?: string;
  manifestSha256: string;
  isolationStatus: string;
  stoppedEarly?: boolean;
  skippedCount?: number;
}): string {
  const lines = [
    "## DevDone Gate Summary",
    "",
    `- Overall: ${opts.overall}`,
    `- Criteria: ${opts.passedCount}/${opts.criteriaCount} passed`,
    `- Triage: ${opts.triageVerdict ?? "not run"}`,
    `- Bundle digest: \`${opts.manifestSha256}\``,
    `- Isolation: ${opts.isolationStatus}`,
  ];
  if (opts.stoppedEarly) {
    lines.push(`- Stopped early: yes (${opts.skippedCount ?? 0} skipped)`);
  }
  lines.push("");
  return lines.join("\n");
}

/**
 * Append Markdown to `GITHUB_STEP_SUMMARY` when that path is set and non-empty.
 * Write failures warn on stderr and do not throw.
 */
export async function appendGitHubStepSummary(
  markdown: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<void> {
  const file = env.GITHUB_STEP_SUMMARY?.trim();
  if (!file) return;
  try {
    const body = markdown.endsWith("\n") ? markdown : `${markdown}\n`;
    await appendFile(file, body);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    console.error(`devdone: could not write GITHUB_STEP_SUMMARY: ${detail}`);
  }
}
