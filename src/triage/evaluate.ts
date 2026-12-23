import type { TriageFinding, TriageResult, TriageVerdict } from "../types.js";
import { changedPaths, type FileDiff } from "./diff.js";
import { matchesAny, type TriagePolicy } from "./policy.js";

const SKIP_SIGNALS: { rule: string; test: (line: string) => boolean; label: string }[] = [
  { rule: "test-skip", test: (line) => line.includes(".skip(") || /\btest\.skip\b/.test(line), label: ".skip(" },
  { rule: "test-only", test: (line) => line.includes(".only("), label: ".only(" },
  { rule: "test-xit", test: (line) => /\bxit\s*\(/.test(line), label: "xit(" },
  { rule: "test-xdescribe", test: (line) => /\bxdescribe\s*\(/.test(line), label: "xdescribe(" },
];

const LIFECYCLE_SCRIPTS = ["preinstall", "install", "postinstall", "prepare"] as const;

export function evaluateDiff(files: FileDiff[], policy: TriagePolicy): TriageResult {
  const changedFiles = changedPaths(files);
  const findings: TriageFinding[] = [];
  const specFilesModified: string[] = [];
  const testFilesModified: string[] = [];

  if (changedFiles.length === 0) {
    return {
      verdict: "auto-approvable",
      findings: [
        {
          rule: "empty-diff",
          category: "policy",
          severity: "info",
          reason: "No files changed.",
        },
      ],
      changedFiles,
      specFilesModified,
      testFilesModified,
    };
  }

  for (const file of files) {
    const paths = filePaths(file);
    for (const filePath of paths) {
      if (matchesAny(filePath, policy.blockPaths)) {
        findings.push({
          rule: "block-path",
          category: "policy",
          severity: "block",
          file: filePath,
          reason: `Changed file matches a blocked path: ${filePath}`,
        });
      }
      if (matchesAny(filePath, policy.specPaths)) {
        if (!specFilesModified.includes(filePath)) specFilesModified.push(filePath);
        findings.push({
          rule: "spec-path",
          category: "spec-tampering",
          severity: "warn",
          file: filePath,
          reason: `Spec or requirements file changed: ${filePath}`,
        });
      }
      if (matchesAny(filePath, policy.testPaths)) {
        if (!testFilesModified.includes(filePath)) testFilesModified.push(filePath);
        findings.push({
          rule: "test-path",
          category: "test-tampering",
          severity: "warn",
          file: filePath,
          reason: `Test file changed: ${filePath}`,
        });
      }
      if (matchesAny(filePath, policy.highRiskPaths)) {
        findings.push({
          rule: "high-risk-path",
          category: "high-risk-path",
          severity: "warn",
          file: filePath,
          reason: `High-risk path changed: ${filePath}`,
        });
      }
    }

    if (paths.some((filePath) => matchesAny(filePath, policy.testPaths))) {
      findings.push(...inspectTestTampering(file));
    }
    if (isPackageJson(file)) {
      findings.push(...inspectPackageLifecycle(file));
    }
  }

  const blocked = findings.some((finding) => finding.severity === "block");
  const reviewRequired = findings.some(
    (finding) =>
      finding.category === "spec-tampering" ||
      finding.category === "test-tampering" ||
      finding.category === "high-risk-path",
  );

  let verdict: TriageVerdict;
  if (blocked) {
    verdict = "blocked";
  } else if (reviewRequired) {
    verdict = "human-review-required";
  } else if (changedFiles.every((filePath) => matchesAny(filePath, policy.autoApprovePaths))) {
    verdict = "auto-approvable";
    findings.push({
      rule: "low-risk-only",
      category: "low-risk-only",
      severity: "info",
      reason: "Every changed file matches an auto-approve path.",
    });
  } else {
    verdict = policy.defaultVerdict;
    findings.push({
      rule: "default-verdict",
      category: "policy",
      severity: verdict === "blocked" ? "block" : verdict === "auto-approvable" ? "info" : "warn",
      reason: `No fast-path rule matched; using default verdict "${policy.defaultVerdict}".`,
    });
  }

  return { verdict, findings, changedFiles, specFilesModified, testFilesModified };
}

function inspectTestTampering(file: FileDiff): TriageFinding[] {
  const findings: TriageFinding[] = [];
  const filePath = file.path;
  const seen = new Set<string>();

  for (const line of [...file.addedLines, ...file.removedLines]) {
    for (const signal of SKIP_SIGNALS) {
      if (!signal.test(line) || seen.has(signal.rule)) continue;
      seen.add(signal.rule);
      findings.push({
        rule: signal.rule,
        category: "test-tampering",
        severity: "warn",
        file: filePath,
        reason: `Test file ${filePath} contains assertion-weakening signal ${signal.label}`,
      });
    }
  }

  for (const line of file.removedLines) {
    if (!/\b(assert|expect)\b/.test(line)) continue;
    findings.push({
      rule: "removed-assertion",
      category: "test-tampering",
      severity: "warn",
      file: filePath,
      reason: `Test file ${filePath} removed an assertion line containing assert/expect`,
    });
    break;
  }
  return findings;
}

function inspectPackageLifecycle(file: FileDiff): TriageFinding[] {
  const changed = new Set<string>();
  for (const line of [...file.addedLines, ...file.removedLines]) {
    for (const script of LIFECYCLE_SCRIPTS) {
      const pattern = new RegExp(`"${script}"\\s*:`);
      if (pattern.test(line)) changed.add(script);
    }
  }
  if (changed.size === 0) return [];
  const names = LIFECYCLE_SCRIPTS.filter((script) => changed.has(script));
  return [
    {
      rule: "package-lifecycle-script",
      category: "high-risk-path",
      severity: "warn",
      file: file.path,
      reason: `package.json lifecycle script changed: ${names.join(", ")}`,
    },
  ];
}

function isPackageJson(file: FileDiff): boolean {
  return filePaths(file).some((filePath) => filePath === "package.json" || filePath.endsWith("/package.json"));
}

function filePaths(file: FileDiff): string[] {
  const paths = [file.path];
  if (file.oldPath && file.oldPath !== file.path) paths.push(file.oldPath);
  return paths.filter(Boolean);
}
