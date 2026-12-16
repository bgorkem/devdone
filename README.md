# DevDone

**DevDone proves that a pull request actually does what its issue asked for.**

You write acceptance criteria as Given/When/Then in a GitHub issue. DevDone reads them, opens the app in a headless Playwright browser, walks through each criterion, takes screenshots (or a short video) as proof, and comments the verdict on the pull request. When every criterion passes, the comment is headed **DevDone proven**.

```
issue (Given/When/Then) ──► parse ──► map to browser steps ──► run in Playwright ──► screenshot / video ──► PR comment
```

> Status: early scaffold. Parsing, the browser session, screenshots/video and comment formatting work. The core step that maps Given/When/Then text to browser actions is a stub (`src/mapper.ts`), so `verify` currently reports every criterion as `unmapped` and never says "proven".

## How it works

1. **Read the criteria.** From a markdown file, a GitHub issue (`--issue`), or the issue a PR closes (`--pr`), using your existing `gh` login.
2. **Parse Given/When/Then.** Each criterion is split into its Given, When and Then clauses (`src/parse-criteria.ts`).
3. **Map steps to the browser.** Turn each clause into Playwright actions and assertions (`src/mapper.ts`, to be written).
4. **Capture proof.** Headless Chromium, a screenshot after each criterion, optional video of the run (`src/capture.ts`).
5. **Report.** A markdown table of criteria and verdicts (`src/report.ts`), posted as a PR comment only when you pass `--post` (`src/comment.ts`). Commenting is a dry run by default.

## Quick start

```bash
npm install
npx playwright install chromium
npm run build

# Parse criteria from a file
node dist/cli.js parse --file reference/finance-tracker/steps/step-1.md

# Verify a running app (dry run: prints the comment, posts nothing)
node dist/cli.js verify --file reference/finance-tracker/steps/step-1.md --url http://localhost:5173 --video
```

| Command | What it does |
|---|---|
| `devdone parse (--file <md> \| --issue <n>) [--repo owner/name]` | Print the parsed criteria as JSON. |
| `devdone verify (--file <md> \| --issue <n> \| --pr <n>) --url <app> [--video] [--out <dir>] [--post]` | Run the proof, save screenshots/video under `.devdone/proof`, print the PR comment. |

Nothing is posted to GitHub unless `--post` is given together with `--pr`.

## Project layout

```
src/
  cli.ts              command-line entry
  parse-criteria.ts   Given/When/Then parser
  github.ts           read issue / linked issue via gh
  mapper.ts           Given/When/Then -> Playwright steps (stub, the core to write)
  capture.ts          Playwright session, screenshots, video
  report.ts           PR comment markdown ("DevDone proven" / "DevDone not proven")
  comment.ts          PR comment via gh, dry run by default
reference/finance-tracker/   example app with step-by-step stage branches
scripts/verify-reference.mjs hand-written Playwright checks for the reference stages
test/                        parser and dry-run tests
```

## Step-by-step guide: build the Finance Tracker with DevDone

The [reference app](reference/finance-tracker/README.md) is a personal finance tracker built in seven stages. Each stage is a branch that builds on the previous one, and each has one set of acceptance criteria in `reference/finance-tracker/steps/step-N.md`.

| Branch | Stage |
|---|---|
| `main` | Step 0: project scaffold and criteria files, no app code |
| `step-1` | App shell: "Finance Tracker" heading and empty "Expenses" area |
| `step-2` | Expense entry form with validation |
| `step-3` | Expense list with a running total |
| `step-4` | Persist expenses in `localStorage`, "Clear all" |
| `step-5` | Filter the list by category |
| `step-6` | Bar chart of spending by category |
| `step-7` | GBP/USD display toggle at a fixed demo rate |

How to follow along:

1. Check out the stage before the one you want to build, for example `git checkout -b my-step-2 step-1`.
2. Read that stage's criteria, for example `reference/finance-tracker/steps/step-2.md`. In a real repo this text would be the GitHub issue.
3. Implement the stage (or let a coding agent do it).
4. Start the app: `cd reference/finance-tracker && npm install && npm run dev`.
5. Run DevDone against it: `node dist/cli.js verify --file reference/finance-tracker/steps/step-2.md --url http://localhost:5173`.
6. Compare with the finished stage: `git checkout step-2`, or see the diff with `git diff step-1 step-2`.

Until the mapper in `src/mapper.ts` is written, you can check a finished stage with the hand-written Playwright checks: `node scripts/verify-reference.mjs 2`.

**Seeing a failed check.** To show DevDone catching a problem, seed a deliberate bug on a scratch branch, for example make the total not update after adding an expense on step 3. Label the branch and commit clearly (such as `demo/step-3-total-bug`) so nobody mistakes it for a finished stage. No bugs are seeded in this repo.

## Development

```bash
npm run typecheck
npm test
```

## Licence

[MIT](LICENSE)
