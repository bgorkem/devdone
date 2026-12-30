# Run the example apps and benchmark

[DevDone setup](../README.md#try-it-locally) · [Phase 7A results](../docs/benchmark-v0.3.1-phase7.md) · [0.3.1 baseline](../docs/benchmark-v0.3.1.md) · [0.2.0 results](../docs/benchmark-v0.2.0.md) · [All 27 recorded runs](../docs/benchmark-v0.2.0.csv)

**Three apps, nine scenarios.** A scenario runs one app build against its written requirements. The comparison runs the two bundled apps and FX Watchlist by default. FX contributes its original build and six copies with one deliberate bug each. All seven FX builds use the same three requirements.

| App and source | Requirements in verdict order | Scenario IDs in JSON and CSV |
| --- | --- | --- |
| [Cards](cards/index.html) | [Search for Emma and restore both books](books.md) · one combined check | `cards` |
| [Finance Tracker](finance-tracker/src/App.tsx) | [Add a Food expense, then reload to check persistence](finance.md) · two checks | `finance` |
| [FX Watchlist](https://github.com/bgorkem/devdone-speckit-demo/blob/82039723011836446a4f7236de4281beca7181d8/src/App.tsx) | [Search, clear filters, add a pair](fx/requirements.md) · three checks | `healthy` is the original FX build. The six other IDs appear below. |

## Compare two models

Complete the [repository setup](../README.md#try-it-locally). **This command spends provider credit immediately.** The [comparison script](compare.mjs) runs GPT-5.4 and GPT-5.5 with the same selected builds, using standard OpenAI pricing. Export `DEVDONE_MODEL_API_KEY` securely and use the default OpenAI API root. The comparison supplies model names and rates. It requires an explicit per-model cents budget.

```sh
export DEVDONE_EXPLORE_MAX_CENTS=450
export DEVDONE_MODEL_BUDGET_TOKENS=600000
# Choose one command
npm run compare                         # 18 trials
npm run compare -- --fx                 # 14 trials
npm run compare -- --cards              # 2 trials
npm run compare -- --finance-tracker    # 2 trials
```

The [runner](run.mjs) receives an equal share of each model’s budget for each selected case, rounded down to whole cents. At 450 cents per model the full comparison allows 50 cents per case and an estimated $9 combined. Selecting one app with one case gives it the full 450 cents per model. The token cap applies per case. Provider billing can differ. See [pricing and usage](../docs/benchmark-v0.2.0.md#usage-and-pricing).

Each suite updates a timestamped `devdone-comparison-*.json` in the repository root. It omits local report paths. The terminal lists private evidence directories. Use `npm run --silent compare -- --fx --json` for JSON on standard output.

Missing or conflicting verdicts on one spec line count as unclear. Exit 2 signals a mismatch or an incomplete comparison case. Individual budget stops and rejected findings allow later comparison cases to run. Provider errors stop the comparison. See [baseline scoring limitations](../docs/benchmark-v0.2.0.md#why-scores-can-mislead) before interpreting a difference.

Filters combine without duplicates. For example, `npm run compare -- --cards --finance-tracker` runs the two bundled apps. [Setup](setup.mjs) installs the Finance Tracker dependencies if missing and builds it when selected. Cards needs no extra setup.

## Choose models

Pass `--models` once with a comma-separated list. It replaces the default pair, preserves order and combines with app filters. Duplicate, empty and unknown names stop the command before paid requests. Supported IDs are `gpt-5.4-mini`, `gpt-5.4`, `gpt-5.5` and `gpt-6.3-astra`. Each has [configured rates](setup.mjs).

```sh
npm run compare -- --models gpt-6.3-astra
npm run compare -- --models gpt-5.5,gpt-6.3-astra --fx
```

With a 450-cent budget per model, the first command allows an estimated $4.50 and the second $9. Each invocation starts fresh. Keep new runs separate from the 0.2.0 baseline. Compare completed cases and check budget stops before drawing conclusions. The [Astra rates](https://developers.openai.com/api/docs/models/gpt-6.3-astra) use standard short-context input, cached reads and output. Separate cache writes and long-context surcharges are outside this estimate.

## Read a scenario result

The [runner](run.mjs) compares each requirement with its expected verdict. The [terminal report](report.mjs) marks agreement with a tick. For example, on the FX build that puts a pair in the wrong group, this is a successful detection.

```text
✓ FX Watchlist · Pair added to the wrong group (wrongGroup)
    ✓ Search          Expected pass     Actual pass
    ✓ Clear filters   Expected pass     Actual pass
    ✓ Add pair        Expected fail     Actual fail
```

In the [recorded results](../docs/benchmark-v0.2.0.md#fx-watchlist-results), the same three verdicts appear as `pass / pass / fail`. On the original FX build that final failure would be a mismatch. A scenario matches only if all its verdicts agree. The single-app [verify command](../README.md#read-the-result) reports the app’s behavior directly and has no benchmark answer key.

## Include the FX benchmark

Run `npm run compare -- --fx` for seven FX cases per model. The [setup code](setup.mjs) fetches the public [benchmark-v1 tag](https://github.com/bgorkem/devdone-speckit-demo/tree/benchmark-v1) into a temporary directory and verifies that it points to [8203972](https://github.com/bgorkem/devdone-speckit-demo/commit/82039723011836446a4f7236de4281beca7181d8). The benchmark works independently of [demo PR #1](https://github.com/bgorkem/devdone-speckit-demo/pull/1) and its source branch.

FX runs need Git, GitHub and npm access. A missing or mismatched tag stops setup before the demo dependencies are installed or any model is called. Both models share one checkout with locked dependencies and lifecycle scripts disabled. The runner removes it at the end. For a new baseline, publish a new tag and update the commit pin together. Keep `benchmark-v1` unchanged.

The [FX builder](fx/build.mjs) reads tracked files at the pinned revision, verifies dependency manifests and the upstream spec digest, and builds temporary variants. The agent receives the [three focused prose requirements](fx/requirements.md). These cover search, clear and add. The [full upstream spec](https://github.com/bgorkem/devdone-speckit-demo/blob/82039723011836446a4f7236de4281beca7181d8/specs/001-fx-watchlist/spec.md) is outside this trial.

| FX scenario ID | Change from the original build |
| --- | --- |
| `healthy` | None. Search, clear and add should all pass. |
| ignoreQuery | Search leaves the list unfiltered |
| noopClear | Clear leaves the query in place |
| statusOnly | Counter changes while every pair remains visible |
| wrongSymbol | Search returns a different symbol |
| wrongGroup | Added pair appears under the wrong group |
| ghostCount | Count increases while the new pair stays hidden |

## GitHub Actions

The [workflow](../.github/workflows/devdone.yml) runs only for branches in this repository targeting `main`. Fork PRs skip both jobs. GitHub may list them as skipped. The first job checks types, internal tests and the npm package. A separate job runs the real Cards comparison only when the repository owner authored the PR and triggered the run and any rerun. Dependabot skips the paid job. The repository needs an Actions secret named `DEVDONE_MODEL_API_KEY` with access to both models.

The job allows an estimated 25 cents per model, 50 cents combined per run. It fails on a missing key, provider error, incomplete check or unexpected verdict. Inspect the job log for the model, verdict and cost. The remaining apps are available through the local comparison commands above.
