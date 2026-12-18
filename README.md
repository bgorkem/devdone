# DevDone

**DevDone proves that a pull request actually does what its issue asked for.**

You write acceptance criteria as Given/When/Then in a GitHub issue. DevDone reads them, opens the app in a Chromium browser driven by Playwright, walks through each criterion, saves a screenshot per criterion (or a video of the run) as proof, and prepares a comment with the verdict for the pull request. When every criterion passes, the verdict is **DevDone proven**.

```
criteria (Given/When/Then) ──► parse ──► map to browser steps ──► run in Playwright ──► screenshots / video ──► verdict + PR comment (dry run by default)
```

> Status: the CLI runs each criterion through the agent. A model step is checked on the page with the generic tools. Phrases the model does not resolve fall back to the phrase table in `src/mapper.ts`. Anything still unmatched is `unmapped`, never a pass.

## CLI

```
devdone parse  --file <criteria.md> | --issue <n> [--repo <owner/name>]
devdone verify (--file <criteria.md> | --issue <n> | --pr <n>) --url <app>
               [--out <dir>] [--video] [--headed] [--delay <ms>] [--repo <owner/name>]
               [--pr <n>] [--post]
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
| `--repo <owner/name>` | parse, verify | Repository for `--issue`/`--pr`. Default: the current repo. |
| `--post` | verify | Actually post the comment to `--pr`. **Without it, commenting is a dry run**: the comment is printed and saved, nothing is sent. |
| `-h, --help`, `-v, --version` | | Help and version. |

Exit codes: `0` every criterion passed, `1` usage or runtime error, `2` no criteria found, `3` not proven (failed, errored or unmapped).

Each `verify` run writes to the output folder:
- `NN-criterion-N-<verdict>.png`: a screenshot after each criterion
- `run.webm`: the video, with `--video`
- `verdict.md`: the PR comment text
- `verdict.json`: the machine-readable result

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

## How it works

1. **Read the criteria** from `--file`, `--issue`, or the issue linked from `--pr` (`src/github.ts`).
2. **Parse Given/When/Then** into clauses (`src/parse-criteria.ts`).
3. **Interpret each clause.** When `DEVDONE_MODEL_API_KEY` is set, the agent asks an OpenAI-compatible chat model for one structured step (`src/agent.ts`, `src/model.ts`). A cache hit skips the model (`src/cache.ts`). If the model cannot resolve the clause, the generic phrase-rule table runs (`src/mapper.ts`). Each criterion starts in a fresh browser context.
4. **Capture proof** with Playwright (`src/capture.ts`). The run shows the current Given, When, or Then clause in the top-right of the page (`src/overlay.ts`), so it appears in the window, the screenshots, and the video.
5. **Report**: `verdict.md` / `verdict.json` (`src/report.ts`), and a PR comment that is only sent with `--post` (`src/comment.ts`).

## Design: three layers

The CI job, the LLM agent, and the deterministic CLI are described in [docs/DESIGN.md](docs/DESIGN.md). The CLI acts on the page only through locate, fill, click, read, reload, and count (`src/tools.ts`). An MCP server for those tools is not built yet. The model key is `DEVDONE_MODEL_API_KEY` and is never printed. `--cache` is the shared control map; a hit does not call the model.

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
  cache.ts            control and scenario cache shared by CI and local runs
  tools.ts            locate, fill, click, read, reload, count (MCP boundary, in-process)
  capture.ts          Playwright session, one fresh context per criterion, screenshots, video
  overlay.ts          Given/When/Then step label in the top-right of the page
  report.ts           verdict markdown ("DevDone proven" / "DevDone not proven")
  comment.ts          PR comment via gh, dry run by default
mock/                        static mock page and sample criteria for trying the CLI
reference/finance-tracker/   stages 1–4 (through browser save); later criteria in steps/
test/                        unit tests; no Finance Tracker build
scripts/e2e-finance.mjs      step 4 against the real model (`npm run test:e2e`)
```

## Later: the Finance Tracker reference app

The [reference app](reference/finance-tracker/README.md) is seven stages, each with acceptance criteria in `reference/finance-tracker/steps/step-N.md`. Stages 1–4 are implemented, through saving expenses in the browser. Stages 5–7 are still criteria only. The stage plan, working rules, and remaining CLI work are in [docs/ROADMAP.md](docs/ROADMAP.md). A deliberate bug can be seeded on a clearly labelled scratch branch later, to show DevDone catching a failed check. No bugs are seeded in this repo.

## Development

```bash
npm run typecheck
npm test
```

`npm test` does not build or launch the Finance Tracker. That check is `npm run test:e2e`. It needs `DEVDONE_MODEL_API_KEY` and calls the real model against step 4, then runs the same criteria again from the cache.

Pull requests run [`.github/workflows/devdone.yml`](.github/workflows/devdone.yml). After the finance tracker production build, DevDone checks the issue the pull request closes, or `reference/finance-tracker/steps/step-4.md` when it does not close one. The job passes `--cache reference/finance-tracker/devdone-cache.json`. `DEVDONE_MODEL_API_KEY` comes from the repository secret when a cold run needs the model. The verdict is published as a **DevDone** report on the pull request's Artifacts tab, with a screenshot in each row, and the same verdict is kept up to date in one pull request comment for people who do not have that preview enabled. A pull request from a fork still runs the check and uploads the proof as the `devdone-proof` workflow artifact. It does not publish the pull request artifact or the comment, because that run cannot write.

## Known limitations

- **`--pr` is untested.** `src/github.ts` reads an issue body, or the issue linked from a pull request, with the `gh` CLI. `--issue` was run locally against issue #2 for the finance-tracker shell. `--pr` has not been run against a real pull request.
- **Proof files are not attached to the comment.** Screenshots and video stay in the output folder. The comment names those paths and says attaching them is still a TODO (`src/report.ts`). `--post` sends the comment text only.
- **Invoke the CLI with `node dist/cli.js` or `npx devdone`.** Both work after `npm run build`. `npx` uses this package's `bin` and does not need `node_modules/.bin/devdone` or a copy from the registry. A bare `devdone` command is not on the path.
- **Playwright is a devDependency.** `npm install` in this repo installs it, and `src/capture.ts` imports it when a run starts. A published install that omits devDependencies would not include it. Moving it to `dependencies` is still open.

## Licence

[MIT](LICENSE)
