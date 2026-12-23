import { appendFile, mkdir, readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import type { EvidenceManifest, RunResult, Verdict } from "../types.js";
import { MetricsUsageError } from "./errors.js";
import { metricsRecordFromProof, parseMetricsRecord } from "./record.js";
import type { MetricsRecord } from "./types.js";

const SKIP_DIR_NAMES = new Set([".git", "node_modules"]);

/** Create parent directories as needed and append one newline-terminated JSON line. */
export async function appendMetricsRecord(filePath: string, record: MetricsRecord): Promise<void> {
  const resolved = path.resolve(filePath);
  await mkdir(path.dirname(resolved), { recursive: true });
  await appendFile(resolved, `${JSON.stringify(record)}\n`, "utf8");
}

/**
 * Load metrics from a JSONL file, or synthesize records from proof bundles
 * under a directory (`evidence.json` + sibling `verdict.json`).
 */
export async function loadMetricsRecords(fileOrDir: string): Promise<MetricsRecord[]> {
  if (!fileOrDir || !fileOrDir.trim()) {
    throw new MetricsUsageError("metrics needs a JSONL file or proof directory path.");
  }
  const resolved = path.resolve(fileOrDir);
  let info;
  try {
    info = await stat(resolved);
  } catch {
    throw new MetricsUsageError(`Could not read metrics path "${fileOrDir}".`);
  }
  if (info.isDirectory()) return loadMetricsFromProofDir(resolved, fileOrDir);
  if (info.isFile()) return loadMetricsFromJsonl(resolved, fileOrDir);
  throw new MetricsUsageError(`Metrics path "${fileOrDir}" is not a file or directory.`);
}

async function loadMetricsFromJsonl(filePath: string, displayPath: string): Promise<MetricsRecord[]> {
  let text: string;
  try {
    text = await readFile(filePath, "utf8");
  } catch {
    throw new MetricsUsageError(`Could not read metrics file "${displayPath}".`);
  }
  const records: MetricsRecord[] = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!.trim();
    if (!line) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      throw new MetricsUsageError(`Invalid JSON on line ${i + 1} of "${displayPath}".`);
    }
    records.push(parseMetricsRecord(parsed, `"${displayPath}" line ${i + 1}`));
  }
  return records;
}

async function loadMetricsFromProofDir(dir: string, displayPath: string): Promise<MetricsRecord[]> {
  const evidenceFiles = await findEvidenceManifests(dir);
  const records: MetricsRecord[] = [];
  for (const evidencePath of evidenceFiles) {
    const bundleDir = path.dirname(evidencePath);
    const verdictPath = path.join(bundleDir, "verdict.json");
    let verdictInfo;
    try {
      verdictInfo = await stat(verdictPath);
    } catch {
      continue;
    }
    if (!verdictInfo.isFile()) continue;
    const evidence = await readJsonFile<EvidenceManifest>(evidencePath, displayPath);
    const verdict = await readJsonFile<RunResult & { verdict?: Verdict; overall?: Verdict }>(
      verdictPath,
      displayPath,
    );
    records.push(
      metricsRecordFromProof({
        evidence,
        verdict,
        sourcePath: path.relative(dir, bundleDir) || ".",
      }),
    );
  }
  records.sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
  return records;
}

async function findEvidenceManifests(root: string): Promise<string[]> {
  const found: string[] = [];
  await walk(root, found);
  found.sort();
  return found;
}

async function walk(dir: string, found: string[]): Promise<void> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    throw new MetricsUsageError(`Could not read proof directory "${dir}".`);
  }
  for (const entry of entries) {
    if (entry.name === "evidence.json" && entry.isFile()) {
      found.push(path.join(dir, entry.name));
      continue;
    }
    if (!entry.isDirectory() || SKIP_DIR_NAMES.has(entry.name)) continue;
    await walk(path.join(dir, entry.name), found);
  }
}

async function readJsonFile<T>(filePath: string, displayPath: string): Promise<T> {
  let text: string;
  try {
    text = await readFile(filePath, "utf8");
  } catch {
    throw new MetricsUsageError(`Could not read "${filePath}" while loading "${displayPath}".`);
  }
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new MetricsUsageError(`Invalid JSON in "${filePath}".`);
  }
}
