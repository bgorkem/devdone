# DevDone

**DevDone proves that a pull request actually does what its issue asked for.**

You write acceptance criteria as Given/When/Then in a GitHub issue. DevDone reads them, opens the app in a Chromium browser driven by Playwright, walks through each criterion, saves a screenshot per criterion (or a video of the run) as proof, and prepares a comment with the verdict for the pull request. When every criterion passes, the verdict is **DevDone proven**.

```
criteria (Given/When/Then) ──► parse ──► map to browser steps ──► run in Playwright ──► screenshots / video ──► verdict + PR comment (dry run by default)
```

> Status: CLI ready for review. Parsing, the browser run, screenshots/video, verdict files and comment formatting work. The step mapping (`src/mapper.ts`) is a first rule-based version that understands simple phrases such as headings, fields, buttons, errors and confirmations. Anything it cannot map is reported as `unmapped`, never as a pass.

## CLI

```
devdone parse  --file <criteria.md> | --issue <n> [--repo <owner/name>]
devdone verify (--file <criteria.md> | --issue <n> | --pr <n>) --url <app>
               [--out <dir>] [--video] [--headed] [--delay <ms>] [--repo <owner/name>]
               [--pr <n>] [--post]
devdone --help | --version
```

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
3. **Map clauses to browser steps** with a phrase-rule table (`src/mapper.ts`). Each criterion starts from a fresh load of the app.
4. **Capture proof** with Playwright (`src/capture.ts`).
5. **Report**: `verdict.md` / `verdict.json` (`src/report.ts`), and a PR comment that is only sent with `--post` (`src/comment.ts`).

## Project layout

```
src/
  cli.ts              command-line entry, arguments and exit codes
  parse-criteria.ts   Given/When/Then parser
  github.ts           read an issue / a PR's linked issue via gh
  mapper.ts           Given/When/Then -> Playwright steps (rule-based first version)
  capture.ts          Playwright session, screenshots, video
  report.ts           verdict markdown ("DevDone proven" / "DevDone not proven")
  comment.ts          PR comment via gh, dry run by default
mock/                        static mock page and sample criteria for trying the CLI
reference/finance-tracker/   skeleton: the seven planned stages' criteria in steps/
test/                        parser, mapper and dry-run tests
```

## Later: the Finance Tracker reference app

The [reference app](reference/finance-tracker/README.md) is planned as seven stages, each with its own acceptance criteria in `reference/finance-tracker/steps/step-N.md`. It is only a skeleton for now and will be built after the CLI layout is agreed. A deliberate bug can be seeded on a clearly labelled scratch branch later, to show DevDone catching a failed check. No bugs are seeded in this repo.

## Development

```bash
npm run typecheck
npm test
```

## Licence

[MIT](LICENSE)
