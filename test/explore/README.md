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
- Live providers, untrusted pages, raw-spec interpretation, persisted proof bundles and CLI integration are outside this experiment.
