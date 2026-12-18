# Step 5: Read monthly spending from the bar chart

Stage branch: `step-5` (suggested PR branch name: `feat/monthly-chart`). GitHub issue: #19.

## Acceptance criteria

The chart draws one bar per month and prints the month name. The bars carry no value text. DevDone checks the month name the model names, and the expense row that records the amount.

- Given the form is shown, when enter "400" in the amount field and enter "Rent" in the category field and enter "2026-01-15" in the date field and "Add expense" is clicked, then the text "January" is visible and the text "£400.00, Rent" is visible.
- Given the form is shown, when enter "400" in the amount field and enter "Rent" in the category field and enter "2026-01-15" in the date field and "Add expense" is clicked and enter "1200" in the amount field and enter "Travel" in the category field and enter "2026-03-02" in the date field and "Add expense" is clicked, then the text "January" is visible and the text "March" is visible and the text "£400.00, Rent" is visible and the text "£1200.00, Travel" is visible.
- Given the page loads, then the text "No spending yet" is visible.

## UI after this step

A monthly bar chart under the expense list. The vertical axis is labelled in pounds. Each bar is identified by its month. The bar height is the amount. Bars carry no value text.
