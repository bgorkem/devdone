# DevDone roadmap

Repository: [bgorkem/devdone](https://github.com/bgorkem/devdone) (public, MIT). Owner: Bulent Gorkem.

This file is the working plan. `README.md` is the operator guide, including the model variables. `docs/DESIGN.md` is the design spec.

## Progress

- Stage 1, the app shell, is implemented. The criteria are GitHub issue #2.
- Stage 2, the expense form, is implemented against GitHub issue #5.
- Stage 3, the expense list and running total, is implemented against GitHub issue #7.
- Stage 4 saves expenses in the browser against GitHub issue #9, with Clear all and Confirm clear.
- Stage 5 is the monthly bar chart. The criteria are GitHub issue #19 and `reference/finance-tracker/steps/step-5.md`. DevDone measures the drawn bars. A written amount cannot prove a bar.
- The earlier category filter and GBP/USD toggle are not part of this plan. `steps/step-6.md` and `steps/step-7.md` are removed.
- Core CLI fixes already on `main`: scoped evidence, ordered step coverage, one browser boundary, observation-driven add-item, and versioned replay hints.
- Pull requests run `.github/workflows/devdone.yml` after the finance tracker production build. Without a linked issue the job runs regressions only. A linked issue is verified against the reference build.

## Product

DevDone is a TypeScript CLI. It reads Given/When/Then acceptance criteria from a GitHub issue or a local file, drives a Playwright browser session, captures screenshot or video proof, and prepares a pass/fail verdict (`DevDone proven`) as a pull-request comment.

Given and When may use an OpenAI-compatible model (`DEVDONE_MODEL_API_KEY`). Then is checked from the source clause. There is no separate judge model. An MCP server is still a later phase.

The package name is `devdone`.

The accompanying demo is a personal finance tracker in five stages. A later scratch branch may seed one deliberate bug per stage. No bugs are seeded on the stage branches. An independent external demo repository is still later work.

## Working rules

- Work on a feature branch and open a pull request.
- Work one stage at a time. Do not bundle several roadmap milestones into one pull request.
- Never print tokens, secrets, or API keys.
- This repo's `engines` field allows Node `>=20`.

## Current CLI

- Commands: `devdone parse --file|--issue [--repo]` and `devdone verify (--file|--issue|--pr) --url <app> [--out] [--video] [--headed] [--delay <ms>] [--cache <file>] [--repo] [--pr] [--post]`.
- Exit codes: `0` proven, `1` error, `2` no criteria, `3` not proven.
- Default proof directory: `.devdone/proof`. Default cache: `.devdone/cache.json`. A PR comment is a dry run unless `--post` is passed.
- Model: `DEVDONE_MODEL_API_KEY`, optional `DEVDONE_MODEL_BASE_URL`, `DEVDONE_MODEL`, and `DEVDONE_MODEL_BUDGET_TOKENS`. Without a key, the cache and phrase rules still run.
- Then checks come from the source. Quoted text is exact. A number needs a unique labelled value. A bar check measures the rendered bar.
- Cache version 2 stores scenarios and revalidated control hints. A version 1 file keeps scenarios and drops stale hints.
- `src/browser.ts` is the only mutation path. `src/mapper.ts` compiles phrase rules and does not touch the page.
- The agent in `src/agent.ts` runs each criterion in source order. A clause with no proof is `unmapped`, never a pass. Each criterion starts in a fresh browser context.

## Known gaps

1. **`.gitignore`.** A custom `--out` path outside `.devdone/` is not ignored.
2. **Reload flicker.** Every criterion calls `page.goto`, so a headed or video run flashes between criteria.
3. **GitHub criteria path.** `--issue` has been run locally. `--pr` still needs a recorded run against a pull request that closes an issue.
4. **Proof attachment.** `--post` sends markdown only. Screenshots stay in the proof folder.
5. **Playwright packaging.** Playwright is a devDependency. Whether it belongs in `dependencies` is undecided.

## CLI work still to do

Do these as their own stages. Do not fold them into a Finance Tracker pull request.

- Run `--issue` and `--pr` against real issues and pull requests and harden what breaks.
- When `--post` is used, attach the screenshot or short video to the pull-request comment.
- Make the `bin` entry usable when the package is installed or linked, so a bare `devdone` command works.
- Decide whether Playwright stays a devDependency or moves to `dependencies` before publishing.
- An independent external demo repository, after the five-stage Finance Tracker.

## Finance Tracker: five stages

Stack: Vite + React + TypeScript, plain CSS, `localStorage`, no backend. Amounts are stored and shown in GBP. DevDone verifies from stage 1 onward.

Criteria match `reference/finance-tracker/steps/`.

### Stage 1 — `feat/app-shell`

Set up the finance tracker app shell.

- Given the app is opened, when the page loads, then the heading "Finance Tracker" is visible.
- Given the page loads, then an empty area labelled "Expenses" is visible.

### Stage 2 — `feat/expense-form`

Add an expense entry form.

- Given the form is shown, then it has fields for amount, category, date and an optional note, plus an "Add expense" button.
- Given the amount is empty or zero, when "Add expense" is clicked, then an error is shown and nothing is added.
- Given amount 20, category Food and a date, when "Add expense" is clicked, then a confirmation appears and the form clears.

### Stage 3 — `feat/expense-list-total`

Show added expenses in a list with a running total.

### Stage 4 — `feat/persist-localstorage`

Save expenses in the browser so they survive a reload. Clear all asks for Confirm clear.

### Stage 5 — `feat/monthly-chart`

Read monthly spending from the drawn bar chart. Issue #19.

- Given a dated January expense of 400, then the January bar shows £400.
- Given dated January and March expenses, then the January bar shows £400 and the March bar shows £1200.
- Given the page loads with no dated expenses, then the text "No spending yet" is visible.

The proof is the bar height. Each named month is measured on its own. A short bar fails even if the month label is still present.

## Outside this repo

A running Obsidian note and a later Medium post are not files in this repository. An independent external demo repository is later work.

## Next stage

Finance Tracker stage 5 is the current stage. After that, the remaining work is the CLI gaps above and the external demo repository.
