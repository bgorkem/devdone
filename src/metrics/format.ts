import type { MetricsSummary } from "./types.js";

export function formatMetricsReport(summary: MetricsSummary): string {
  const lines: string[] = ["DevDone factory metrics", ""];
  const filterBits: string[] = [];
  if (summary.filters.since) filterBits.push(`since ${summary.filters.since}`);
  if (summary.filters.mode) filterBits.push(`mode ${summary.filters.mode}`);
  if (filterBits.length > 0) lines.push(`Filters: ${filterBits.join(", ")}`, "");

  if (summary.totalRuns === 0) {
    lines.push("No metrics records matched the given filters.");
    lines.push("");
  }

  lines.push(`Runs: ${summary.totalRuns}`);
  lines.push(`Pass rate: ${formatPercent(summary.passRate)}`);
  lines.push(`First-pass proof rate: ${formatPercent(summary.firstPassProofRate)}`);
  lines.push(
    `Avg sensor retries before gate pass: ${
      summary.avgSensorRetriesBeforeGatePass === null
        ? "n/a"
        : formatNumber(summary.avgSensorRetriesBeforeGatePass)
    }`,
  );
  lines.push("");
  lines.push("Triage:");
  lines.push(
    `  auto-approvable: ${summary.triageBreakdown["auto-approvable"].count} (${formatPercent(summary.triageBreakdown["auto-approvable"].percentage)})`,
  );
  lines.push(
    `  human-review-required: ${summary.triageBreakdown["human-review-required"].count} (${formatPercent(summary.triageBreakdown["human-review-required"].percentage)})`,
  );
  lines.push(
    `  blocked: ${summary.triageBreakdown.blocked.count} (${formatPercent(summary.triageBreakdown.blocked.percentage)})`,
  );
  if (summary.triageBreakdown.topRulesTriggered.length === 0) {
    lines.push("  top rules: none");
  } else {
    lines.push("  top rules:");
    for (const entry of summary.triageBreakdown.topRulesTriggered) {
      lines.push(`    ${entry.rule}: ${entry.count}`);
    }
  }
  lines.push("");
  lines.push(
    `Latency ms: median ${formatNullable(summary.latencyMs.median)}, p95 ${formatNullable(summary.latencyMs.p95)}`,
  );
  lines.push(
    `Model calls: median ${formatNullable(summary.modelCalls.median)}, p95 ${formatNullable(summary.modelCalls.p95)}, total ${summary.modelCalls.total}`,
  );
  lines.push("");
  lines.push("Isolation compliance:");
  lines.push(
    `  gate runs: ${summary.isolationCompliance.gateRuns.compliant}/${summary.isolationCompliance.gateRuns.eligible} (${formatPercent(summary.isolationCompliance.gateRuns.percentage)})`,
  );
  lines.push(
    `  runs with isolation metadata: ${summary.isolationCompliance.runsWithIsolationMetadata.compliant}/${summary.isolationCompliance.runsWithIsolationMetadata.eligible} (${formatPercent(summary.isolationCompliance.runsWithIsolationMetadata.percentage)})`,
  );
  lines.push("");
  return lines.join("\n");
}

function formatPercent(value: number): string {
  return `${formatNumber(value)}%`;
}

function formatNumber(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

function formatNullable(value: number | null): string {
  return value === null ? "n/a" : formatNumber(value);
}
