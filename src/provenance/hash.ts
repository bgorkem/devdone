import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { EvidenceManifest } from "../types.js";

const SHA256_HEX = /^[0-9a-f]{64}$/;

/** SHA-256 hex digest of bytes or a UTF-8 string. */
export function sha256Bytes(data: Uint8Array | string): string {
  return createHash("sha256").update(data).digest("hex");
}

/** SHA-256 hex digest and byte length of a file. */
export async function sha256File(filePath: string): Promise<{ sha256: string; bytes: number }> {
  const data = await readFile(filePath);
  return { sha256: sha256Bytes(data), bytes: data.byteLength };
}

/**
 * Deterministic JSON serialization: object keys sorted recursively, arrays kept
 * in order, `undefined` object fields omitted. Used so `manifestSha256` is
 * stable across key orderings.
 */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(canonicalize(value));
}

/** SHA-256 of the canonical JSON of a manifest with `manifestSha256` omitted. */
export function computeManifestDigest(
  manifestWithoutDigest: Omit<EvidenceManifest, "manifestSha256">,
): string {
  return sha256Bytes(canonicalJson(manifestWithoutDigest));
}

export function isSha256Hex(value: string): boolean {
  return SHA256_HEX.test(value);
}

function canonicalize(value: unknown): unknown {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((item) => canonicalize(item));
  const input = value as Record<string, unknown>;
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(input).sort()) {
    const nested = input[key];
    if (nested === undefined) continue;
    sorted[key] = canonicalize(nested);
  }
  return sorted;
}
