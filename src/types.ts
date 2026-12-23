/** Shared types for DevDone. */

export interface SourceStep {
  id: string;
  line: number;
  clause: "given" | "when" | "then" | "unsupported";
  text: string;
}

/** One acceptance criterion, split into its Given / When / Then clauses. */
export interface Criterion {
  /** 1-based position in the issue. */
  index: number;
  /** Full scenario, including continuation lines. */
  raw: string;
  steps: SourceStep[];
  given: string[];
  when: string[];
  then: string[];
  /** Identifier from the source spec, when the format provides one. */
  specId?: string;
  /** Parser format that produced this criterion, such as `"gwt"`. */
  sourceFormat?: string;
  /** File the criterion was read from, when a path was provided. */
  sourceFile?: string;
}

type Verdict = "pass" | "fail" | "unmapped" | "error";
export type StepResult = SourceStep & { status: Verdict | "blocked"; detail?: string };

export interface CriterionResult {
  criterion: Criterion;
  verdict: Verdict;
  steps: StepResult[];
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
  /** Model calls for the whole run. */
  modelCalls?: number;
  /** Optional diff-triage result. Filled by a later verify integration. */
  triage?: TriageResult;
}

export type TriageVerdict = "auto-approvable" | "human-review-required" | "blocked";

export type TriageFinding = {
  rule: string;
  category: "spec-tampering" | "test-tampering" | "high-risk-path" | "low-risk-only" | "policy";
  severity: "info" | "warn" | "block";
  file?: string;
  reason: string;
};

export type TriageResult = {
  verdict: TriageVerdict;
  findings: TriageFinding[];
  changedFiles: string[];
  specFilesModified: string[];
  testFilesModified: string[];
};

export function overallVerdict(results: CriterionResult[]): Verdict {
  if (results.length === 0) return "error";
  if (results.some((r) => r.verdict === "error")) return "error";
  if (results.some((r) => r.verdict === "fail")) return "fail";
  if (results.some((r) => r.verdict === "unmapped")) return "unmapped";
  if (results.some(({criterion, steps}) =>
    criterion.steps.at(-1)?.clause !== "then" ||
    steps.length !== criterion.steps.length ||
    criterion.steps.some((s, i) => s.clause === "unsupported" || steps[i]?.id !== s.id ||
      steps[i]?.clause !== s.clause || steps[i]?.text !== s.text || steps[i]?.status !== "pass")
  )) return "unmapped";
  return "pass";
}
