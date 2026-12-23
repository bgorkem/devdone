import type { Criterion } from "../types.js";
import type { ParseInput, RequirementParser } from "./types.js";

function clampScore(score: number): number {
  if (!Number.isFinite(score)) return 0;
  return Math.min(1, Math.max(0, score));
}

/**
 * Holds requirement parsers and selects one by `"auto"` detection or by id.
 */
export class ParserRegistry {
  private readonly parsers = new Map<string, RequirementParser>();

  register(parser: RequirementParser): this {
    if (!parser.id) throw new Error("A requirement parser must have a non-empty id.");
    if (this.parsers.has(parser.id)) {
      throw new Error(`A requirement parser with id "${parser.id}" is already registered.`);
    }
    this.parsers.set(parser.id, parser);
    return this;
  }

  ids(): string[] {
    return [...this.parsers.keys()];
  }

  /**
   * Resolve `"auto"` to the highest-scoring parser, or look up an explicit id.
   * Throws a clear error when the format is unknown.
   */
  resolve(format: string, input: ParseInput): RequirementParser {
    if (format === "auto") return this.detect(input);
    const parser = this.parsers.get(format);
    if (!parser) {
      const known = this.ids();
      throw new Error(
        `Unknown requirements format "${format}". Registered formats: ${known.length ? known.join(", ") : "(none)"}.`,
      );
    }
    return parser;
  }

  parse(input: ParseInput, format = "auto"): Criterion[] {
    return this.resolve(format, input).parse(input);
  }

  private detect(input: ParseInput): RequirementParser {
    let best: RequirementParser | undefined;
    let bestScore = -1;
    for (const parser of this.parsers.values()) {
      const score = clampScore(parser.detect(input));
      // Equal positive scores prefer the later, more specific adapter so a
      // Spec Kit spec.md is not claimed by the GWT parser that also matches
      // its acceptance scenarios.
      if (score > bestScore || (score === bestScore && score > 0)) {
        best = parser;
        bestScore = score;
      }
    }
    if (!best) throw new Error("No requirement parsers are registered.");
    return best;
  }
}
