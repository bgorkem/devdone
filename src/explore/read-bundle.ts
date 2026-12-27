import { lstat, readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { checkDirectoryPath } from "../output.js";
import { canonicalJson, sha256Bytes } from "../provenance/hash.js";
import { resolveRegularFileInsideDir } from "../provenance/manifest.js";
import { fileLimits, manifestFor, reconstruct } from "./bundle.js";
import { indexSource } from "./source.js";

/** Independent expectations supplied by the operator, never taken from the bundle. */
export interface Pins {
  source?: string;
  commit?: string;
  digest?: string;
  build?: string;
}

/** Distinguish a missing input directory from a present but invalid bundle. */
export class MissingBundle extends Error {}

/** Enforce the fixed file set, size limits and regular-file checks before parsing any JSON. */
async function artifact(root: string, name: keyof typeof fileLimits) {
  const file = await resolveRegularFileInsideDir(root, name);
  if ((await lstat(file)).size > fileLimits[name]) throw new Error("Artifact too large");
  return readFile(file);
}

/**
 * Verify exact artifact bytes, reconstruct the source links and committed plan,
 * then replay the journal and compare every derived field and ledger row.
 * No provider, browser, Git lookup or write is needed.
 *
 * @returns Independent check states and the recomputed report only on success.
 *   Without a separately supplied manifest digest the bundle remains unanchored.
 */
export async function checkExploration(dir: string, pins: Pins = {}) {
  const root = path.resolve(dir);
  const checks = {
    integrity: "unchecked", consistency: "unchecked", source: "unchecked",
    commit: "unchecked", build: "unchecked", trust: "unanchored",
  };
  let phase: keyof typeof checks = "integrity";
  try {
    await checkDirectoryPath(root);
    const names = await readdir(root).catch(error => {
      if (error.code === "ENOENT") throw new MissingBundle("Exploration directory not found");
      throw error;
    });
    if (names.length !== 3 || names.some(n => !Object.hasOwn(fileLimits, n))) throw new Error();
    const manifest = await artifact(root, "manifest.json");
    const document = await artifact(root, "exploration.json");
    const ledger = await artifact(root, "ledger.jsonl");
    if (!manifest.equals(Buffer.from(manifestFor(document, ledger)))) throw new Error();
    const manifestSha256 = sha256Bytes(manifest);
    checks.integrity = "valid";
    if (pins.digest) {
      phase = "trust";
      if (pins.digest !== manifestSha256) throw new Error();
      checks.trust = "anchored";
    }

    phase = "consistency";
    const raw = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(document));
    if (typeof raw.source !== "string") throw new Error();
    const source = indexSource(Buffer.from(raw.source));
    const { toolSha256, commit } = raw.metadata;
    const replay = reconstruct(source, raw.script, raw.events, { toolSha256, commit }, raw.live);
    // A canonical byte comparison also rejects duplicate keys, unknown fields
    // and altered summaries even when the local file hashes were refreshed.
    if (!document.equals(Buffer.from(canonicalJson(replay.document) + "\n"))
        || !ledger.equals(Buffer.from(replay.ledger))) throw new Error();
    checks.consistency = "valid";
    if (pins.source) {
      phase = "source";
      if (pins.source !== source.sha256) throw new Error();
      checks.source = "matched";
    }
    if (pins.commit) {
      phase = "commit";
      if (pins.commit !== commit) throw new Error();
      checks.commit = "matched";
    }
    const { buildSha256 } = replay.document.metadata;
    if (pins.build) {
      phase = "build";
      if (pins.build !== buildSha256) throw new Error();
      checks.build = "matched";
    }
    return { ok: true, checks, manifestSha256, buildSha256, ...replay.document.report } as const;
  } catch (error) {
    if (error instanceof MissingBundle) throw error;
    checks[phase] = "failed";
    return { ok: false, advisory: true, checks, error: `Exploration ${phase} check failed` } as const;
  }
}
