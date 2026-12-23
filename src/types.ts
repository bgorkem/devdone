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

export type Verdict = "pass" | "fail" | "unmapped" | "error";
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

/** Dual-mode `verify` operation: Loop 4 sensor feedback, or Loop 5 CI gate. */
export type VerifyMode = "sensor" | "gate";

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
  /** Diff-triage result, present when `verify --triage` ran. */
  triage?: TriageResult;
  /** Compact evidence-bundle summary, present after `verify` writes `evidence.json`. */
  provenance?: ProvenanceSummary;
  /** Present when `verify --mode` was specified. */
  mode?: VerifyMode;
  /** True when `--fail-fast` stopped the run before every criterion ran. */
  stoppedEarly?: boolean;
  /** Criteria that were not run because `--fail-fast` stopped the loop. */
  skippedCount?: number;
}

/** First failing, unmapped, or error step recorded in sensor / JSON feedback. */
export interface SensorFailingStep {
  id: string;
  clause: SourceStep["clause"];
  text: string;
  status: StepResult["status"];
  detail?: string;
}

/** One non-passing criterion in `sensor-feedback.json` or `verify --json`. */
export interface SensorFailure {
  criterionIndex: number;
  specId?: string;
  verdict: Verdict;
  raw: string;
  failingStep?: SensorFailingStep;
  detail?: string;
  screenshot?: string;
}

/** Machine-readable repair feedback written by `verify --mode sensor`. */
export interface SensorFeedback {
  schemaVersion: "1";
  mode: "sensor";
  overall: Verdict;
  proven: boolean;
  passedCount: number;
  criteriaCount: number;
  stoppedEarly: boolean;
  skippedCount: number;
  modelCalls: number;
  durationMs: number;
  manifestSha256: string;
  failures: SensorFailure[];
}

/** Structured stdout object printed by `verify --json`. */
export interface VerifyJsonSummary {
  mode: VerifyMode | null;
  verdict: Verdict;
  proven: boolean;
  passedCount: number;
  criteriaCount: number;
  stoppedEarly: boolean;
  skippedCount: number;
  modelCalls: number;
  durationMs: number;
  triage: TriageResult | null;
  provenance: ProvenanceSummary | null;
  manifestSha256: string;
  failures: SensorFailure[];
  schemaVersion?: "1";
  overall?: Verdict;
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

export type ProvenanceArtifactKind = "screenshot" | "video" | "verdict-json" | "verdict-md";

export interface ProvenanceArtifact {
  kind: ProvenanceArtifactKind;
  path: string;
  sha256: string;
  bytes: number;
  criterionIndex?: number;
  specId?: string;
}

export interface GitProvenance {
  commitSha: string;
  branch?: string;
  dirty: boolean;
}

export interface SpecProvenance {
  source: "issue" | "file" | "spec-kit";
  file?: string;
  format?: string;
  sha256: string;
  specIds: string[];
}

export interface ContextIsolationAttestation {
  mode: "isolated-verifier";
  verifierModel?: string;
  builderModel?: string;
  independentModel: boolean;
  inputsExposed: string[];
  excluded: string[];
}

export interface EvidenceManifest {
  schemaVersion: "1";
  generatedAt: string;
  tool: { name: "devdone"; version: string };
  git?: GitProvenance;
  spec: SpecProvenance;
  artifacts: ProvenanceArtifact[];
  contextIsolation: ContextIsolationAttestation;
  verdict: {
    overall: Verdict;
    triage?: TriageVerdict;
    criteriaCount: number;
    passedCount: number;
  };
  manifestSha256: string;
}

/** Compact provenance summary suitable for `RunResult.provenance`. */
export interface ProvenanceSummary {
  manifestFile: string;
  manifestSha256: string;
  commitSha?: string;
  specSha256: string;
  specIds: string[];
  artifactCount: number;
  independentModel: boolean;
  verifierModel?: string;
  builderModel?: string;
  /** True when `verify --strict-isolation` was requested. */
  strictIsolation?: boolean;
  /** True when strict isolation was requested and the models are not independent. */
  isolationViolation?: boolean;
}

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
