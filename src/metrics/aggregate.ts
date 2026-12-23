import { MetricsUsageError } from "./errors.js";
import type {
  MetricsFilters,
  MetricsIsolationSlice,
  MetricsMode,
  MetricsRecord,
  MetricsSummary,
  MetricsTriageBreakdown,
} from "./types.js";

const METRICS_MODES: readonly MetricsMode[] = ["sensor", "gate", "default"];
const RELATIVE_SINCE = /^(\d+)([hd])$/i;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function parseMetricsMode(value: string | undefined): MetricsMode | undefined {
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  if (trimmed === "sensor" || trimmed === "gate" || trimmed === "default") return trimmed;
  throw new MetricsUsageError(
    `--mode must be ${METRICS_MODES.map((mode) => `"${mode}"`).join(", ")}, got "${value}".`,
  );
}

/** Parse `--since` into a UTC cutoff. Relative values are measured from `now`. */
export function parseSince(value: string | undefined, now: Date = new Date()): Date | undefined {
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  if (!trimmed) throw new MetricsUsageError("--since needs a duration or ISO date.");
  const relative = RELATIVE_SINCE.exec(trimmed);
  if (relative) {
    const amount = Number(relative[1]);
    if (!Number.isInteger(amount) || amount <= 0) {
      throw new MetricsUsageError(`--since duration must be a positive whole number, got "${value}".`);
    }
    const unit = relative[2]!.toLowerCase();
    const ms = unit === "h" ? amount * 60 * 60 * 1000 : amount * 24 * 60 * 60 * 1000;
    return new Date(now.getTime() - ms);
  }
  if (ISO_DATE.test(trimmed)) {
    return parseExactUtcDate(trimmed, value);
  }
  const parsed = Date.parse(trimmed);
  if (!Number.isNaN(parsed) && /t/i.test(trimmed)) {
    const datePart = trimmed.slice(0, 10);
    if (ISO_DATE.test(datePart)) parseExactUtcDate(datePart, value);
    return new Date(parsed);
  }
  throw new MetricsUsageError(
    `--since must be a relative duration (7d, 30d, 24h) or an ISO date like 2026-12-01, got "${value}".`,
  );
}

/** Reject calendar strings that Date.parse would normalize, such as 2026-02-30. */
function parseExactUtcDate(datePart: string, original: string): Date {
  const parsed = Date.parse(`${datePart}T00:00:00.000Z`);
  if (Number.isNaN(parsed) || new Date(parsed).toISOString().slice(0, 10) !== datePart) {
    throw new MetricsUsageError(`--since must be a real calendar date, got "${original}".`);
  }
  return new Date(parsed);
}

export function filterMetricsRecords(
  records: MetricsRecord[],
  filters: MetricsFilters = {},
): MetricsRecord[] {
  const cutoff = parseSince(filters.since, filters.now ?? new Date());
  return records.filter((record) => {
    if (filters.mode && record.mode !== filters.mode) return false;
    if (cutoff) {
      const ts = Date.parse(record.timestamp);
      if (Number.isNaN(ts) || ts < cutoff.getTime()) return false;
    }
    return true;
  });
}

export function aggregateMetrics(records: MetricsRecord[], filters: MetricsFilters = {}): MetricsSummary {
  if (filters.mode) parseMetricsMode(filters.mode);
  const filtered = filterMetricsRecords(records, filters);
  const totalRuns = filtered.length;
  const passedRuns = filtered.filter((record) => record.overall === "pass").length;
  return {
    totalRuns,
    passRate: percentage(passedRuns, totalRuns),
    firstPassProofRate: firstPassProofRate(filtered),
    avgSensorRetriesBeforeGatePass: avgSensorRetriesBeforeGatePass(filtered),
    triageBreakdown: triageBreakdown(filtered),
    latencyMs: {
      median: percentile(filtered.map((record) => record.durationMs), 50),
      p95: percentile(filtered.map((record) => record.durationMs), 95),
    },
    modelCalls: {
      median: percentile(filtered.map((record) => record.modelCalls), 50),
      p95: percentile(filtered.map((record) => record.modelCalls), 95),
      total: filtered.reduce((sum, record) => sum + record.modelCalls, 0),
    },
    isolationCompliance: {
      gateRuns: isolationSlice(filtered.filter((record) => record.mode === "gate")),
      runsWithIsolationMetadata: isolationSlice(
        filtered.filter((record) => record.independentModel !== undefined),
      ),
    },
    filters: {
      ...(filters.since ? { since: filters.since } : {}),
      ...(filters.mode ? { mode: filters.mode } : {}),
    },
  };
}

function firstPassProofRate(records: MetricsRecord[]): number {
  const groups = groupByIdentity(records);
  if (groups.size === 0) return 0;
  let firstPass = 0;
  for (const group of groups.values()) {
    const ordered = [...group].sort(byTimestamp);
    if (ordered[0]?.overall === "pass") firstPass += 1;
  }
  return percentage(firstPass, groups.size);
}

/**
 * Average sensor runs per identity before that identity's first gate pass.
 * Returns null when no identity has a sensor run followed by a gate pass.
 */
function avgSensorRetriesBeforeGatePass(records: MetricsRecord[]): number | null {
  const groups = groupByIdentity(records);
  const retries: number[] = [];
  for (const group of groups.values()) {
    const ordered = [...group].sort(byTimestamp);
    const gatePassIndex = ordered.findIndex((record) => record.mode === "gate" && record.overall === "pass");
    if (gatePassIndex < 0) continue;
    const before = ordered.slice(0, gatePassIndex);
    const sensorRuns = before.filter((record) => record.mode === "sensor").length;
    if (sensorRuns === 0) continue;
    retries.push(sensorRuns);
  }
  if (retries.length === 0) return null;
  return retries.reduce((sum, value) => sum + value, 0) / retries.length;
}

function groupByIdentity(records: MetricsRecord[]): Map<string, MetricsRecord[]> {
  const groups = new Map<string, MetricsRecord[]>();
  records.forEach((record, index) => {
    const key = identityKey(record, index);
    const group = groups.get(key);
    if (group) group.push(record);
    else groups.set(key, [record]);
  });
  return groups;
}

function identityKey(record: MetricsRecord, index: number): string {
  if (record.commitSha) return `commit:${record.commitSha}`;
  if (record.pr !== undefined) return `pr:${record.pr}`;
  return `run:${index}:${record.timestamp}`;
}

function triageBreakdown(records: MetricsRecord[]): MetricsTriageBreakdown {
  const withTriage = records.filter((record) => record.triageVerdict);
  const total = withTriage.length;
  const counts = {
    "auto-approvable": 0,
    "human-review-required": 0,
    blocked: 0,
  };
  const ruleCounts = new Map<string, number>();
  for (const record of withTriage) {
    const verdict = record.triageVerdict!;
    counts[verdict] += 1;
    for (const rule of record.triageRules ?? []) {
      ruleCounts.set(rule, (ruleCounts.get(rule) ?? 0) + 1);
    }
  }
  const topRulesTriggered = [...ruleCounts.entries()]
    .map(([rule, count]) => ({ rule, count }))
    .sort((a, b) => b.count - a.count || a.rule.localeCompare(b.rule));
  return {
    "auto-approvable": share(counts["auto-approvable"], total),
    "human-review-required": share(counts["human-review-required"], total),
    blocked: share(counts.blocked, total),
    topRulesTriggered,
  };
}

function isolationSlice(records: MetricsRecord[]): MetricsIsolationSlice {
  const eligibleRecords = records.filter((record) => record.independentModel !== undefined);
  const compliant = eligibleRecords.filter(
    (record) => record.independentModel === true && record.isolationViolation !== true,
  ).length;
  return {
    eligible: eligibleRecords.length,
    compliant,
    percentage: percentage(compliant, eligibleRecords.length),
  };
}

function share(count: number, total: number): { count: number; percentage: number } {
  return { count, percentage: percentage(count, total) };
}

function percentage(count: number, total: number): number {
  if (total === 0) return 0;
  return (count / total) * 100;
}

/** Median uses the average of the two middle values; p95 uses nearest-rank. */
export function percentile(values: number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  if (p === 50) {
    const mid = Math.floor(sorted.length / 2);
    if (sorted.length % 2 === 1) return sorted[mid]!;
    return (sorted[mid - 1]! + sorted[mid]!) / 2;
  }
  const rank = Math.ceil((p / 100) * sorted.length);
  return sorted[Math.min(sorted.length, Math.max(1, rank)) - 1]!;
}

function byTimestamp(a: MetricsRecord, b: MetricsRecord): number {
  return Date.parse(a.timestamp) - Date.parse(b.timestamp);
}
