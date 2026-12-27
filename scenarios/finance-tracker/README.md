# Finance Tracker

[All apps](../README.md) · [Two requirements](../finance.md) · [Recorded results](../../docs/benchmark-v0.2.0.md#original-apps)

The `finance` scenario adds a £20 Food expense and checks the list and total. It then reloads the same browser tab and checks both again. See the [React form and list](src/App.tsx) and [expense helpers](src/expenses.ts).

From the DevDone repository root, run only this app with both models after [configuring the comparison budget and API key](../README.md#compare-two-models).

```sh
npm run compare -- --finance-tracker
```

For a single live model, follow the [live verification instructions](../../README.md#run-a-live-verification). That command uses provider credit.
