# DevDone 0.2.0 · Live benchmark baseline

27 December 2026 · [Release source](https://github.com/bgorkem/devdone/tree/v0.2.0) · [Download the 27 case results](benchmark-v0.2.0.csv)

One completed nine-case suite per model. Each run used a fresh Chromium context, the same prose requirements and the same six deliberately broken FX builds. The earlier mini run used the same agent before cache accounting was added. These observations are a baseline for repeat testing. A single trial cannot establish model reliability.

## Results

| Model | Exact scenario matches | Healthy cases passed | Input | Cached subset | Output | Total tokens | Estimated USD | Verification time |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| GPT-5.4 mini | 4/9 | 2/3 | 254,910 | Unknown | 4,673 | 259,583 | $0.2122* | 89.47 s |
| GPT-5.4 | 5/9 | 3/3 | 166,736 | 130,176 | 5,389 | 172,125 | $0.2048 | 122.98 s |
| GPT-5.5 | 5/9 | 3/3 | 157,961 | 87,296 | 8,159 | 166,120 | $0.6417 | 161.45 s |

\* Mini's historical estimate was recalculated from reported input and output without cache discounts. Empty cached counts in the CSV mean unknown. Time sums individual CLI runs, excluding builds. Earlier incomplete trials and authentication failures are excluded. Estimates use standard USD rates per million tokens for input, cached input and output respectively. [GPT-5.4 mini](https://developers.openai.com/api/docs/models/gpt-5.4-mini) used 0.75 / 0.075 / 4.50, [GPT-5.4](https://developers.openai.com/api/docs/models/gpt-5.4) used 2.50 / 0.25 / 15 and [GPT-5.5](https://developers.openai.com/api/docs/models/gpt-5.5) used 5 / 0.50 / 30. Cached input is included in input totals.

## Read the score alongside the evidence

An exact match requires every requirement on a build to agree with the original expected verdict. An expected failure earns credit when the agent flags that failure. Cards checks filter and reset together. Finance checks addition and reload. FX checks search, clear and add in that order.

| FX build | Expected | GPT-5.4 mini | GPT-5.4 and GPT-5.5 independently |
| --- | --- | --- | --- |
| healthy | pass / pass / pass | pass / pass / fail | pass / pass / pass |
| ignoreQuery | fail / unclear / pass | fail / pass / fail | unclear / pass / pass |
| noopClear | pass / fail / unclear | pass / pass / unclear | pass / fail / pass |
| statusOnly | fail / unclear / pass | pass / pass / pass | unclear / pass / pass |
| wrongSymbol | fail / unclear / pass | pass / pass / pass | unclear / pass / pass |
| wrongGroup | pass / pass / fail | pass / pass / fail | pass / pass / fail |
| ghostCount | pass / pass / fail | pass / pass / fail | pass / pass / fail |

All three models passed Cards and both Finance checks. Manual review of the detailed FX findings revealed two important limitations.

- **Matching can hide a wrong explanation.** Mini selected the G10 display filter on the healthy board and judged the filtered count as a failed addition. It also cited a filtered count on ghostCount. Its verdict matched the expected failure there, but that evidence alone cannot establish the hidden-row defect.
- **Mismatches can hide a correct diagnosis.** Both larger models explicitly flagged all six injected defects. On the three broken search builds they passed the initial count and failed search on the same source line. The scorer maps mixed verdicts to unclear. They also passed clearing the field where the answer key treated reset as unproven. On noopClear both detected the broken button, manually emptied the field and successfully tested addition. The answer key assumed addition would be unverified.

## Compare a later release

1. Keep this document and CSV unchanged. Follow the [scenario setup](../scenarios/README.md) with the FX checkout pinned to 82039723011836446a4f7236de4281beca7181d8. Use the same specs and compare the same model IDs. Record the new source commit, date, model settings, budget and rate assumptions. These runs used 450 cents per suite and a configured 600,000 tokens per scenario, subject to cost and request limits.
2. Run the [comparison command](../scenarios/README.md#compare-two-models) for both larger models. For mini use the single live suite with the three rates above. Keep partial runs separate and count operational errors. Repeat each suite to measure variation.
3. Compare exact matches, missed defects, false failures on healthy builds, unclear verdicts, cost and time. Inspect the cited observations for each fault. If scoring changes, publish the new scoring rule alongside the old one and keep historical scores separate. The CSV contains line-level outcomes and telemetry. It cannot reconstruct individual sub-findings or screenshots.
