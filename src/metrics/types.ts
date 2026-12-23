import type { TriageVerdict, Verdict } from "../types.js";

/** Factory run mode recorded in the metrics ledger. `"default"` is verify without `--mode`. */
export type MetricsMode = "sensor" | "gate" | "default";

/** One append-only factory metrics record (`schemaVersion: "1"`). */
export interface MetricsRecord {
  schemaVersion: "1";
  /** ISO-8601 UTC timestamp of the run. */
  timestamp: string;
  mode: MetricsMode;
  commitSha?: string;
  branch?: string;
  pr?: number;
  specFormat?: string;
  criteriaCount: number;
  passedCount: number;
  failedCount: number;
  overall: Verdict;
  stoppedEarly?: boolean;
  triageVerdict?: TriageVerdict;
  triageFindingsCount?: number;
  /** Triggered triage rule names, excluding info-only findings. */
  triageRules?: string[];
  independentModel?: boolean;
  isolationViolation?: boolean;
  modelCalls: number;
  durationMs: number;
  manifestSha256?: string;
}

export interface MetricsFilters {
  /** Relative duration (`7d`, `24h`) or ISO date / timestamp. */
  since?: string;
  mode?: MetricsMode;
  /** Clock used for relative `--since` values. Defaults to now. */
  now?: Date;
}

export interface MetricsCountShare {
  count: number;
  percentage: number;
}

export interface MetricsTriageBreakdown {
  "auto-approvable": MetricsCountShare;
  "human-review-required": MetricsCountShare;
  blocked: MetricsCountShare;
  topRulesTriggered: { rule: string; count: number }[];
}

export interface MetricsIsolationSlice {
  eligible: number;
  compliant: number;
  percentage: number;
}

export interface MetricsIsolationCompliance {
  gateRuns: MetricsIsolationSlice;
  runsWithIsolationMetadata: MetricsIsolationSlice;
}

export interface MetricsSummary {
  totalRuns: number;
  passRate: number;
  firstPassProofRate: number;
  avgSensorRetriesBeforeGatePass: number | null;
  triageBreakdown: MetricsTriageBreakdown;
  latencyMs: { median: number | null; p95: number | null };
  modelCalls: { median: number | null; p95: number | null; total: number };
  isolationCompliance: MetricsIsolationCompliance;
  filters: { since?: string; mode?: MetricsMode };
}
