/** Shared types for DevDone. */

/** One acceptance criterion, split into its Given / When / Then clauses. */
export interface Criterion {
  /** 1-based position in the issue. */
  index: number;
  /** The original line, unchanged. */
  raw: string;
  given: string[];
  when: string[];
  then: string[];
}

export type Verdict = "pass" | "fail" | "unmapped" | "error";

/** A browser action or assertion the mapper wants to run. */
export interface PlannedStep {
  clause: "given" | "when" | "then";
  text: string;
  /** Human-readable description of the action, filled in by the mapper. */
  action?: string;
}

export interface CriterionResult {
  criterion: Criterion;
  verdict: Verdict;
  /** Why it failed, or why it could not be mapped. */
  detail?: string;
  /** Screenshot taken after this criterion ran. */
  screenshot?: string;
  /** Model calls made while checking this criterion. */
  modelCalls?: number;
}

export interface RunResult {
  url: string;
  issue?: number;
  pr?: number;
  results: CriterionResult[];
  video?: string;
  startedAt: string;
  finishedAt: string;
  /** Model calls for the whole run. Zero on a full cache hit. */
  modelCalls?: number;
}

export function overallVerdict(results: CriterionResult[]): Verdict {
  if (results.length === 0) return "error";
  if (results.some((r) => r.verdict === "error")) return "error";
  if (results.some((r) => r.verdict === "fail")) return "fail";
  if (results.some((r) => r.verdict === "unmapped")) return "unmapped";
  return "pass";
}
