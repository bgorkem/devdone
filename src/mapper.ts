import type { Criterion, CriterionResult } from "./types.js";
import type { Page } from "playwright";

/**
 * The core loop: turn one Given/When/Then criterion into browser actions and
 * assertions, run them, and return a verdict.
 *
 * TODO(core): write this by hand. Suggested shape:
 *   1. Given  -> set up state (open the page, seed data, choose a filter).
 *   2. When   -> perform the action (click, fill, reload).
 *   3. Then   -> assert what should be visible (text, row count, amount).
 * A rule table from phrases to actions is a good start; an LLM mapper can
 * come later behind the same interface.
 *
 * Until then every criterion is reported as "unmapped", so DevDone never
 * claims "proven" without actually checking anything.
 */
export interface StepMapper {
  readonly name: string;
  run(page: Page, criterion: Criterion): Promise<CriterionResult>;
}

export const stubMapper: StepMapper = {
  name: "stub",
  async run(_page, criterion) {
    return {
      criterion,
      verdict: "unmapped",
      detail: "Step mapping is not implemented yet (see src/mapper.ts).",
    };
  },
};
