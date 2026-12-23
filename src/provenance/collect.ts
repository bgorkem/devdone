import { readdir } from "node:fs/promises";
import path from "node:path";
import type { CriterionResult } from "../types.js";
import type { BuildEvidenceArtifactInput } from "./manifest.js";

/**
 * List proof artifacts in `outDir` for an evidence bundle.
 * Screenshots are linked to `criterionIndex` / `specId` when a result names them.
 * `verdict.md` is omitted: it displays `manifestSha256`, so hashing it would
 * create a circular digest. `verdict.json` is included and must be the final
 * on-disk file; it records provenance without `manifestSha256` for the same reason.
 */
export async function collectProofArtifacts(
  outDir: string,
  results: CriterionResult[],
): Promise<BuildEvidenceArtifactInput[]> {
  const names = await readdir(outDir);
  const artifacts: BuildEvidenceArtifactInput[] = [];
  const claimed = new Set<string>();

  for (const result of results) {
    if (!result.screenshot) continue;
    const relative = path.basename(result.screenshot);
    if (!names.includes(relative) || claimed.has(relative)) continue;
    claimed.add(relative);
    artifacts.push({
      kind: "screenshot",
      path: relative,
      criterionIndex: result.criterion.index,
      ...(result.criterion.specId ? { specId: result.criterion.specId } : {}),
    });
  }

  for (const name of names.filter((entry) => entry.endsWith(".png")).sort()) {
    if (claimed.has(name)) continue;
    claimed.add(name);
    artifacts.push({ kind: "screenshot", path: name });
  }

  for (const name of names.filter((entry) => entry.endsWith(".webm")).sort()) {
    artifacts.push({ kind: "video", path: name });
  }

  if (names.includes("verdict.json")) {
    artifacts.push({ kind: "verdict-json", path: "verdict.json" });
  }

  return artifacts;
}
