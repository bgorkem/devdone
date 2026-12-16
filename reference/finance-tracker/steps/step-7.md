# Step 7: Toggle amounts between GBP and USD

Stage branch: `step-7` (suggested PR branch name: `feat/currency-toggle`)

## Acceptance criteria

- Given the total is £35.00, when USD is selected, then the total, the list amounts and the chart labels show dollar amounts converted at the fixed demo rate.
- Given USD is selected, when GBP is selected, then all amounts return to pounds.
- Given USD is selected, when the page is reloaded, then USD is still selected.

## UI after this step

A GBP/USD switch in the header, with every amount changing together.
