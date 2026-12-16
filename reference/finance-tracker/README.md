# Reference app: Finance Tracker

A small personal finance tracker used to follow DevDone step by step. Vite + React + TypeScript, plain CSS, `localStorage`, no backend. Amounts are stored in GBP; from step 7 they can be displayed in USD at a fixed demo rate shown in the UI.

Each stage is a git branch that builds on the one before:

| Branch | What it adds | Acceptance criteria |
|---|---|---|
| `step-1` | Set up the finance tracker app shell | [steps/step-1.md](steps/step-1.md) |
| `step-2` | Add an expense entry form | [steps/step-2.md](steps/step-2.md) |
| `step-3` | Show added expenses in a list with a running total | [steps/step-3.md](steps/step-3.md) |
| `step-4` | Save expenses in the browser so they survive a reload | [steps/step-4.md](steps/step-4.md) |
| `step-5` | Filter the expense list by category | [steps/step-5.md](steps/step-5.md) |
| `step-6` | Add a bar chart of spending by category | [steps/step-6.md](steps/step-6.md) |
| `step-7` | Toggle amounts between GBP and USD | [steps/step-7.md](steps/step-7.md) |

`main` holds the step 0 scaffold: project setup and the criteria files, but no app code yet.

## Run a stage

```bash
git checkout step-3
cd reference/finance-tracker
npm install
npm run dev        # http://localhost:5173
```

To try a stage yourself, start from the previous branch (`git checkout -b my-step-3 step-2`), read `steps/step-3.md`, and implement until the criteria hold.

## Check a stage with Playwright

From the repo root, after `npm install` and `npx playwright install chromium`:

```bash
node scripts/verify-reference.mjs 3
```

This builds and serves the checked-out stage, runs hand-written Playwright checks for that step's criteria, and saves screenshots to `.devdone/reference/step-N/`. It is separate from the DevDone CLI, whose own step mapping is still to be written.
