# DevDone 0.3.1 · Four-model benchmark

[Run the scenarios](../scenarios/README.md#choose-models) · [All 36 trials](benchmark-v0.3.1.csv) · [Separate 0.2.0 baseline](benchmark-v0.2.0.md)

On 30 December 2026 we ran each model once on Cards, Finance Tracker, the original FX Watchlist and six FX builds with one deliberate defect each. Each build used a fresh browser context. This is a snapshot of four runs through the suite. It does not establish repeatability.

## How to read the scores

- **Exact matches** use the existing [scorer](../scenarios/run.mjs). All verdicts must match the answer key for a build to earn a point. Mixed verdicts or no verdict on a line become unclear.
- **Original apps** counts how often every check passed on the three working builds.
- **Target line flagged** counts the six faulty builds where at least one raw finding explicitly failed the requirement containing the planted defect, before aggregating by line. We reviewed the explanations separately. This diagnostic does not change the original scoring rule.

| Model | Exact matches | Original apps | Target line flagged | Tokens | Cached input | Est. USD | Time |
|---|---:|---:|---:|---:|---:|---:|---:|
| GPT-5.4 mini | 4/9 | 2/3 | 4/6 | 242,217 | 176,000 | $0.0811 | 98.28 s |
| GPT-5.4 | 5/9 | 3/3 | 6/6 | 139,158 | 94,208 | $0.1899 | 110.32 s |
| GPT-5.5 | 5/9 | 3/3 | 6/6 | 160,524 | 117,888 | $0.4680 | 158.31 s |
| GPT-6.3 Astra | 3/9 | 3/3 | 6/6 | 234,922 | 189,722 | $0.6121 | 208.00 s |

FX verdicts read **search / clear filters / add pair**. Finance Tracker reads **add expense / reload**.

| Scenario | Expected | GPT-5.4 mini | GPT-5.4 | GPT-5.5 | GPT-6.3 Astra |
|---|---|---|---|---|---|
| Cards | pass | pass | pass | pass | pass |
| Finance Tracker | pass/pass | pass/pass | pass/pass | pass/pass | pass/pass |
| Original FX | pass/pass/pass | pass/pass/fail | pass/pass/pass | pass/pass/pass | pass/pass/pass |
| Search ignored | fail/unclear/pass | fail/pass/fail | fail/pass/pass | unclear/pass/pass | unclear/pass/pass |
| Clear button broken | pass/fail/unclear | pass/pass/fail | pass/fail/pass | pass/fail/pass | pass/fail/pass |
| Only count changes | fail/unclear/pass | fail/pass/pass | fail/pass/pass | unclear/pass/pass | unclear/pass/pass |
| Wrong pair returned | fail/unclear/pass | pass/pass/pass | fail/pass/pass | unclear/pass/pass | unclear/pass/pass |
| Wrong group added | pass/pass/fail | pass/pass/fail | pass/pass/fail | pass/pass/fail | pass/pass/unclear |
| Count rises, row missing | pass/pass/fail | pass/pass/fail | pass/pass/fail | pass/pass/fail | pass/pass/unclear |

All 36 trials completed with 222 requests and 776,821 tokens. Estimated total cost was $1.3512. GPT-5.4, GPT-5.5 and Astra each passed the three originals and identified all six planted defects. This suite cannot distinguish their detection rates beyond that ceiling. GPT-5.4 achieved this at the lowest estimated cost of the three.

## Why Astra scored 3/9

Astra passed the three working builds. On each of the three broken searches it passed the initial state and failed search on the same line. The scorer returned unclear. For the broken Clear button, Astra manually emptied the field and tested addition successfully. The answer key expected addition to remain unclear.

On the two broken additions, it also separated correct and incorrect parts of one requirement. For example, on `ghostCount`, Astra found NZD/USD by searching, confirmed its group and checked the count. When it cleared the search, it saw only five rows under “6 of 6”. Both the correct and incorrect observations were on line 3. The scorer recorded unclear, losing the explicit failure.

Mini incorrectly passed the original Clear action on `noopClear` and accepted GBP/USD when asked for EUR/USD on `wrongSymbol`. It also failed the working FX addition because it assessed the filtered view. In the older 0.2.0 run it missed `statusOnly` too. This time it caught the counter discrepancy. Repeating trials matters even when the headline score stays the same.

## Method and limits

The CLI source is unchanged from v0.3.1. This run used the [post-release main revision](https://github.com/bgorkem/devdone/tree/3aa8a46bf85a4f5baee3b2b2dcd2b48b74198416) with local benchmark model selection. Astra started with a prototype selector and resumed after the three original cases. The other three models ran with the comma-separated selector. The two processes overlapped for part of the run. Time is summed per-case verification time and excludes preparation and the pause. Do not treat it as an isolated latency benchmark.

We matched model, telemetry and verdicts against saved reports, checked build and specification hashes across all four models, and reused the 0.2.0 answer key. FX uses the [pinned demo revision](https://github.com/bgorkem/devdone-speckit-demo/tree/82039723011836446a4f7236de4281beca7181d8) and [six source edits](../scenarios/fx/build.mjs). Tokens include cached input once. Cost is the runner estimate using its [configured rates](../scenarios/setup.mjs), excluding any separate cache-write fees. It is not an invoice.

To run a fresh paid comparison from a configured checkout, use the commands below. The default provider endpoint is OpenAI. The configured estimated budget is $4.50 per model, split into $0.50 per trial.

```sh
export DEVDONE_EXPLORE_MAX_CENTS=450
export DEVDONE_MODEL_BUDGET_TOKENS=600000
npm run compare -- --models gpt-5.4-mini,gpt-5.4,gpt-5.5,gpt-6.3-astra
```

Exit code 2 can mean a completed comparison disagreed with the answer key. Check completion counts and errors before interpreting the scores.
