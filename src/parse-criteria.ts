import type { Criterion } from "./types.js";
import { defaultRegistry } from "./parsers/index.js";

export { splitConjunctions } from "./parsers/gwt.js";

/**
 * Parse acceptance criteria from issue (or markdown file) text.
 *
 * Backwards-compatible entrypoint: existing callers keep passing the source
 * text. Optional `filePath` is recorded on each criterion as `sourceFile`.
 * Format selection is `"auto"` across the built-in parsers.
 */
export function parseCriteria(text: string, filePath?: string): Criterion[] {
  return defaultRegistry.parse({ text, filePath });
}
