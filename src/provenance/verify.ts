import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import type {
  EvidenceManifest,
  ProvenanceArtifact,
  ProvenanceArtifactKind,
  SpecProvenance,
  TriageVerdict,
  Verdict,
} from "../types.js";
import { computeManifestDigest, isSha256Hex, sha256File } from "./hash.js";
import {
  normalizeBundleRelativePath,
  ProvenanceError,
  resolveRegularFileInsideDir,
} from "./manifest.js";

const ARTIFACT_KINDS: readonly ProvenanceArtifactKind[] = [
  "screenshot",
  "video",
  "verdict-json",
  "verdict-md",
];
const VERDICTS: readonly Verdict[] = ["pass", "fail", "unmapped", "error"];
const TRIAGE_VERDICTS: readonly TriageVerdict[] = [
  "auto-approvable",
  "human-review-required",
  "blocked",
];
const SPEC_SOURCES: readonly SpecProvenance["source"][] = ["issue", "file", "spec-kit"];
const MANIFEST_KEYS = new Set([
  "schemaVersion",
  "generatedAt",
  "tool",
  "git",
  "spec",
  "artifacts",
  "contextIsolation",
  "verdict",
  "manifestSha256",
]);

export interface VerifyEvidenceBundleOptions {
  manifestFile?: string;
  expectedCommit?: string;
  expectedSpecPath?: string;
  expectedDigest?: string;
}

export interface VerifyEvidenceBundleResult {
  ok: boolean;
  manifest?: EvidenceManifest;
  errors: string[];
  checkedArtifacts: number;
  digestCheck?: { expected: string; actual?: string; matched: boolean };
}

export class BundleUsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BundleUsageError";
  }
}

/**
 * Recompute hashes and schema-check an evidence bundle directory.
 * Missing directory or manifest file throws `BundleUsageError`.
 * Tampering, digest mismatch, and `--commit` / `--spec` mismatches return `ok: false`.
 */
export async function verifyEvidenceBundle(
  dir: string,
  opts: VerifyEvidenceBundleOptions = {},
): Promise<VerifyEvidenceBundleResult> {
  const bundleDir = path.resolve(dir);
  let dirStat;
  try {
    dirStat = await stat(bundleDir);
  } catch {
    throw new BundleUsageError(`Evidence bundle directory not found: ${dir}`);
  }
  if (!dirStat.isDirectory()) {
    throw new BundleUsageError(`Evidence bundle path is not a directory: ${dir}`);
  }

  const manifestFile = opts.manifestFile ?? "evidence.json";
  if (!manifestFile || manifestFile.includes("/") || manifestFile.includes("\\") || manifestFile.includes("..")) {
    throw new BundleUsageError(`Invalid manifest filename "${manifestFile}".`);
  }
  const manifestPath = path.join(bundleDir, manifestFile);
  let raw: string;
  try {
    raw = await readFile(manifestPath, "utf8");
  } catch {
    throw new BundleUsageError(`Evidence manifest not found: ${manifestPath}`);
  }

  const errors: string[] = [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, errors: [`${manifestFile} is not valid JSON.`], checkedArtifacts: 0 };
  }

  const validated = validateManifest(parsed, errors);
  if (!validated) {
    return { ok: false, errors, checkedArtifacts: 0 };
  }

  const { manifestSha256, ...withoutDigest } = validated;
  const recomputed = computeManifestDigest(withoutDigest);
  if (recomputed !== manifestSha256.toLowerCase()) {
    errors.push(
      `manifestSha256 mismatch: recorded ${manifestSha256}, recomputed ${recomputed}.`,
    );
  }

  let checkedArtifacts = 0;
  const seen = new Set<string>();
  for (const artifact of validated.artifacts) {
    let relative: string;
    try {
      relative = normalizeBundleRelativePath(artifact.path);
    } catch (err) {
      errors.push((err as Error).message);
      continue;
    }
    if (relative !== artifact.path) {
      errors.push(`Artifact path "${artifact.path}" is not a normalized POSIX relative path.`);
    }
    if (seen.has(relative)) {
      errors.push(`Duplicate artifact path "${relative}".`);
      continue;
    }
    seen.add(relative);

    const artifactError = await checkArtifact(bundleDir, artifact, relative);
    if (artifactError) errors.push(artifactError);
    else checkedArtifacts += 1;
  }

  if (opts.expectedCommit !== undefined) {
    checkExpectedCommit(validated, opts.expectedCommit, errors);
  }
  if (opts.expectedSpecPath !== undefined) {
    await checkExpectedSpec(validated, opts.expectedSpecPath, errors);
  }

  let digestCheck: VerifyEvidenceBundleResult["digestCheck"];
  if (opts.expectedDigest !== undefined) {
    digestCheck = checkExpectedDigest(validated, opts.expectedDigest, errors);
  }

  return {
    ok: errors.length === 0,
    manifest: validated,
    errors,
    checkedArtifacts,
    ...(digestCheck ? { digestCheck } : {}),
  };
}

export function formatEvidenceSummary(result: VerifyEvidenceBundleResult, dir: string): string {
  const lines: string[] = [];
  lines.push(result.ok ? "Evidence bundle: intact" : "Evidence bundle: FAILED");
  lines.push(`Directory: ${dir}`);
  if (result.manifest) {
    lines.push(`Manifest digest: ${result.manifest.manifestSha256}`);
    if (result.manifest.git?.commitSha) {
      const branch = result.manifest.git.branch ? ` (${result.manifest.git.branch})` : "";
      const dirty = result.manifest.git.dirty ? ", dirty" : "";
      lines.push(`Commit: ${result.manifest.git.commitSha}${branch}${dirty}`);
    }
    lines.push(`Spec sha256: ${result.manifest.spec.sha256}`);
    lines.push(`Verdict: ${result.manifest.verdict.overall}`);
    lines.push(
      `Independent model: ${result.manifest.contextIsolation.independentModel ? "yes" : "no"}`,
    );
  }
  if (result.digestCheck) {
    lines.push(
      result.digestCheck.matched
        ? `Digest: matched ${result.digestCheck.expected}`
        : `Digest: mismatch (expected ${result.digestCheck.expected})`,
    );
  }
  lines.push(`Artifacts checked: ${result.checkedArtifacts}`);
  if (result.errors.length === 0) {
    lines.push("Errors: none");
  } else {
    lines.push("Errors:");
    for (const error of result.errors) lines.push(`  ${error}`);
  }
  return lines.join("\n");
}

function validateManifest(value: unknown, errors: string[]): EvidenceManifest | undefined {
  if (!isRecord(value)) {
    errors.push("Manifest must be a JSON object.");
    return undefined;
  }
  for (const key of Object.keys(value)) {
    if (!MANIFEST_KEYS.has(key)) errors.push(`Unknown manifest field "${key}".`);
  }
  if (value.schemaVersion !== "1") {
    errors.push(`schemaVersion must be "1", got ${JSON.stringify(value.schemaVersion)}.`);
  }
  if (typeof value.generatedAt !== "string" || !value.generatedAt) {
    errors.push("generatedAt must be a non-empty string.");
  }
  if (!isRecord(value.tool) || value.tool.name !== "devdone" || typeof value.tool.version !== "string") {
    errors.push('tool must be { name: "devdone", version: string }.');
  }
  if (value.git !== undefined) validateGit(value.git, errors);
  validateSpec(value.spec, errors);
  if (!Array.isArray(value.artifacts)) {
    errors.push("artifacts must be an array.");
  } else {
    value.artifacts.forEach((artifact, index) => validateArtifact(artifact, index, errors));
  }
  validateContextIsolation(value.contextIsolation, errors);
  validateVerdict(value.verdict, errors);
  if (typeof value.manifestSha256 !== "string" || !isSha256Hex(value.manifestSha256.toLowerCase())) {
    errors.push("manifestSha256 must be a 64-character hex SHA-256 string.");
  }

  if (errors.length > 0) return undefined;
  return value as unknown as EvidenceManifest;
}

function validateGit(value: unknown, errors: string[]): void {
  if (!isRecord(value)) {
    errors.push("git must be an object when present.");
    return;
  }
  if (typeof value.commitSha !== "string" || !/^[0-9a-f]{7,64}$/i.test(value.commitSha)) {
    errors.push("git.commitSha must be a hex commit SHA.");
  }
  if (value.branch !== undefined && (typeof value.branch !== "string" || !value.branch)) {
    errors.push("git.branch must be a non-empty string when present.");
  }
  if (typeof value.dirty !== "boolean") errors.push("git.dirty must be a boolean.");
}

function validateSpec(value: unknown, errors: string[]): void {
  if (!isRecord(value)) {
    errors.push("spec must be an object.");
    return;
  }
  if (!SPEC_SOURCES.includes(value.source as SpecProvenance["source"])) {
    errors.push('spec.source must be "issue", "file", or "spec-kit".');
  }
  if (value.file !== undefined && typeof value.file !== "string") {
    errors.push("spec.file must be a string when present.");
  }
  if (value.format !== undefined && typeof value.format !== "string") {
    errors.push("spec.format must be a string when present.");
  }
  if (typeof value.sha256 !== "string" || !isSha256Hex(value.sha256.toLowerCase())) {
    errors.push("spec.sha256 must be a 64-character hex SHA-256 string.");
  }
  if (!Array.isArray(value.specIds) || value.specIds.some((id) => typeof id !== "string")) {
    errors.push("spec.specIds must be an array of strings.");
  }
}

function validateArtifact(value: unknown, index: number, errors: string[]): void {
  if (!isRecord(value)) {
    errors.push(`artifacts[${index}] must be an object.`);
    return;
  }
  if (!ARTIFACT_KINDS.includes(value.kind as ProvenanceArtifactKind)) {
    errors.push(`artifacts[${index}].kind is invalid.`);
  }
  if (typeof value.path !== "string" || !value.path) {
    errors.push(`artifacts[${index}].path must be a non-empty string.`);
  } else {
    try {
      normalizeBundleRelativePath(value.path);
    } catch (err) {
      errors.push(`artifacts[${index}]: ${(err as Error).message}`);
    }
    if (path.isAbsolute(value.path) || value.path.startsWith("/") || value.path.includes("\\")) {
      errors.push(`artifacts[${index}].path must be a relative POSIX path.`);
    }
  }
  if (typeof value.sha256 !== "string" || !isSha256Hex(value.sha256.toLowerCase())) {
    errors.push(`artifacts[${index}].sha256 must be a 64-character hex SHA-256 string.`);
  }
  if (typeof value.bytes !== "number" || !Number.isInteger(value.bytes) || value.bytes < 0) {
    errors.push(`artifacts[${index}].bytes must be a non-negative integer.`);
  }
  if (
    value.criterionIndex !== undefined &&
    (typeof value.criterionIndex !== "number" || !Number.isInteger(value.criterionIndex))
  ) {
    errors.push(`artifacts[${index}].criterionIndex must be an integer when present.`);
  }
  if (value.specId !== undefined && typeof value.specId !== "string") {
    errors.push(`artifacts[${index}].specId must be a string when present.`);
  }
}

function validateContextIsolation(value: unknown, errors: string[]): void {
  if (!isRecord(value)) {
    errors.push("contextIsolation must be an object.");
    return;
  }
  if (value.mode !== "isolated-verifier") {
    errors.push('contextIsolation.mode must be "isolated-verifier".');
  }
  if (value.verifierModel !== undefined && typeof value.verifierModel !== "string") {
    errors.push("contextIsolation.verifierModel must be a string when present.");
  }
  if (value.builderModel !== undefined && typeof value.builderModel !== "string") {
    errors.push("contextIsolation.builderModel must be a string when present.");
  }
  if (typeof value.independentModel !== "boolean") {
    errors.push("contextIsolation.independentModel must be a boolean.");
  }
  if (!isStringArray(value.inputsExposed)) {
    errors.push("contextIsolation.inputsExposed must be an array of strings.");
  }
  if (!isStringArray(value.excluded)) {
    errors.push("contextIsolation.excluded must be an array of strings.");
  }
}

function validateVerdict(value: unknown, errors: string[]): void {
  if (!isRecord(value)) {
    errors.push("verdict must be an object.");
    return;
  }
  if (!VERDICTS.includes(value.overall as Verdict)) {
    errors.push("verdict.overall must be pass, fail, unmapped, or error.");
  }
  if (value.triage !== undefined && !TRIAGE_VERDICTS.includes(value.triage as TriageVerdict)) {
    errors.push("verdict.triage is invalid.");
  }
  if (typeof value.criteriaCount !== "number" || !Number.isInteger(value.criteriaCount) || value.criteriaCount < 0) {
    errors.push("verdict.criteriaCount must be a non-negative integer.");
  }
  if (typeof value.passedCount !== "number" || !Number.isInteger(value.passedCount) || value.passedCount < 0) {
    errors.push("verdict.passedCount must be a non-negative integer.");
  }
}

async function checkArtifact(
  bundleDir: string,
  artifact: ProvenanceArtifact,
  relative: string,
): Promise<string | undefined> {
  let realFile: string;
  try {
    realFile = await resolveRegularFileInsideDir(bundleDir, relative);
  } catch (err) {
    if (err instanceof ProvenanceError) {
      if (/Could not read/.test(err.message)) return `Missing artifact "${relative}".`;
      return err.message;
    }
    return `Could not resolve artifact "${relative}".`;
  }

  let hashed: { sha256: string; bytes: number };
  try {
    hashed = await sha256File(realFile);
  } catch {
    return `Could not read artifact "${relative}".`;
  }
  if (hashed.bytes !== artifact.bytes) {
    return `Artifact "${relative}" byte length mismatch: recorded ${artifact.bytes}, actual ${hashed.bytes}.`;
  }
  if (hashed.sha256 !== artifact.sha256.toLowerCase()) {
    return `Artifact "${relative}" sha256 mismatch.`;
  }
  return undefined;
}

function checkExpectedCommit(
  manifest: EvidenceManifest,
  expectedCommit: string,
  errors: string[],
): void {
  const expected = expectedCommit.trim();
  if (expected.length < 7) {
    errors.push(`--commit must be at least 7 hex characters, got "${expectedCommit}".`);
    return;
  }
  if (!/^[0-9a-f]+$/i.test(expected)) {
    errors.push(`--commit must be a hex SHA or prefix, got "${expectedCommit}".`);
    return;
  }
  const actual = manifest.git?.commitSha;
  if (!actual) {
    errors.push("Manifest has no git.commitSha to match --commit.");
    return;
  }
  const actualLower = actual.toLowerCase();
  const expectedLower = expected.toLowerCase();
  const matches =
    actualLower === expectedLower ||
    (expectedLower.length >= 7 && actualLower.startsWith(expectedLower));
  if (!matches) {
    errors.push(`Commit mismatch: manifest ${actual}, expected ${expectedCommit}.`);
  }
}

function checkExpectedDigest(
  manifest: EvidenceManifest,
  expectedDigest: string,
  errors: string[],
): { expected: string; actual?: string; matched: boolean } {
  const expected = expectedDigest.trim();
  const actual = manifest.manifestSha256;
  if (!expected || !isSha256Hex(expected.toLowerCase())) {
    errors.push(`--digest must be a 64-character hex SHA-256 string, got "${expectedDigest}".`);
    return { expected, actual, matched: false };
  }
  const matched = actual.toLowerCase() === expected.toLowerCase();
  if (!matched) {
    errors.push(`Digest mismatch: manifest ${actual}, expected ${expectedDigest.trim()}.`);
  }
  return { expected: expected.toLowerCase(), actual, matched };
}

async function checkExpectedSpec(
  manifest: EvidenceManifest,
  expectedSpecPath: string,
  errors: string[],
): Promise<void> {
  try {
    const hashed = await sha256File(expectedSpecPath);
    if (hashed.sha256 !== manifest.spec.sha256.toLowerCase()) {
      errors.push(
        `Spec sha256 mismatch: manifest ${manifest.spec.sha256}, file ${hashed.sha256}.`,
      );
    }
  } catch {
    errors.push(`Could not read --spec path "${expectedSpecPath}".`);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}
