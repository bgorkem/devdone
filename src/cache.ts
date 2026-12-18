import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { ControlCandidate } from "./discover.js";
import type { StructuredStep } from "./model.js";

export interface ControlRecord {
  purpose: string;
  role: string;
  label: string;
  name: string;
  inputType: string;
  tag: string;
  listLike: boolean;
  selector: { by: "role"; role: string; name: string };
}

export interface ScenarioRecord {
  pieces: Record<string, StructuredStep>;
}

export interface CacheEntry {
  domHash: string;
  appVersion: string | null;
  controls: ControlRecord[];
}

export const CACHE_VERSION = 2;
export const CAPABILITY_VERSION = 1;

export interface CacheFile {
  version: 1 | 2;
  /** Binding-hint schema. A mismatch drops control maps and keeps parsed steps. */
  capabilityVersion?: number;
  /** Parsed steps, keyed by the criterion text. A DOM change does not drop these. */
  scenarios: Record<string, ScenarioRecord>;
  /** Control maps. Only the hash of the page just seen is kept. */
  entries: CacheEntry[];
}

export function emptyCache(): CacheFile {
  return { version: CACHE_VERSION, capabilityVersion: CAPABILITY_VERSION, scenarios: {}, entries: [] };
}

export function criteriaKey(raw: string): string {
  return createHash("sha256").update(raw).digest("hex");
}

export function pieceKey(clause: string, text: string): string {
  return `${clause}\n${text}`;
}

export function recordFromCandidate(purpose: string, candidate: ControlCandidate): ControlRecord {
  return {
    purpose,
    role: candidate.role,
    label: candidate.name,
    name: candidate.name,
    inputType: candidate.inputType,
    tag: candidate.tag,
    listLike: candidate.listLike,
    selector: { by: "role", role: candidate.role, name: candidate.name },
  };
}

export async function loadCache(file: string): Promise<CacheFile> {
  let raw: string;
  try {
    raw = await readFile(file, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return emptyCache();
    throw err;
  }
  const parsed = JSON.parse(raw) as {
    version?: number;
    capabilityVersion?: number;
    scenarios?: CacheFile["scenarios"];
    entries?: Array<CacheEntry & { scenarios?: CacheFile["scenarios"] }>;
  };
  if ((parsed.version !== 1 && parsed.version !== 2) || !Array.isArray(parsed.entries)) {
    throw new Error(`cache file ${file} is not a supported DevDone cache`);
  }
  const scenarios: CacheFile["scenarios"] = { ...(parsed.scenarios ?? {}) };
  const staleHints = parsed.version !== 2 || parsed.capabilityVersion !== CAPABILITY_VERSION;
  const entries = parsed.entries.map((entry) => {
    for (const [key, scenario] of Object.entries(entry.scenarios ?? {})) {
      if (!scenarios[key]) scenarios[key] = scenario;
    }
    return {
      domHash: entry.domHash,
      appVersion: entry.appVersion ?? null,
      // Version 1 maps and older capability schemas are hints only after a live rebind.
      controls: staleHints ? [] : Array.isArray(entry.controls) ? entry.controls : [],
    };
  });
  return { version: CACHE_VERSION, capabilityVersion: CAPABILITY_VERSION, scenarios, entries };
}

export async function saveCache(file: string, cache: CacheFile): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const stable: CacheFile = {
    version: CACHE_VERSION,
    capabilityVersion: CAPABILITY_VERSION,
    scenarios: sortScenarios(cache.scenarios ?? {}),
    entries: [...cache.entries]
      .sort((a, b) => a.domHash.localeCompare(b.domHash))
      .map((entry) => ({
        domHash: entry.domHash,
        appVersion: entry.appVersion,
        controls: [...entry.controls].sort((a, b) => a.purpose.localeCompare(b.purpose)),
      })),
  };
  await writeFile(file, JSON.stringify(stable, null, 2) + "\n");
}

function sortScenarios(scenarios: CacheFile["scenarios"]): CacheFile["scenarios"] {
  const out: CacheFile["scenarios"] = {};
  for (const key of Object.keys(scenarios).sort()) {
    const pieces = scenarios[key]?.pieces ?? {};
    const sorted: Record<string, StructuredStep> = {};
    for (const piece of Object.keys(pieces).sort()) {
      const step = pieces[piece];
      if (step) sorted[piece] = step;
    }
    out[key] = { pieces: sorted };
  }
  return out;
}
