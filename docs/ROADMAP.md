# DevDone roadmap

[README](../README.md) · [Agent design](DESIGN.md) · [Scenario guide](../scenarios/README.md) · [Benchmark data](benchmark-v0.2.0.csv)

Can DevDone catch an implementation that looks convincing but fails a written requirement? We want to know when a developer can trust a pass, which mistakes the agent misses and what each improvement costs.

## Starting point

- **0.2.0, Phase 6.** One model reads a raw specification, observes the UI and chooses generic Playwright actions in one conversation. The runner enforces isolation and budgets and records evidence, verdicts, tokens, cost and elapsed time.
- **0.3.0.** Pull requests can supply requirements through a public same-repository issue, a file under `specs/` or inline criteria. See the [Spec Kit demo](https://github.com/bgorkem/devdone-speckit-demo/pull/2).
- **0.3.1.** GitHub stages releases through OIDC. A maintainer approves each publication with npm 2FA. See [release instructions](npm-release.md).

The [original benchmark](benchmark-v0.2.0.md) ran three models once on each of nine builds. GPT-5.4 mini matched 4/9 expected verdict sequences. GPT-5.4 and GPT-5.5 each matched 5/9, yet both identified all six injected defects. A single score hides the difference between detecting a bug, explaining it and recovering to test another requirement. One trial cannot establish consistency.

Keep these results unchanged. Record new experiments separately. The versions below describe intended scope, not release dates. CLI examples for future features are proposals.

## 0.3.x · Security and documentation

- [Protect releases and CI](../SECURITY.md), scan dependencies and source, pin Actions and keep paid verification owner-only.
- Document private reporting, evidence handling, the current demo and the release process.
- Continue [JSDoc coverage for existing modules](https://github.com/bgorkem/devdone/issues/39). Document new public APIs and important helpers where defined.

## Phase 7 · Measure reliability first

Phase 7A targets [0.3.2](../README.md#experiments-and-versions). We reserve 0.4.0 for a larger change, such as support for repeated benchmark runs.

### Prompt experiments

| ID | Objective | How to judge it |
| --- | --- | --- |
| [7A](benchmark-phase-7a.md) | Keep the agent on the intended journey using only natural-language instructions. | Compare defect detection, exact verdicts, skipped attempts and workaround actions against the [0.3.1 baseline](benchmark-v0.3.1.md). |
| 7B | Distinguish starting, completing and retrying an action. Clarify when an unmet prerequisite blocks a later step. | Reduce premature stops without reintroducing retries, manual repairs or unnecessary submissions. |
| 7C | Measure prompt consistency across models and repeated runs. | Repeat the same cases with fresh contexts and compare variation in verdicts, tool actions, cost and duration. |
| 7D | Test whether scoring reflects fulfilment of acceptance criteria. | Rescore saved evidence offline, compare with human judgements and retain the original answer key for comparison. |

For each experiment, archive the prompt text, model IDs, build and spec hashes, costs, timing and evidence. Compare prompts on the same model and models on the same prompt. Keep a fixed reference set when adding harder cases. Report regressions alongside improvements.

### Benchmark infrastructure

1. Repeat identical trials with fresh browser contexts. Proposed commands include `npm run compare -- --repeat 5` and `npm run compare -- --fx --repeat 10`. Show total potential spend before starting and enforce an explicit budget across repeats.
2. Save model, app and spec revisions, trial number, expected outcomes, observed findings and evidence references. Track requests, input, cached and output tokens, estimated cost and elapsed time. Keep operational failures separate from verdicts.
3. Report per-requirement defect detection, false passes on broken checks, false failures on working checks, unclear and omitted checks, and consistency across repeats. Publish counts and denominators. Review whether cited evidence actually supports the verdict.
4. Score recovery independently. A broken Clear button can fail even if the agent manually empties the field and successfully tests addition. A correct count alone cannot prove the right rows remain.

Expand the [current cases](../scenarios/run.mjs) with one controlled change per build.

| App | Deliberate defects |
| --- | --- |
| Cards | Count updates but cards stay visible, wrong book matches |
| Finance Tracker | Total stays unchanged, wrong category, lost state on reload, duplicate entry |
| FX Watchlist | Wrong pair removed, count decreases but row remains |

Keep a working control for each. Add deletion as a separate fixture so the pinned FX baseline stays reproducible. Start with a small repeated comparison before paying for the whole matrix.

## 0.5.0 · Phase 8 · Vary the specification

Hold the app and model fixed. Describe the same deletion journey as prose, a user story, Gherkin, acceptance bullets, a Spec Kit document and an informal issue. Keep the same observable criteria across equivalent variants. Score genuinely underspecified versions against only what they ask for.

Test synonyms, missing navigation instructions, ambiguity, contradictions, multiple checks per line, background text, non-functional claims, scope exclusions, missing features and multilingual descriptions. A scope note such as “undo is out of scope” must not count as a pass. Record when uncertainty is justified. Start with raw text before considering format-specific parsers.

## 0.6.0 · Phase 9 · Vary the application

Begin with isolated static apps and synthetic data. Give each a working build, a negative case and a known defect.

| Order | App | What to verify |
| --- | --- | --- |
| 1 | Shopping basket | Quantities, totals, valid and invalid discounts, removal |
| 2 | Registration | Invalid email, mismatched passwords, required fields, blocked and successful submission |
| 3 | Booking | Dates, conditional choices, navigation back and forth, retained state and confirmation |

Then consider todo editing, Kanban drag and drop, multi-page checkout, visual dashboards and file handling. Compare equivalent content in lists, cards, tables and accessible grids. Keep authentication and live APIs behind a separate safety review.

## 0.7.0 · Phase 10 · Improve the agent from observed failures

Start from the autonomous baseline. Change one variable at a time and rerun the same trials. Compare missed bugs, false passes, unclear results, cost and duration. Publish examples where the change helps or hurts.

Candidates include clearer instructions, [accessible layout support](https://github.com/bgorkem/devdone/issues/38), generic collection inspection, screenshot comparisons, before-and-after evidence, asynchronous waits, recovery, independent requirement tracking and history management. Add deterministic checks only where measured gains justify the complexity.

## 0.8.0–1.0 · Phase 11 · Broader use

- **0.8.0** — Evaluate local servers, Docker Compose, preview deployments, APIs and authenticated sessions. Define network access, credential isolation, disposable data and destructive-action boundaries before enabling them.
- **0.9.0** — Explore Jira, Azure DevOps, Linear, private GitHub sources and multiple specifications. Consider PR comments, HTML evidence, coverage, historical trends and configurable advisory or blocking checks.
- **1.0.0** — Agree on reliability thresholds from repeated trials, publish limitations and stabilise CLI, report and integration contracts before recommending blocking use.

The first public write-up can cover the move from committed plans to autonomous exploration, the scoring discrepancy and the working CI example. Follow-ups should use reproducible comparisons.
