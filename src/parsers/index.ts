import { earsParser } from "./ears.js";
import { gwtParser } from "./gwt.js";
import { ParserRegistry } from "./registry.js";
import { specKitParser } from "./spec-kit.js";

export type { ParseInput, RequirementParser } from "./types.js";
export { ParserRegistry } from "./registry.js";
export { gwtParser, parseGwt, splitConjunctions } from "./gwt.js";
export { earsParser, parseEars } from "./ears.js";
export { specKitParser, parseSpecKit } from "./spec-kit.js";

/** Registry with the built-in parsers for this release. */
export function createDefaultRegistry(): ParserRegistry {
  return new ParserRegistry().register(gwtParser).register(earsParser).register(specKitParser);
}

export const defaultRegistry = createDefaultRegistry();
