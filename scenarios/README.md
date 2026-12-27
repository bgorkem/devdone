# Scenario guide

From the repository root, complete the [local setup](../README.md#try-it-locally). Run `npm run scenarios` to exercise [book cards](books.md) and [Finance Tracker](finance.md). CI runs both with a scripted loopback provider, real Chromium and no paid requests.

## Include the FX benchmark

Use a trusted checkout of [the FX demo](https://github.com/bgorkem/devdone-speckit-demo) and install its pinned dependencies. Run from the DevDone root.

```sh
git clone https://github.com/bgorkem/devdone-speckit-demo.git ../devdone-fx
git -C ../devdone-fx checkout --detach 82039723011836446a4f7236de4281beca7181d8
npm ci --prefix ../devdone-fx
npm run scenarios -- --fx ../devdone-fx
```

The builder reads tracked files at the pinned revision, verifies dependency manifests and the upstream spec digest, and builds temporary variants. The agent receives the [three focused prose requirements](fx/requirements.md). These cover search, clear and add. The full upstream spec is outside this trial.

| Variant | Change |
| --- | --- |
| healthy | Original board |
| ignoreQuery | Search leaves the list unfiltered |
| noopClear | Clear leaves the query in place |
| statusOnly | Counter changes while every pair remains visible |
| wrongSymbol | Search returns a different symbol |
| wrongGroup | Added pair appears under the wrong group |
| ghostCount | Count increases while the new pair stays hidden |

## Live trial

Configure the provider as described in the [README](../README.md#run-a-live-verification). Adding `--live` spends provider credit. Try a single Finance Tracker verification first. For both bundled apps run `npm run scenarios -- --live`. For all nine runs use `npm run scenarios -- --live --fx ../devdone-fx`. The harness divides the whole-suite cents allowance equally, rounding down. The token limit applies separately to each run. A small share can stop a conversation early.

The harness compares verdicts by spec line. Missing or conflicting verdicts count as unclear. A failed search leaves reset unproven, and a broken clear can prevent checking the added pair. Inspect the trace for alternative valid routes. Exit 2 indicates a difference from the expected outcomes, even if the model found a real issue. Operational errors stop the suite. Each completed result includes its report directory and telemetry. Keep traces private.
