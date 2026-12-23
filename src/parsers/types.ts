import type { Criterion } from "../types.js";

/** Text to parse, plus an optional source path for metadata. */
export interface ParseInput {
  text: string;
  filePath?: string;
}

/**
 * A requirements format adapter. `detect` returns a 0..1 confidence score.
 * `parse` must emit the canonical Criterion / SourceStep representation.
 */
export interface RequirementParser {
  id: string;
  detect(input: ParseInput): number;
  parse(input: ParseInput): Criterion[];
}
