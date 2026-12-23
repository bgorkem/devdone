import type { TriageResult } from "../types.js";
import { readPrDiff } from "../github.js";
import { parseUnifiedDiff, readLocalDiff } from "./diff.js";
import { evaluateDiff } from "./evaluate.js";
import { loadPolicy } from "./policy.js";

export interface RunTriageOptions {
  pr?: number;
  base?: string;
  repo?: string;
  policyPath?: string;
  specPath?: string;
  filePath?: string;
  cwd?: string;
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
