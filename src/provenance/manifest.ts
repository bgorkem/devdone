import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type {
  ContextIsolationAttestation,
  EvidenceManifest,
  GitProvenance,
  ProvenanceArtifact,
  ProvenanceArtifactKind,
  ProvenanceSummary,
  SpecProvenance,
  TriageVerdict,
  Verdict,
} from "../types.js";
import { computeManifestDigest, sha256Bytes, sha256File } from "./hash.js";
import { readGitProvenance } from "./git.js";

const ARTIFACT_KINDS: readonly ProvenanceArtifactKind[] = [
  "screenshot",
  "video",
  "verdict-json",
  "verdict-md",
];

export class ProvenanceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ProvenanceError";
  }
}

export interface BuildEvidenceArtifactInput {
  kind: ProvenanceArtifactKind;
  path: string;
  criterionIndex?: number;
  specId?: string;
}

export interface BuildEvidenceManifestInput {
  outDir: string;
  specText: string;
  spec: {
    source: SpecProvenance["source"];
    file?: string;
    format?: string;
    specIds: string[];
  };
  artifacts: BuildEvidenceArtifactInput[];
  contextIsolation: {
    mode?: "isolated-verifier";
    verifierModel?: string;
    builderModel?: string;
    inputsExposed: string[];
    excluded: string[];
  };
  verdict: {
    overall: Verdict;
    triage?: TriageVerdict;
    criteriaCount: number;
    passedCount: number;
  };
  git?: GitProvenance;
  cwd?: string;
  generatedAt?: string;
  manifestFile?: string;
}

/**
 * True when the builder model is unset or clearly different from the verifier.
 * Names are compared after trimming, lowercasing, and stripping a provider prefix
 * so `openai/gpt-4o` and `gpt-4o` count as the same model.
 */
export function areModelsIndependent(verifierModel?: string, builderModel?: string): boolean {
  const builder = normalizeModelName(builderModel);
  if (!builder) return true;
  const verifier = normalizeModelName(verifierModel);
  if (!verifier) return true;
  return verifier !== builder;
}

export function normalizeModelName(name: string | undefined): string | undefined {
  if (name === undefined) return undefined;
  const collapsed = name.trim().toLowerCase().replace(/\s+/g, " ");
  if (!collapsed) return undefined;
  const slash = collapsed.lastIndexOf("/");
  const bare = slash >= 0 ? collapsed.slice(slash + 1).trim() : collapsed;
  return bare || undefined;
}

/**
 * Hash listed artifacts relative to `outDir`, compute spec and manifest digests,
 * and return the evidence manifest plus a compact summary.
 */
export async function buildEvidenceManifest(
  input: BuildEvidenceManifestInput,
): Promise<{ manifest: EvidenceManifest; summary: ProvenanceSummary }> {
  const outDir = path.resolve(input.outDir);
  const artifacts: ProvenanceArtifact[] = [];
  const seen = new Set<string>();

  for (const artifact of input.artifacts) {
    if (!ARTIFACT_KINDS.includes(artifact.kind)) {
      throw new ProvenanceError(`Unknown artifact kind "${String(artifact.kind)}".`);
    }
    const relative = normalizeBundleRelativePath(artifact.path);
    if (seen.has(relative)) {
      throw new ProvenanceError(`Duplicate artifact path "${relative}".`);
    }
    seen.add(relative);
    const absolute = resolveInsideDir(outDir, relative);
    let hashed: { sha256: string; bytes: number };
    try {
      hashed = await sha256File(absolute);
    } catch {
      throw new ProvenanceError(`Could not read artifact "${relative}" in ${outDir}.`);
    }
    artifacts.push({
      kind: artifact.kind,
      path: relative,
      sha256: hashed.sha256,
      bytes: hashed.bytes,
      ...(artifact.criterionIndex !== undefined ? { criterionIndex: artifact.criterionIndex } : {}),
      ...(artifact.specId !== undefined ? { specId: artifact.specId } : {}),
    });
  }

  const git = input.git ?? readGitProvenance(input.cwd);
  const spec: SpecProvenance = {
    source: input.spec.source,
    sha256: sha256Bytes(input.specText),
    specIds: [...input.spec.specIds],
    ...(input.spec.file !== undefined ? { file: input.spec.file } : {}),
    ...(input.spec.format !== undefined ? { format: input.spec.format } : {}),
  };

  const contextIsolation: ContextIsolationAttestation = {
    mode: "isolated-verifier",
    independentModel: areModelsIndependent(
      input.contextIsolation.verifierModel,
      input.contextIsolation.builderModel,
    ),
    inputsExposed: [...input.contextIsolation.inputsExposed],
    excluded: [...input.contextIsolation.excluded],
    ...(input.contextIsolation.verifierModel !== undefined
      ? { verifierModel: input.contextIsolation.verifierModel }
      : {}),
    ...(input.contextIsolation.builderModel !== undefined
      ? { builderModel: input.contextIsolation.builderModel }
      : {}),
  };

  const withoutDigest: Omit<EvidenceManifest, "manifestSha256"> = {
    schemaVersion: "1",
    generatedAt: input.generatedAt ?? new Date().toISOString(),
    tool: { name: "devdone", version: await readToolVersion() },
    ...(git ? { git } : {}),
    spec,
    artifacts,
    contextIsolation,
    verdict: {
      overall: input.verdict.overall,
      criteriaCount: input.verdict.criteriaCount,
      passedCount: input.verdict.passedCount,
      ...(input.verdict.triage !== undefined ? { triage: input.verdict.triage } : {}),
    },
  };

  const manifestSha256 = computeManifestDigest(withoutDigest);
  const manifest: EvidenceManifest = { ...withoutDigest, manifestSha256 };
  const manifestFile = input.manifestFile ?? "evidence.json";
  const summary: ProvenanceSummary = {
    manifestFile,
    manifestSha256,
    specSha256: spec.sha256,
    specIds: [...spec.specIds],
    artifactCount: artifacts.length,
    independentModel: contextIsolation.independentModel,
    ...(git?.commitSha ? { commitSha: git.commitSha } : {}),
    ...(contextIsolation.verifierModel !== undefined
      ? { verifierModel: contextIsolation.verifierModel }
      : {}),
    ...(contextIsolation.builderModel !== undefined
      ? { builderModel: contextIsolation.builderModel }
      : {}),
  };
  return { manifest, summary };
}

/** Write pretty-printed evidence JSON to `path.join(outDir, filename)`. */
export async function writeEvidenceManifest(
  outDir: string,
  manifest: EvidenceManifest,
  filename = "evidence.json",
): Promise<string> {
  if (!filename || filename.includes("/") || filename.includes("\\") || filename.includes("..")) {
    throw new ProvenanceError(`Invalid manifest filename "${filename}".`);
  }
  await mkdir(outDir, { recursive: true });
  const filePath = path.join(outDir, filename);
  await writeFile(filePath, JSON.stringify(manifest, null, 2) + "\n");
  return filePath;
}

/** Normalize a bundle-relative path to POSIX `/` and reject traversal or absolute paths. */
export function normalizeBundleRelativePath(inputPath: string): string {
  if (!inputPath || inputPath.includes("\0")) {
    throw new ProvenanceError("Artifact path is empty or invalid.");
  }
  if (path.isAbsolute(inputPath) || inputPath.startsWith("/") || /^[a-zA-Z]:[\\/]/.test(inputPath)) {
    throw new ProvenanceError(`Artifact path must be relative, got "${inputPath}".`);
  }
  const posix = inputPath.replace(/\\/g, "/");
  const parts = posix.split("/").filter((part) => part.length > 0 && part !== ".");
  if (parts.length === 0) {
    throw new ProvenanceError(`Artifact path is empty or invalid: "${inputPath}".`);
  }
  if (parts.some((part) => part === "..")) {
    throw new ProvenanceError(`Artifact path escapes the bundle directory: "${inputPath}".`);
  }
  return parts.join("/");
}

export function resolveInsideDir(rootDir: string, relativePosix: string): string {
  const root = path.resolve(rootDir);
  const absolute = path.resolve(root, ...relativePosix.split("/"));
  const relative = path.relative(root, absolute);
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new ProvenanceError(`Path "${relativePosix}" resolves outside ${rootDir}.`);
  }
  return absolute;
}

async function readToolVersion(): Promise<string> {
  const pkgPath = fileURLToPath(new URL("../../package.json", import.meta.url));
  const raw = await readFile(pkgPath, "utf8");
  const pkg = JSON.parse(raw) as { version?: unknown };
  if (typeof pkg.version !== "string" || !pkg.version) {
    throw new ProvenanceError("package.json is missing a version.");
  }
  return pkg.version;
}
