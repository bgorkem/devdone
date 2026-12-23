import type { Criterion } from "./types.js";
import { defaultRegistry } from "./parsers/index.js";

export { splitConjunctions } from "./parsers/gwt.js";

/**
 * Parse Given/When/Then acceptance criteria from issue (or markdown file) text.
 *
 * Backwards-compatible entrypoint: existing callers keep passing the source
 * text. Optional `filePath` is recorded on each criterion as `sourceFile`.
 */
export function parseCriteria(text: string, filePath?: string): Criterion[] {
  return defaultRegistry.parse({ text, filePath });
}
