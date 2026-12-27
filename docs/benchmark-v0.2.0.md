# DevDone 0.2.0 · Live benchmark results

[DevDone](../README.md) · [Run the scenarios](../scenarios/README.md) · [Release source](https://github.com/bgorkem/devdone/tree/v0.2.0) · [All 27 runs in CSV](benchmark-v0.2.0.csv)

On 27 December 2026 we ran **three apps** with three models. Each model tested Cards, Finance Tracker and the original FX Watchlist, then six more FX builds with one deliberate bug each. That makes nine scenarios per model. Each run used a fresh Chromium context. One trial per model gives a baseline for comparison, with no measure of repeatability.

## Original apps

Each original app should pass every check. This table shows where a model reported a problem on a working build. The final column counts how many apps passed all their checks. These three scenarios also count toward the nine below.

| Model | [Cards](../scenarios/books.md) | [Finance Tracker](../scenarios/finance.md) | [FX Watchlist](../scenarios/fx/requirements.md) | Original apps passed |
| --- | --- | --- | --- | ---: |
| GPT-5.4 mini | Pass | Pass | Fail (add pair) | 2/3 |
| GPT-5.4 | Pass | Pass | Pass | 3/3 |
| GPT-5.5 | Pass | Pass | Pass | 3/3 |

The CSV uses `cards`, `finance` and `healthy` for these three rows. **`healthy` means the original FX Watchlist**. See [each app’s source and requirements](../scenarios/README.md).

## All nine scenarios

An exact match means every verdict for that build agreed with the [expected results in the runner](../scenarios/run.mjs). A model earns credit for flagging an intentional bug. For instance, failing the addition check is correct on `wrongGroup` and incorrect on the original FX build. [Why the score alone can mislead](#why-scores-can-mislead).

| Model | Exact matches | Total tokens | Estimated USD | Verification time |
| --- | ---: | ---: | ---: | ---: |
| GPT-5.4 mini | 4/9 | 259,583 | $0.2122* | 89.47 s |
| GPT-5.4 | 5/9 | 172,125 | $0.2048 | 122.98 s |
| GPT-5.5 | 5/9 | 166,120 | $0.6417 | 161.45 s |

\* Mini’s estimate excludes cache discounts. See [usage and pricing](#usage-and-pricing).

## FX Watchlist results

Read each cell from left to right as **search / clear filters / add pair**, following the [three FX requirements](../scenarios/fx/requirements.md). The two larger models produced identical scores, so they share a column. The [FX scenario guide](../scenarios/README.md#include-the-fx-benchmark) explains each bug and links to the [code that introduces it](../scenarios/fx/build.mjs).

| FX build | Expected | GPT-5.4 mini | GPT-5.4 and GPT-5.5 independently |
| --- | --- | --- | --- |
| Original FX (`healthy`) | pass / pass / pass | pass / pass / fail | pass / pass / pass |
| ignoreQuery | fail / unclear / pass | fail / pass / fail | unclear / pass / pass |
| noopClear | pass / fail / unclear | pass / pass / unclear | pass / fail / pass |
| statusOnly | fail / unclear / pass | pass / pass / pass | unclear / pass / pass |
| wrongSymbol | fail / unclear / pass | pass / pass / pass | unclear / pass / pass |
| wrongGroup | pass / pass / fail | pass / pass / fail | pass / pass / fail |
| ghostCount | pass / pass / fail | pass / pass / fail | pass / pass / fail |

## Why scores can mislead

- **Matching can hide a wrong explanation.** Mini selected the G10 display filter on the original FX board and judged the filtered count as a failed addition. It also cited a filtered count on ghostCount. Its verdict matched the expected failure there, but that evidence alone cannot establish the hidden-row defect.
- **Mismatches can hide a correct diagnosis.** Both larger models explicitly flagged all six injected defects. On the three broken search builds they passed the initial count and failed search on the same source line. The scorer maps mixed verdicts to unclear. They also passed clearing the field where the answer key treated reset as unproven. On noopClear both detected the broken button, manually emptied the field and successfully tested addition. The answer key assumed addition would be unverified.

## Usage and pricing

| Model | Input tokens | Of which cached | Output tokens |
| --- | ---: | ---: | ---: |
| GPT-5.4 mini | 254,910 | Unknown | 4,673 |
| GPT-5.4 | 166,736 | 130,176 | 5,389 |
| GPT-5.5 | 157,961 | 87,296 | 8,159 |

Mini's historical estimate was recalculated from reported input and output without cache discounts. Empty cached counts in the CSV mean unknown. Time sums individual CLI runs, excluding builds. Earlier incomplete trials and authentication failures are excluded. Estimates use standard USD rates per million tokens for input, cached input and output respectively. [GPT-5.4 mini](https://developers.openai.com/api/docs/models/gpt-5.4-mini) used 0.75 / 0.075 / 4.50, [GPT-5.4](https://developers.openai.com/api/docs/models/gpt-5.4) used 2.50 / 0.25 / 15 and [GPT-5.5](https://developers.openai.com/api/docs/models/gpt-5.5) used 5 / 0.50 / 30. Cached input is included in input totals.

## Compare a later release

1. Preserve the [original CSV](benchmark-v0.2.0.csv) and save each new release separately. Follow the [scenario setup](../scenarios/README.md) with the [benchmark-v1 tag](https://github.com/bgorkem/devdone-speckit-demo/tree/benchmark-v1) at the [recorded FX commit](https://github.com/bgorkem/devdone-speckit-demo/tree/82039723011836446a4f7236de4281beca7181d8). Use the same specs and compare the same model IDs. Record the new source commit, date, model settings, budget and rate assumptions. These runs used 450 cents per suite and a configured 600,000 tokens per scenario, subject to cost and request limits.
2. Run the [comparison command](../scenarios/README.md#compare-two-models) for both larger models. To reproduce the earlier mini run, follow the [v0.2.0 runner instructions](https://github.com/bgorkem/devdone/blob/v0.2.0/scenarios/README.md#live-trial) at that release with the mini rates above. Keep partial runs separate and count operational errors. Repeat each suite to measure variation.
3. Compare exact matches, missed defects, false failures on the original apps, unclear verdicts, cost and time. Inspect the cited observations for each fault. If scoring changes, publish the new scoring rule alongside the old one and keep historical scores separate. The CSV contains line-level outcomes and telemetry. It cannot reconstruct individual sub-findings or screenshots.
