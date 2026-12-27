import { evaluate } from "./evaluate.js";
import { quietMs, windowMs, type Event } from "./journal.js";
import { liveUsage, type LiveRecord } from "./live.js";
import type { commitPlan } from "./plan.js";

/** Stable format identifier shared by the advisory document and its manifest. */
export const schema = "devdone.exploration/v1";

/** Evidence comes from a commitment and a closed journal. Live attempts supply usage only. */
export type Report = ReturnType<typeof summarize>;

/**
 * Recompute claim counts, evidence links and source gaps from a single run.
 * A completed execution may contain contradictions or unverified claims.
 * Coverage describes cited bytes and cannot establish semantic completeness.
 */
export function summarize(commitment: ReturnType<typeof commitPlan>, events: Event[], live?: LiveRecord) {
  const { contract, spans, uncovered } = commitment;
  const { facts, claims, stop } = evaluate(contract, events);
  if (!stop) throw new Error("Incomplete journal");
  const reads = new Map(contract.plan.stages.flatMap(stage => stage.reads.map(read => [read.id, read] as const)));
  const counts = { supported: 0, contradicted: 0, unverified: 0, error: 0 };
  const findings = claims.map(claim => {
    counts[claim.disposition]++;
    return { ...claim, sources: spans.filter(s => s.claim === claim.id) };
  });
  return {
    advisory: true,
    execution: stop.reason === "error" ? "error" : "completed",
    stopReason: stop.reason,
    detail: stop.detail,
    inventoryStatus: uncovered.length ? "partial" : "fully-cited",
    unresolved: uncovered,
    counts, findings,
    facts: facts.map(fact => {
      const { expected, kind } = reads.get(fact.id)!;
      return { ...fact, kind, expected };
    }),
    limits: { actions: 12, proposals: 24, windowMs, quietMs },
    usage: { actions: events.filter(e => e.payload.type === "intent").length,
      ...(live ? liveUsage(live) : { requests: 0, tokens: 0 }) },
  };
}

/** Render only recomputed results. Keep operational status separate from individual findings. */
export function renderReport(report: Report) {
  const lines = [`Advisory exploration (${report.execution}, ${report.stopReason})`];
  for (const finding of report.findings) {
    lines.push(`${finding.id}: ${finding.disposition}`);
    for (const id of finding.mandatory) {
      const fact = report.facts.find(f => f.id === id)!;
      const detail = fact.reason ?? `expected ${JSON.stringify(fact.expected)}, observed ${JSON.stringify(fact.actual)}`;
      lines.push(`  ${id} (${fact.kind}): ${fact.disposition} — ${detail}`);
    }
  }
  lines.push(`Uncovered source ranges: ${report.unresolved.length}`);
  const usage = report.usage;
  if ("chargedTokens" in usage) {
    lines.push(`Provider: ${usage.requests} requests, ${usage.tokens} reported tokens, ${usage.unknownUsage} unknown`,
      `Budget: ${usage.chargedTokens} tokens charged, estimated limit used $${(usage.estimatedMaxMicroUsd / 1e6).toFixed(6)}`);
  }
  return lines.join("\n");
}
