# Reference app: Finance Tracker (skeleton)

Planned example app for following DevDone step by step: a small personal finance tracker (Vite + React + TypeScript, plain CSS, `localStorage`, no backend; amounts stored in GBP and optionally displayed in USD at a fixed demo rate).

**Not built yet.** Only the acceptance criteria for the seven planned stages are here, in `steps/`, written as Given/When/Then so DevDone can read them in the same format as a GitHub issue. The stage branches (`step-1` ... `step-7`) will come after the CLI layout is settled.

| Step | Stage | Acceptance criteria |
|---|---|---|
| 1 | App shell: "Finance Tracker" heading and empty "Expenses" area | [steps/step-1.md](steps/step-1.md) |
| 2 | Expense entry form with validation | [steps/step-2.md](steps/step-2.md) |
| 3 | Expense list with a running total | [steps/step-3.md](steps/step-3.md) |
| 4 | Persist expenses in `localStorage`, "Clear all" | [steps/step-4.md](steps/step-4.md) |
| 5 | Filter the list by category | [steps/step-5.md](steps/step-5.md) |
| 6 | Bar chart of spending by category | [steps/step-6.md](steps/step-6.md) |
| 7 | GBP/USD display toggle at a fixed demo rate | [steps/step-7.md](steps/step-7.md) |

To try the CLI now, use the [mock app](../../mock/README.md) instead.
