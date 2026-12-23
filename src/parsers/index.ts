import { gwtParser } from "./gwt.js";
import { ParserRegistry } from "./registry.js";

export type { ParseInput, RequirementParser } from "./types.js";
export { ParserRegistry } from "./registry.js";
export { gwtParser, parseGwt, splitConjunctions } from "./gwt.js";

/** Registry with the built-in parsers for this release. */
export function createDefaultRegistry(): ParserRegistry {
  return new ParserRegistry().register(gwtParser);
}

export const defaultRegistry = createDefaultRegistry();
