# Step 2: Add an expense entry form

Stage branch: `step-2` (suggested PR branch name: `feat/expense-form`)

## Acceptance criteria

These lines mean the same step, written so the current DevDone rule table can check them. An empty or zero amount shows an error and adds nothing. A valid entry shows a confirmation and clears the form. DevDone enters the fixed date 2026-12-18.

- Given the form is shown, then it has a field labelled "Amount" and a field labelled "Category" and a field labelled "Date" and a field labelled "Note" and an "Add expense" button.
- Given the amount is empty, when "Add expense" is clicked, then an error is shown.
- Given the amount is "20" and the category is "Food" and the date is "2026-12-18", when "Add expense" is clicked, then a confirmation is shown and the form is cleared.

## UI after this step

The form above the empty expenses panel.
