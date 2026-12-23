import { earsParser } from "./ears.js";
import { gwtParser } from "./gwt.js";
import { ParserRegistry } from "./registry.js";

export type { ParseInput, RequirementParser } from "./types.js";
export { ParserRegistry } from "./registry.js";
export { gwtParser, parseGwt, splitConjunctions } from "./gwt.js";
export { earsParser, parseEars } from "./ears.js";

/** Registry with the built-in parsers for this release. */
export function createDefaultRegistry(): ParserRegistry {
  return new ParserRegistry().register(gwtParser).register(earsParser);
}

export const defaultRegistry = createDefaultRegistry();
