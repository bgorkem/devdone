import type { TriageResult } from "../types.js";
import { readPrDiff } from "../github.js";
import { parseUnifiedDiff, readLocalDiff } from "./diff.js";
import { evaluateDiff } from "./evaluate.js";
import { loadPolicy } from "./policy.js";

/** Local git base used when `verify --triage` has neither `--pr` nor `--base`. */
export const DEFAULT_TRIAGE_BASE = "main";

export interface RunTriageOptions {
  pr?: number;
  base?: string;
  repo?: string;
  policyPath?: string;
  specPath?: string;
  filePath?: string;
  cwd?: string;
}

export interface RunVerifyTriageOptions extends RunTriageOptions {
  /** True when `--base` was passed on the CLI. */
  baseExplicit?: boolean;
}

export async function runTriage(opts: RunTriageOptions): Promise<TriageResult> {
  const extraSpecPaths = [opts.specPath, opts.filePath].filter((value): value is string => Boolean(value));
  const policy = await loadPolicy({
    policyPath: opts.policyPath,
    cwd: opts.cwd,
    extraSpecPaths,
  });
  const diffText =
    opts.pr !== undefined ? await readPrDiff(opts.pr, opts.repo) : await readLocalDiff(opts.base ?? "", opts.cwd);
  return evaluateDiff(parseUnifiedDiff(diffText), policy);
}

/**
 * Diff triage for `verify --triage`.
 * `--pr` without an explicit `--base` reads the pull-request diff.
 * Otherwise the local `git diff <base>...HEAD` is used, defaulting to `main`.
 */
export async function runTriageForVerify(opts: RunVerifyTriageOptions): Promise<TriageResult> {
  const usePrDiff = opts.pr !== undefined && !opts.baseExplicit;
  return runTriage({
    pr: usePrDiff ? opts.pr : undefined,
    base: usePrDiff ? undefined : (opts.base ?? DEFAULT_TRIAGE_BASE),
    repo: opts.repo,
    policyPath: opts.policyPath,
    specPath: opts.specPath,
    filePath: opts.filePath,
    cwd: opts.cwd,
  });
}

/**
 * A failed, unmapped, or errored verification cannot stay auto-approvable.
 * Diff findings are preserved; a block finding records the elevation.
 */
export function gateTriageWithVerification(triage: TriageResult, verificationVerdict: string): TriageResult {
  if (verificationVerdict === "pass" || triage.verdict !== "auto-approvable") return triage;
  return {
    ...triage,
    verdict: "blocked",
    findings: [
      ...triage.findings,
      {
        rule: "verification-not-proven",
        category: "policy",
        severity: "block",
        reason: `Verification verdict is "${verificationVerdict}", so this change cannot be auto-approved.`,
      },
    ],
  };
}

/**
 * `--strict-isolation` cannot leave an auto-approvable triage when the verifier
 * model matches the builder model. Existing blocked / review verdicts stay.
 */
export function gateTriageWithIsolation(
  triage: TriageResult,
  independentModel: boolean,
  strictIsolation: boolean,
): TriageResult {
  if (!strictIsolation || independentModel) return triage;
  const finding = {
    rule: "strict-isolation",
    category: "policy" as const,
    severity: "warn" as const,
    reason: "Verifier model matches builder model; --strict-isolation prevents auto-approval.",
  };
  return {
    ...triage,
    verdict: triage.verdict === "auto-approvable" ? "human-review-required" : triage.verdict,
    findings: [...triage.findings, finding],
  };
}

export function formatTriageSummary(result: TriageResult): string {
  const lines = [
    `Triage: ${result.verdict}`,
    `Changed files: ${result.changedFiles.length}`,
  ];
  for (const file of result.changedFiles) lines.push(`  ${file}`);
  if (result.specFilesModified.length) {
    lines.push(`Spec files modified: ${result.specFilesModified.join(", ")}`);
  }
  if (result.testFilesModified.length) {
    lines.push(`Test files modified: ${result.testFilesModified.join(", ")}`);
  }
  if (result.findings.length === 0) {
    lines.push("Findings: none");
  } else {
    lines.push("Findings:");
    for (const finding of result.findings) {
      const file = finding.file ? ` ${finding.file}` : "";
      lines.push(`  [${finding.severity}] ${finding.category}/${finding.rule}${file}: ${finding.reason}`);
    }
  }
  return lines.join("\n");
}
