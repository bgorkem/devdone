import type {
  EvidenceManifest,
  RunResult,
  TriageFinding,
  TriageResult,
  Verdict,
  VerifyMode,
} from "../types.js";
import { durationMsBetween } from "../mode.js";
import type { MetricsMode, MetricsRecord } from "./types.js";
import { MetricsUsageError } from "./errors.js";

const VERDICTS: readonly Verdict[] = ["pass", "fail", "unmapped", "error"];
const METRICS_MODES: readonly MetricsMode[] = ["sensor", "gate", "default"];
const TRIAGE_VERDICTS = new Set(["auto-approvable", "human-review-required", "blocked"]);

export interface BuildMetricsRecordInput {
  timestamp: string;
  mode?: VerifyMode;
  commitSha?: string;
  branch?: string;
  pr?: number;
  specFormat?: string;
  criteriaCount: number;
  passedCount: number;
  failedCount: number;
  overall: Verdict;
  stoppedEarly?: boolean;
  triage?: TriageResult;
  independentModel?: boolean;
  isolationViolation?: boolean;
  modelCalls: number;
  durationMs: number;
  manifestSha256?: string;
}

/** Unique non-info triage rule names, in first-seen order. */
export function triggeredTriageRules(findings: TriageFinding[] | undefined): string[] {
  if (!findings || findings.length === 0) return [];
  const seen = new Set<string>();
  const rules: string[] = [];
  for (const finding of findings) {
    if (finding.severity === "info") continue;
    if (!finding.rule || seen.has(finding.rule)) continue;
    seen.add(finding.rule);
    rules.push(finding.rule);
  }
  return rules;
}

export function metricsModeFromVerify(mode: VerifyMode | undefined): MetricsMode {
  return mode ?? "default";
}

export function buildMetricsRecord(input: BuildMetricsRecordInput): MetricsRecord {
  const record: MetricsRecord = {
    schemaVersion: "1",
    timestamp: input.timestamp,
    mode: metricsModeFromVerify(input.mode),
    criteriaCount: input.criteriaCount,
    passedCount: input.passedCount,
    failedCount: input.failedCount,
    overall: input.overall,
    modelCalls: input.modelCalls,
    durationMs: input.durationMs,
  };
  if (input.commitSha) record.commitSha = input.commitSha;
  if (input.branch) record.branch = input.branch;
  if (input.pr !== undefined) record.pr = input.pr;
  if (input.specFormat) record.specFormat = input.specFormat;
  if (input.stoppedEarly) record.stoppedEarly = true;
  if (input.triage) {
    record.triageVerdict = input.triage.verdict;
    record.triageFindingsCount = input.triage.findings.length;
    const rules = triggeredTriageRules(input.triage.findings);
    if (rules.length > 0) record.triageRules = rules;
  }
  if (input.independentModel !== undefined) record.independentModel = input.independentModel;
  if (input.isolationViolation) record.isolationViolation = true;
  if (input.manifestSha256) record.manifestSha256 = input.manifestSha256;
  return record;
}

/** Synthesize a metrics record from a proof bundle's `evidence.json` and `verdict.json`. */
export function metricsRecordFromProof(opts: {
  evidence: EvidenceManifest;
  verdict: RunResult & { verdict?: Verdict; overall?: Verdict };
  sourcePath: string;
}): MetricsRecord {
  const { evidence, verdict, sourcePath } = opts;
  const overall = evidence.verdict?.overall ?? verdict.verdict ?? verdict.overall;
  if (!overall || !VERDICTS.includes(overall)) {
    throw new MetricsUsageError(`Proof bundle "${sourcePath}" is missing a valid overall verdict.`);
  }
  const results = Array.isArray(verdict.results) ? verdict.results : [];
  const skippedCount = typeof verdict.skippedCount === "number" ? verdict.skippedCount : 0;
  const passedCount =
    typeof evidence.verdict?.passedCount === "number"
      ? evidence.verdict.passedCount
      : results.filter((result) => result.verdict === "pass").length;
  const executedCount =
    typeof evidence.verdict?.criteriaCount === "number" ? evidence.verdict.criteriaCount : results.length;
  const criteriaCount = executedCount + skippedCount;
  const failedCount =
    results.length > 0
      ? results.filter((result) => result.verdict !== "pass").length
      : Math.max(0, executedCount - passedCount);
  const timestamp = evidence.generatedAt || verdict.finishedAt;
  if (!timestamp || Number.isNaN(Date.parse(timestamp))) {
    throw new MetricsUsageError(`Proof bundle "${sourcePath}" is missing a valid timestamp.`);
  }
  const durationMs =
    verdict.startedAt && verdict.finishedAt ? durationMsBetween(verdict.startedAt, verdict.finishedAt) : 0;
  const mode = verdict.mode === "sensor" || verdict.mode === "gate" ? verdict.mode : undefined;
  return buildMetricsRecord({
    timestamp,
    mode,
    commitSha: evidence.git?.commitSha,
    branch: evidence.git?.branch,
    pr: typeof verdict.pr === "number" ? verdict.pr : undefined,
    specFormat: evidence.spec?.format,
    criteriaCount,
    passedCount,
    failedCount,
    overall,
    stoppedEarly: verdict.stoppedEarly === true,
    triage: verdict.triage,
    independentModel: evidence.contextIsolation?.independentModel,
    isolationViolation: verdict.provenance?.isolationViolation === true,
    modelCalls: typeof verdict.modelCalls === "number" ? verdict.modelCalls : 0,
    durationMs,
    manifestSha256: evidence.manifestSha256,
  });
}

export function parseMetricsRecord(value: unknown, source: string): MetricsRecord {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new MetricsUsageError(`Invalid metrics record in ${source}: expected a JSON object.`);
  }
  const raw = value as Record<string, unknown>;
  if (raw.schemaVersion !== "1") {
    throw new MetricsUsageError(
      `Invalid metrics record in ${source}: schemaVersion must be "1", got ${JSON.stringify(raw.schemaVersion)}.`,
    );
  }
  if (typeof raw.timestamp !== "string" || Number.isNaN(Date.parse(raw.timestamp))) {
    throw new MetricsUsageError(`Invalid metrics record in ${source}: timestamp must be an ISO-8601 string.`);
  }
  if (typeof raw.mode !== "string" || !METRICS_MODES.includes(raw.mode as MetricsMode)) {
    throw new MetricsUsageError(
      `Invalid metrics record in ${source}: mode must be "sensor", "gate", or "default".`,
    );
  }
  if (typeof raw.overall !== "string" || !VERDICTS.includes(raw.overall as Verdict)) {
    throw new MetricsUsageError(`Invalid metrics record in ${source}: overall must be a verdict.`);
  }
  const record: MetricsRecord = {
    schemaVersion: "1",
    timestamp: raw.timestamp,
    mode: raw.mode as MetricsMode,
    criteriaCount: requireNonNegativeInt(raw.criteriaCount, "criteriaCount", source),
    passedCount: requireNonNegativeInt(raw.passedCount, "passedCount", source),
    failedCount: requireNonNegativeInt(raw.failedCount, "failedCount", source),
    overall: raw.overall as Verdict,
    modelCalls: requireNonNegativeInt(raw.modelCalls, "modelCalls", source),
    durationMs: requireNonNegativeNumber(raw.durationMs, "durationMs", source),
  };
  if (raw.commitSha !== undefined) record.commitSha = requireString(raw.commitSha, "commitSha", source);
  if (raw.branch !== undefined) record.branch = requireString(raw.branch, "branch", source);
  if (raw.pr !== undefined) record.pr = requirePositiveInt(raw.pr, "pr", source);
  if (raw.specFormat !== undefined) record.specFormat = requireString(raw.specFormat, "specFormat", source);
  if (raw.stoppedEarly !== undefined) record.stoppedEarly = requireBoolean(raw.stoppedEarly, "stoppedEarly", source);
  if (raw.triageVerdict !== undefined) {
    if (typeof raw.triageVerdict !== "string" || !TRIAGE_VERDICTS.has(raw.triageVerdict)) {
      throw new MetricsUsageError(`Invalid metrics record in ${source}: triageVerdict is not recognized.`);
    }
    record.triageVerdict = raw.triageVerdict as MetricsRecord["triageVerdict"];
  }
  if (raw.triageFindingsCount !== undefined) {
    record.triageFindingsCount = requireNonNegativeInt(raw.triageFindingsCount, "triageFindingsCount", source);
  }
  if (raw.triageRules !== undefined) {
    if (!Array.isArray(raw.triageRules) || raw.triageRules.some((rule) => typeof rule !== "string")) {
      throw new MetricsUsageError(`Invalid metrics record in ${source}: triageRules must be an array of strings.`);
    }
    record.triageRules = raw.triageRules as string[];
  }
  if (raw.independentModel !== undefined) {
    record.independentModel = requireBoolean(raw.independentModel, "independentModel", source);
  }
  if (raw.isolationViolation !== undefined) {
    record.isolationViolation = requireBoolean(raw.isolationViolation, "isolationViolation", source);
  }
  if (raw.manifestSha256 !== undefined) {
    record.manifestSha256 = requireString(raw.manifestSha256, "manifestSha256", source);
  }
  return record;
}

function requireString(value: unknown, field: string, source: string): string {
  if (typeof value !== "string" || !value) {
    throw new MetricsUsageError(`Invalid metrics record in ${source}: ${field} must be a non-empty string.`);
  }
  return value;
}

function requireBoolean(value: unknown, field: string, source: string): boolean {
  if (typeof value !== "boolean") {
    throw new MetricsUsageError(`Invalid metrics record in ${source}: ${field} must be a boolean.`);
  }
  return value;
}

function requireNonNegativeInt(value: unknown, field: string, source: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
    throw new MetricsUsageError(`Invalid metrics record in ${source}: ${field} must be a non-negative integer.`);
  }
  return value;
}

function requirePositiveInt(value: unknown, field: string, source: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value <= 0) {
    throw new MetricsUsageError(`Invalid metrics record in ${source}: ${field} must be a positive integer.`);
  }
  return value;
}

function requireNonNegativeNumber(value: unknown, field: string, source: string): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    throw new MetricsUsageError(`Invalid metrics record in ${source}: ${field} must be a non-negative number.`);
  }
  return value;
}
