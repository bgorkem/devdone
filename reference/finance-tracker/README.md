# Reference app: Finance Tracker

Example app for following DevDone stage by stage: a small personal finance tracker (Vite + React + TypeScript, plain CSS, `localStorage`, no backend). Amounts are stored and shown in GBP.

Stages 1–5 are implemented in `src/`. Expenses stay in the browser after a reload. Clear all asks for Confirm clear, then removes them and sets the total to £0.00. The monthly chart draws one bar per month that has a dated expense. The chart does not print the amount on the bar. DevDone checks a bar sentence only when the model names the element to read.

The earlier category filter and GBP/USD toggle are not part of this plan.

## Run the shell

```bash
npm install
npm run dev
```

The dev server is http://127.0.0.1:5173. From the repository root, after `npm run build`:

```bash
export DEVDONE_MODEL_API_KEY=...
node dist/cli.js verify --issue 2 --repo bgorkem/devdone --url http://127.0.0.1:5173
```

Issue [#2](https://github.com/bgorkem/devdone/issues/2) is the stage 1 spec. A proven run exits 0. This command does not post a pull-request comment.

| Step | Stage | Acceptance criteria |
|---|---|---|
| 1 | App shell: "Finance Tracker" heading and empty "Expenses" area (implemented) | [steps/step-1.md](steps/step-1.md) |
| 2 | Expense entry form with validation (implemented) | [steps/step-2.md](steps/step-2.md) |
| 3 | Expense list with a running total (implemented) | [steps/step-3.md](steps/step-3.md) |
| 4 | Persist expenses in `localStorage`, "Clear all" (implemented) | [steps/step-4.md](steps/step-4.md) |
| 5 | Monthly bar chart (implemented) | [steps/step-5.md](steps/step-5.md) |

Stage 5 is GitHub issue [#19](https://github.com/bgorkem/devdone/issues/19). After adding dated expenses, the chart should show a bar for each month. With no dated expenses, it shows "No spending yet".

The mock app remains a separate way to try the CLI: [mock/README.md](../../mock/README.md).
