import { readFile, stat } from "node:fs/promises";
import path from "node:path";

/** A spec path problem that the CLI can report as a usage error. */
export class SourceError extends Error {}

/**
 * Load the original bytes so each caller can choose its decoding policy.
 *
 * @param input Local file path or Spec Kit directory.
 * @param spec Enable directory lookup for the CLI's spec option.
 * @returns The selected file path and its unmodified contents.
 * @throws SourceError for invalid spec paths. File read errors propagate.
 */
export async function readLocalSource(input: string, spec: boolean) {
  const filePath = spec ? await resolveSpecPath(input) : input;
  return { filePath, bytes: await readFile(filePath) };
}

/** Accept a direct file path or locate the required spec.md file in a directory. */
async function resolveSpecPath(spec: string): Promise<string> {
  let info;
  try {
    info = await stat(spec);
  } catch {
    throw new SourceError(`Could not read --spec path "${spec}".`);
  }
  if (!info.isDirectory()) return spec;
  const specFile = path.join(spec, "spec.md");
  try {
    const specInfo = await stat(specFile);
    if (!specInfo.isFile()) throw new Error("not a file");
  } catch {
    throw new SourceError(`No spec.md found in Spec Kit directory "${spec}".`);
  }
  return specFile;
}
