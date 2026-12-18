# DevDone roadmap

Handover from the ByteBot session into this repo, written 18 Dec 2026. Current `main` is commit `4c55f6e` (*Add watchable demo features: delay flag, emoji verdicts, step overlay*).

Repository: [bgorkem/devdone](https://github.com/bgorkem/devdone) (public, MIT). Owner: Bulent Gorkem.

This file is the working plan. Each stage is its own pull request, chosen and reviewed by Bulent.

## Progress

- Stage 1, the app shell, is implemented in `reference/finance-tracker/src/`. The criteria are GitHub issue #2.
- Stage 2, the expense form, is implemented against GitHub issue #5. The branch `feat/expense-form` keeps both commits: the first omits validation and confirmation so DevDone fails, and the second adds them so DevDone passes.
- Stage 3, the expense list and running total, is implemented on `feat/expense-list-total`.
- Stage 4 saves expenses in the browser on `feat/persist-localstorage`, with Clear all and Confirm clear.
- Stages 5–7 are not started.
- Pull requests run `.github/workflows/devdone.yml` after the finance tracker production build. The verdict is a **DevDone** pull request artifact (with screenshots) and one updated comment for people who do not have the Artifacts preview enabled.

## Product

DevDone is a TypeScript CLI. It reads Given/When/Then acceptance criteria from a GitHub issue or a local file, drives a Playwright browser session, captures screenshot or video proof, and prepares a pass/fail verdict (`DevDone proven`) as a pull-request comment. A separate judge model is part of the product description and is still to be designed.

The package name is `devdone` (npm name was free on 16 Dec 2026). The name `donecheck` is a taken competitor and is not used.

The accompanying demo is a personal finance tracker, built in seven sequential pull requests, so a reader can watch DevDone verify each one. A later scratch branch may seed one deliberate bug per stage. No bugs are seeded on the stage branches.

## Working rules

- Never push to or merge into `main`. Work on a feature branch and open a pull request. Bulent reviews and merges.
- Work one stage at a time. Do not bundle several roadmap milestones into one pull request. Confirm the stage with Bulent before starting it.
- Never print tokens, secrets, or API keys.
- Local notes from Bulent's machine, for reference only: Node v25.2.1, Playwright 1.66.0, `gh` authenticated as `bgorkem` over HTTPS. This repo's `engines` field allows Node `>=20`. The lockfile resolves `playwright` to `1.66.0` (`package.json` allows `^1.57.0`).

## Current state

Commits on `main`:

| Commit | What landed |
|---|---|
| `f69d07e` | Step 0: CLI scaffold and reference-app setup |
| `1fc0e06` | CLI ready for review: parse/verify, rule-based mapper, screenshot/video proof, dry-run PR comment, mock app |
| `4c55f6e` | Watchable demo: `--delay`, emoji verdicts, step overlay |

Checked again while writing this file:

- Commands: `devdone parse --file|--issue [--repo]` and `devdone verify (--file|--issue|--pr) --url <app> [--out] [--video] [--headed] [--delay <ms>] [--repo] [--pr] [--post]`.
- Exit codes: `0` proven, `1` error, `2` no criteria, `3` not proven.
- Default proof directory: `.devdone/proof`. A PR comment is a dry run unless `--post` is passed.
- `package.json` has no `dependencies`. Dev dependencies are `playwright`, `typescript`, and `@types/node`, so a checkout `npm install` includes Playwright. `src/capture.ts` imports Playwright when a run starts. A published install that omits devDependencies would not include it. Moving Playwright to `dependencies` is an open packaging decision.
- Verdict marks: `✅ pass`, `❌ fail`, `⚪️ unmapped`, `⚠️ error`.
- `--delay <ms>` defaults to `0` and pauses after each mapped step and after each criterion.
- Step overlay (`src/overlay.ts`): one fixed div, `__devdone_step_overlay`, at `top: 12px; right: 12px`, `z-index: 2147483647`, `pointer-events: none`, `max-width: 40vw`, nowrap with ellipsis. `setOverlay` renders `<strong>Given|When|Then</strong> · <criterion text>`. `hideOverlay` removes it.
- `npm test`: 7 tests, all passing (`test/parse-criteria.test.mjs` covers the parser, conjunction splitting, every finance-tracker step file, the mock criteria, dry-run comments, and the not-proven heading).
- After `npm run build`, `node dist/cli.js --version`, `npx --no-install devdone --version`, and `npm exec --offline -- devdone --version` all print `0.1.0` from this checkout (npm 11.21.2). `npm install` does not create `node_modules/.bin/devdone`. `npx` still runs `dist/cli.js` from this package's `bin`.
- Mock app (`mock/`): static sign-up page. The step label in the top-right is drawn by the CLI. Re-run on 18 Dec 2026, headless: `mock/criteria.md` was **DevDone proven**, 5/5, exit `0`; `mock/criteria-failing.md` was **DevDone not proven**, 2/3, exit `3` (the deliberate wrong heading). A headed run with `--delay` is the watchable demo in the README.
- Reference app (`reference/finance-tracker/`): Vite + React + TypeScript. Stage 1 is the shell in `src/` (heading "Finance Tracker" and an empty Expenses panel). `steps/step-2.md` … `steps/step-7.md` are still criteria only.

The agent in `src/agent.ts` runs each criterion. `src/mapper.ts` is only the generic phrase fallback. A clause with no model step and no rule is `⚪️ unmapped`, never a pass. Each criterion starts in a fresh browser context.

## Known gaps

From the 16 Dec public-repo readiness review. The README items are documented in this change. The rest are still open and are not started here.

1. **README (addressed in this change).** The step overlay is described in `README.md` and `mock/README.md`. `src/overlay.ts` is in the project layout. Known limitations now say that `--issue` / `--pr` are untested, that attaching proof files is still a TODO, and that the CLI is run with `node dist/cli.js` or `npx devdone`.
2. **`.gitignore`, still open.** A custom `--out` path outside `.devdone/` is not ignored. `.env.*` would also ignore a future `.env.example`; `!.env.example` would keep that file.
3. **Reload flicker, still open.** Every criterion calls `page.goto`, so a headed or video run flashes between criteria. Reloading only when the URL or state must reset is undecided.
4. **GitHub criteria path, partly open.** `--issue` was run locally against issue #2 for the app shell (proven, 2/2). The CI workflow uses `--pr` when the pull request closes an issue. A pull request that closes nothing is checked against `reference/finance-tracker/steps/step-4.md`. `--pr` has not yet been observed on a pull request that closes an issue.
5. **Proof attachment, still open.** `src/report.ts` tells the comment that screenshots and video are local and that attaching them is a TODO. `--post` sends markdown only (`src/comment.ts`).
6. **Playwright packaging, still open.** Playwright is a devDependency, and the CLI imports it to launch Chromium. A published install that skips devDependencies would not include it. Whether it belongs in `dependencies` is undecided.

## CLI work still to do

Do these as their own stages, after Bulent picks one. Do not fold them into a Finance Tracker pull request.

### Separate judge model

The GitHub description says the CLI proves acceptance criteria with Playwright and a separate judge model. The agent, the control cache, and the generic tool boundary are implemented. The design and the decisions it shipped with are in [DESIGN.md](DESIGN.md). An MCP server is still a later phase. `src/mapper.ts` is only the generic phrase-rule fallback. No secrets are hardcoded and no tokens are printed.

### GitHub end to end

- Run `--issue` and `--pr` against real issues and pull requests and harden what breaks.
- When `--post` is used, attach the screenshot or short video to the pull-request comment.
- Make the `bin` entry usable when the package is installed or linked, so a bare `devdone` command works. In this checkout, after `npm run build`, use `node dist/cli.js` or `npx devdone`. `npx` runs `dist/cli.js` from this package's `bin` without a `node_modules/.bin/devdone` link.
- Decide whether Playwright stays a devDependency or moves to `dependencies` before publishing. The CLI imports it at run time (`src/capture.ts`).

## Finance Tracker: seven pull requests

Stack: Vite + React + TypeScript, plain CSS or Tailwind, `localStorage`, no backend. Amounts are stored in GBP and converted for display only, at a fixed demo rate stated in the UI. DevDone verifies from PR 1 onward. Optional later: one deliberate bug per pull request, on a clearly labelled scratch branch, so a reader can see a failed check. PR 4 can be folded into PR 3 if Bulent wants six pull requests instead of seven.

Criteria below match `reference/finance-tracker/steps/`. Step 6 in the handover allows plain SVG or CSS bars and no chart library unless one is requested; `step-6.md` currently says plain CSS bars.

### PR 1 — `feat/app-shell`

Set up the finance tracker app shell.

- Given the app is opened, when the page loads, then the heading "Finance Tracker" is visible.
- Given the page loads, then an empty area labelled "Expenses" is visible.

UI after: heading and empty expenses panel. Criteria file: `reference/finance-tracker/steps/step-1.md` (file also suggests branch `step-1`).

### PR 2 — `feat/expense-form`

Add an expense entry form.

- Given the form is shown, then it has fields for amount, category, date and an optional note, plus an "Add expense" button.
- Given the amount is empty or zero, when "Add expense" is clicked, then an error is shown and nothing is added.
- Given amount 20, category Food and today's date, when "Add expense" is clicked, then a confirmation appears and the form clears.

UI after: form above the empty expenses panel.

### PR 3 — `feat/expense-list-total`

Show added expenses in a list with a running total.

- Given an empty list, when £20 Food is added, then the list shows "£20.00, Food" and the total reads £20.00.
- Given a total of £20.00, when £15 Transport is added, then the list shows 2 rows and the total reads £35.00.
- Given a note was entered, then the note appears on that row.

UI after: form, table of expenses, and total line.

### PR 4 — `feat/persist-localstorage`

Save expenses in the browser so they survive a reload.

- Given £20 Food and £15 Transport were added, when the page is reloaded, then both rows are still shown and the total still reads £35.00.
- Given saved expenses exist, when "Clear all" is clicked and confirmed, then the list is empty and the total reads £0.00.

UI after: same as PR 3 plus a "Clear all" button.

### PR 5 — `feat/category-filter`

Filter the expense list by category.

- Given expenses of £20 Food, £15 Transport and £10 Food, when the filter is set to Food, then only the 2 Food rows show and the visible total reads £30.00.
- Given the filter is Food, when it is set back to All, then all 3 rows show and the total reads £45.00.
- Given the filter is set to a category with no expenses, then "No expenses in this category" is shown.

UI after: category dropdown above the list.

### PR 6 — `feat/category-chart`

Add a bar chart of spending by category.

- Given £20 Food and £15 Transport, then the chart shows a Food bar labelled £20 and a Transport bar labelled £15.
- Given the Food bar shows £20, when £10 Food is added, then the Food bar label reads £30 and the Transport bar stays at £15.
- Given no expenses, then the chart shows "No spending yet".

UI after: list on one side and a bar chart beside or below it.

### PR 7 — `feat/currency-toggle`

Toggle amounts between GBP and USD.

- Given the total is £35.00, when USD is selected, then the total, list amounts and chart labels show dollar amounts converted at the fixed demo rate.
- Given USD is selected, when GBP is selected, then all amounts return to pounds.
- Given USD is selected, when the page is reloaded, then USD is still selected.

UI after: GBP/USD switch in the header, updating every amount together.

## Outside this repo

Bulent plans to keep a running Obsidian note of decisions, dead ends, and fixes, and to write a Medium post from the finished artifact. Those are not files in this repository.

## Next stage

Nothing in the lists above is in progress in the handover change. Bulent picks the next stage. Likely first choices:

- Finance Tracker PR 1, `feat/app-shell`, verified with DevDone from the start
- The page-reload flicker
- A real `--issue` / `--pr` run, then proof attachments
- The separate judge model
