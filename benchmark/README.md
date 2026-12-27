# FX evidence comparison

This offline regression benchmark uses the [short FX Watchlist specification](https://github.com/bgorkem/devdone-speckit-demo/blob/82039723011836446a4f7236de4281beca7181d8/specs/001-fx-watchlist/spec.md). It exercises search, clear and add. It does not score the remaining specification or evaluate live model performance.

## Run locally

Use Node 22 or 24 with the DevDone dependencies and Playwright Chromium installed. Run from the DevDone root. Use a fresh, trusted demo checkout without credentials. Fetching the demo and installing its locked dependencies need network access. The comparison itself needs no provider or network.

```sh
npm run build
work=$(mktemp -d)
git clone --no-checkout https://github.com/bgorkem/devdone-speckit-demo.git "$work/demo"
git -C "$work/demo" checkout --detach 82039723011836446a4f7236de4281beca7181d8
npm ci --prefix "$work/demo" --ignore-scripts --no-audit --no-fund
node benchmark/run.mjs "$work/demo"
```

The runner reads pinned files from Git, checks the spec and dependency manifests, and builds each variant in a fresh temporary directory using the checkout's installed Vite. It executes build tooling from that checkout. Each trial uses a new offline browser context with the same synthetic origin. The output path goes to stderr and the summary to stdout. The private run directory under `.devdone/benchmark` contains the source, control measurements, predictions, snapshots, committed checks and journals. Only use public test data.

Replay a saved comparison from the same DevDone revision without the demo checkout, Chromium or a provider.

```sh
node benchmark/run.mjs --replay .devdone/benchmark/<run-directory>/comparison.json
```

Replay checks the matrix, control signatures, immediate status predictions, committed journals and summary. An incomplete run cannot be scored. A disagreement with the expected committed results returns a nonzero exit after displaying the scores. Use trusted local reports only. Replay checks consistency and cannot establish authenticity or prove the original app rendered the recorded values.

## Interpreting the results

A Playwright control measures both journeys independently of the exploration readers. It checks the seeded symbols and groups, query, status and final rows. Each mutation must produce exactly the expected observations. The provider stubs receive no variant label or control measurements.

| Build | Intended defect |
| --- | --- |
| healthy | None |
| ignoreQuery | Search leaves all five rows |
| noopClear | Clear leaves the filtered view |
| statusOnly | The count changes but five rows remain |
| wrongSymbol | The filtered row shows GBP/USD |
| wrongGroup | The added symbol belongs to Cross |
| ghostCount | The status reports six while the new row is missing |

Both stubs follow the same fixed permitted actions. The autonomous stub makes a deliberately weak prediction from the status after each action. The committed stub supplies fixed checks with source citations. The evaluator requires settled measurements and blocks clear when search has failed. Row and group obligations include inferences from the spec, so the citations are marked inferred.

Seven builds times three behaviors give 21 paired outcomes. The first local comparison produced the following counts.

| Measure | Status only | Committed |
| --- | ---: | ---: |
| Healthy cases supported | 12/12 | 12/12 |
| Targeted faults detected | 2/6 | 6/6 |
| Broken cases called supported | 4/6 | 0/6 |
| Resets credited after unsuccessful filtering | 3/3 | 0/3 |

The three ineligible resets are counted separately. Healthy outcomes include unaffected behaviors on mutated builds. These observations share the same application and are correlated. They cannot estimate real-world accuracy. Live providers, long-spec coverage, legacy comparisons, additional holdouts and promotion decisions remain separate work.
