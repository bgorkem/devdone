# Scripted browser evidence

Run from the repository root with the project dependencies and Playwright Chromium installed.

```sh
npm run build && node --test test/explore-evidence.test.mjs
```

To inspect a case, run the following in the same directory. Replace `ignoreQuery` with `healthy`, `lostInput`, `wrongSymbol`, `statusOnly` or `noopClear` to compare outcomes.

```sh
node --input-type=module <<'JS'
import { chromium } from 'playwright';
import { runScripted } from './dist/explore/tools.js';
import { evaluate } from './dist/explore/evaluate.js';
import { fixture } from './test/explore/fixture.mjs';
import { search, searchScript } from './test/explore/plans.mjs';

const browser = await chromium.launch();
try {
  const events = await runScripted(browser, search, fixture('ignoreQuery'), searchScript);
  console.log(JSON.stringify({ events, report: evaluate(search, events) }, null, 2));
} finally {
  await browser.close();
}
JS
```

For an ignored query, the input retains the search text but the result stays at five rows. Search is contradicted. Reset is unverified because the filtered state was never established. With lost input, neither result can be verified. A successful search followed by an inert Clear button supports search and contradicts reset.

## Scope

- Use only trusted synthetic HTML and public test values. Each trial gets one fresh offline context, one document and an in-memory journal. The journal contains the literal test inputs and measured values. It has no external authenticity guarantee.
- A frozen plan fixes the action, exact accessible name and expected observations. A script may request the next operation or finish. It cannot supply a replacement selector or expectation. At most 12 actions can run, each once.
- The fixture marks its single main region with `data-ready="true"` and its complete table with `data-complete="true"`. The reader uses visible direct body rows. Row predicates match an ordered prefix of cells in one row. These conventions are specific to the harness.
- The runner waits at least 250 ms per checkpoint and requires two equal observations at least 50 ms apart with no intervening observed mutation. This is a bounded sampling rule. It cannot exclude changes after the observation window.
- The reducer checks the ordered journal against the compiled plan. Evidence numbers refer to event sequences within one attempt. A prefix can establish earlier facts, while missing checkpoints remain unverified. A complete attempt can contain contradictions.
- Live providers, untrusted pages, persisted proof bundles and CLI integration are outside this experiment.

## Phase 3 — raw source and controlled providers

```sh
npm run build && node --test test/explore-planning.test.mjs
```

The [planning tests](../explore-planning.test.mjs) exercise both strategies on the same synthetic page. The source is ordinary prose that yields zero legacy criteria. The test supplies canned JSON through an injected provider function. No API key or model call is needed.

- `loadSource` reads a file or a Spec Kit directory. `indexSource` accepts UTF-8 bytes directly. Both reject malformed, empty or oversized input. The whole-source limit is 64 KiB.
- `runCommitted` requests a plan before opening a browser. The planner receives the source, its line index and generic capabilities. Every claim needs an exact, unambiguous quote on a specified line. Inspect `commitment.uncovered` for skipped, unresolved or uncited ranges. The plan digest includes the source digest and citation metadata. A citation establishes where a claim came from. Semantic agreement between the prose and the proposed checks still needs review.
- The navigator receives the active action, a synthetic accessibility snapshot and freshly issued choices from the fixture policy. It can select the committed operation or finish. Chromium independently checks the control and the evaluator scores the observations.
- `runAutonomous` gets the same source and permitted actions without a plan. It chooses the action order and can return a prediction citing observed event numbers. These immediate observations and predictions are separate from committed, settled evidence. The comparator cannot produce an official verdict.
- Each attempt reserves input and output capacity. Unknown usage retains the reservation. Only rate limits and server errors retry, up to three attempts total per request. The defaults allow 24 attempts and 60 seconds. The offline budget uses byte-based estimates and simulated usage. Live billing and external isolation are outside this harness.

Use only trusted synthetic fixtures. The harness passes the accessibility snapshot to a local stub and stores observations in memory. No provider is enabled for exploration by default.
