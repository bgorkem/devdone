# DevDone

**DevDone proves that a pull request actually does what its issue asked for.**

You write acceptance criteria as Given/When/Then in a GitHub issue. DevDone reads them, opens the app in a Chromium browser driven by Playwright, walks through each criterion, saves a screenshot per criterion (or a video of the run) as proof, and prepares a comment with the verdict for the pull request. When every criterion passes, the verdict is **DevDone proven**.

```
criteria (Given/When/Then) ──► parse ──► map to browser steps ──► run in Playwright ──► screenshots / video ──► verdict + PR comment (dry run by default)
```

> Status: the CLI runs each criterion through the agent. Given and When may use the model. Then is always checked from the source clause. Phrases the model does not resolve fall back to the phrase table in `src/mapper.ts`. Anything still unmatched is `unmapped`, never a pass.

## CLI

```
devdone parse  --file <criteria.md> | --issue <n> [--repo <owner/name>]
devdone verify (--file <criteria.md> | --issue <n> | --pr <n>) --url <app>
               [--out <dir>] [--video] [--headed] [--delay <ms>] [--cache <file>]
               [--repo <owner/name>] [--pr <n>] [--post]
devdone --help | --version
```

After `npm run build`, run it as `node dist/cli.js` or `npx devdone`. `npx` runs this package's `bin` (`dist/cli.js`) even though `npm install` does not create `node_modules/.bin/devdone`, including offline and with `npx --no-install`. A bare `devdone` command is not on the path in this checkout.

| Argument | Applies to | Meaning |
|---|---|---|
| `-f, --file <path>` | parse, verify | Markdown/text file with Given/When/Then lines. |
| `--issue <n>` | parse, verify | GitHub issue whose body holds the criteria (read with your `gh` login). |
| `--pr <n>` | verify (parse: criteria only) | Pull request. Its linked issue ("Closes #n") supplies the criteria unless `--file` or `--issue` is given, and it is the PR the comment goes to. |
| `-u, --url <app>` | verify | URL of the running app, or a path to a local `.html` file. |
| `-o, --out <dir>` | verify | Proof folder. Default `.devdone/proof`. Cleared at the start of each run. |
| `--video` | verify | Also record a video (`run.webm`). |
| `--headed` | verify | Show the browser window (default headless). |
| `--delay <ms>` | verify | Pause this many milliseconds between steps and after each criterion, so a headed or recorded run is easy to follow. Default `0`. |
| `--cache <file>` | verify | Control and scenario cache. Default `.devdone/cache.json`. |
| `--repo <owner/name>` | parse, verify | Repository for `--issue`/`--pr`. Default: the current repo. |
| `--post` | verify | Actually post the comment to `--pr`. **Without it, commenting is a dry run**: the comment is printed and saved, nothing is sent. |
| `-h, --help`, `-v, --version` | | Help and version. |

Exit codes: `0` every criterion passed, `1` usage or runtime error, `2` no criteria found, `3` not proven (failed, errored or unmapped).

Each `verify` run writes to the output folder:
- `NN-criterion-N-<verdict>.png`: a screenshot after each criterion
- `run.webm`: the video, with `--video`
- `verdict.md`: the PR comment text
- `verdict.json`: the machine-readable result
- `cache.json`: a copy of the cache used for the run, when one was written

## Using the model

The model is optional. Without a key, DevDone uses the cache and the generic phrase rules. A clause that neither can resolve stays `unmapped`.

Set these in the shell, or as repository secrets and variables for CI. The key is never printed.

| Variable | Meaning |
|---|---|
| `DEVDONE_MODEL_API_KEY` | Secret for an OpenAI-compatible chat completions API. If it is unset, the model is not called. |
| `DEVDONE_MODEL_BASE_URL` | API root. Default `https://api.openai.com/v1`. |
| `DEVDONE_MODEL` | Model name. Default `gpt-4o-mini`. |
| `DEVDONE_MODEL_BUDGET_TOKENS` | Token budget for the run. Default `8000`. After the budget is spent, remaining clauses use the rule table. |

```bash
export DEVDONE_MODEL_API_KEY=...          # never commit this
export DEVDONE_MODEL_BASE_URL=https://api.openai.com/v1
export DEVDONE_MODEL=gpt-4o-mini
export DEVDONE_MODEL_BUDGET_TOKENS=8000

node dist/cli.js verify --file mock/criteria.md --url mock/index.html --out .devdone/mock
```

What the agent does with the model:

1. **Given and When.** On a cache miss, the agent asks the model to translate one clause into one JSON action: `add-item`, `click`, `fill`, or `reload`. The CLI then binds that action to the live page. `add-item` is observation-driven: it fills the current value and name fields, clicks the add control, and may click one newly revealed dialog button when that button is unique.
2. **Ambiguous controls.** If discovery finds more than one candidate, the agent may make one extra model call with a short ranked list (role, name, input type, tag). If that call cannot choose, the step is `unmapped`.
3. **Then.** The model is not asked to rewrite an assertion. The source clause is checked on the page. Quoted text must match exactly. A number needs a unique labelled value. A row count needs an identified list, table, or grid. A bar check measures the drawn bar: the named category is located, the axis ticks calibrate the scale, and the bar endpoint is read from the screenshot. A value label, tooltip, or stored dataset cannot prove the bar.
4. **Fallback.** If the key is missing, the budget is spent, the call fails, or the JSON fails validation, Given and When fall back to `src/mapper.ts`. The fallback never invents a selector.
5. **Cache.** `--cache` stores parsed steps and optional control hints. A scenario hit replays the saved action and does not call the model for that clause. Hints are revalidated against the live page (role, name, input type, tag, and the located element). A stale hint is dropped and the control is rediscovered. Cache version 2 is written on save. A version 1 file still loads its scenarios; its control map is discarded until the live page rebinds it.

CI reads the same variables. `DEVDONE_MODEL_API_KEY` comes from the repository secret. The other three can be repository variables. See [`.github/workflows/devdone.yml`](.github/workflows/devdone.yml).

## Try it on the mock app

The [mock app](mock/README.md) is a tiny static sign-up page, separate from the finance tracker.

```bash
npm install
npx playwright install chromium
npm run build

node dist/cli.js parse --file mock/criteria.md
node dist/cli.js verify --file mock/criteria.md --url mock/index.html --out .devdone/mock
node dist/cli.js verify --file mock/criteria-failing.md --url mock/index.html --out .devdone/mock-failing --video

# Demo run you can watch: show the browser and pause 1 second between steps.
node dist/cli.js verify --file mock/criteria.md --url mock/index.html --headed --delay 1000 --video
```

`mock/criteria-failing.md` contains one deliberately wrong expectation, clearly labelled, to show a failed check.

The mock criteria pass on the phrase rules alone. A model key is not required for that demo.

## How it works

1. **Read the criteria** from `--file`, `--issue`, or the issue linked from `--pr` (`src/github.ts`).
2. **Parse Given/When/Then** into ordered source steps (`src/parse-criteria.ts`). Every required step must run. A later step stays blocked if an earlier one fails. An unsupported instruction is `unmapped`.
3. **Interpret each clause** (`src/agent.ts`). Given and When use a cached step, then the model, then the phrase rules. Then uses source verification (`src/verify.ts`, `src/bars.ts`). Rules, replay, and the model all act through one browser session (`src/browser.ts`). Then cannot click or type. Each criterion starts in a fresh browser context.
4. **Capture proof** with Playwright (`src/capture.ts`). The run shows the current Given, When, or Then clause in the top-right of the page (`src/overlay.ts`), so it appears in the window, the screenshots, and the video.
5. **Report**: `verdict.md` / `verdict.json` (`src/report.ts`), and a PR comment that is only sent with `--post` (`src/comment.ts`).

## Design: three layers

The CI job, the LLM agent, and the deterministic CLI are described in [docs/DESIGN.md](docs/DESIGN.md). The CLI acts on the page only through locate, fill, click, read, reload, and count (`src/tools.ts`). An MCP server for those tools is not built yet.

## Step overlay

During a run, DevDone draws the clause it is checking in the top-right corner of the page. The label is a single fixed element, `__devdone_step_overlay`: a bold **Given**, **When**, or **Then**, a middle dot, then the criterion text, truncated with an ellipsis (`max-width: 40vw`). It sits at `top: 12px; right: 12px`, above the page (`z-index: 2147483647`), and ignores pointer events. `setOverlay` updates that same element in place; `hideOverlay` removes it at the end of the run. The page under test does not include this label.

## Project layout

```
src/
  cli.ts              command-line entry, arguments and exit codes
  parse-criteria.ts   Given/When/Then parser
  github.ts           read an issue / a PR's linked issue via gh
  mapper.ts           generic phrase rules, used when the model cannot resolve a clause
  agent.ts            turns a clause into a structured step and runs the tools
  model.ts            chat-completions client, retries, and the token budget
  discover.ts         live control list, DOM-shape hash, and unique matches
  cache.ts            versioned control and scenario cache
  plan.ts             observation-driven add-item, with a bounded action budget
  browser.ts          single mutation path; verification is read-only
  verify.ts           Then checks taken from the source clause
  bars.ts             read-only measurement of a named drawn bar
  tools.ts            locate, fill, click, read, reload, count (MCP boundary, in-process)
  capture.ts          Playwright session, one fresh context per criterion, screenshots, video
  overlay.ts          Given/When/Then step label in the top-right of the page
  report.ts           verdict markdown ("DevDone proven" / "DevDone not proven")
  comment.ts          PR comment via gh, dry run by default
mock/                        static mock page and sample criteria for trying the CLI
reference/finance-tracker/   five-stage reference app, through the monthly bar chart
test/                        unit tests, fixtures, and Finance Tracker browser regressions
scripts/e2e-finance.mjs      step 4 against the real model (`npm run test:e2e`)
```

## Finance Tracker reference app

The [reference app](reference/finance-tracker/README.md) is five stages, each with acceptance criteria in `reference/finance-tracker/steps/step-N.md`. Stages 1–4 cover the shell, expense entry, the list and total, and browser persistence. Stage 5 is the monthly bar chart: DevDone measures the drawn bars. The category filter and GBP/USD toggle are not part of this plan. The stage plan and remaining CLI work are in [docs/ROADMAP.md](docs/ROADMAP.md). A deliberate bug can be seeded on a clearly labelled scratch branch later, to show DevDone catching a failed check. No bugs are seeded in this repo.

## Development

```bash
npm run typecheck
npm test
```

`npm test` does not build or launch the Finance Tracker. Browser regressions for that app are `node --test test/finance/*.test.mjs` after building both projects. `npm run test:e2e` needs `DEVDONE_MODEL_API_KEY` and calls the real model against step 4, then runs the same criteria again from the cache.

Pull requests run [`.github/workflows/devdone.yml`](.github/workflows/devdone.yml). The job builds Finance Tracker and runs its browser regressions. Without a linked issue this is a regression-only run: it produces no acceptance verdict. Linked issues are verified separately against the reference build using its committed cache. Same-repository runs publish the verdict and screenshots as a PR artifact and update one comment. Forks only upload the workflow proof bundle.

Assertions are checked from the source clause, not from a model or cached rewrite. Quoted visible text must match exactly. A numeric check needs a unique labeled value; a row count needs an identified collection. A bar check measures the rendered bar. Unsupported assertions are not proven.

## Known limitations

- **`--pr` is untested.** `src/github.ts` reads an issue body, or the issue linked from a pull request, with the `gh` CLI. `--issue` was run locally against issue #2 for the finance-tracker shell. `--pr` has not been run against a real pull request.
- **Proof files are not attached to the comment.** Screenshots and video stay in the output folder. The comment names those paths and says attaching them is still a TODO (`src/report.ts`). `--post` sends the comment text only.
- **Invoke the CLI with `node dist/cli.js` or `npx devdone`.** Both work after `npm run build`. `npx` uses this package's `bin` and does not need `node_modules/.bin/devdone` or a copy from the registry. A bare `devdone` command is not on the path.
- **Playwright is a devDependency.** `npm install` in this repo installs it, and `src/capture.ts` imports it when a run starts. A published install that omits devDependencies would not include it. Moving it to `dependencies` is still open.

## Licence

[MIT](LICENSE)
