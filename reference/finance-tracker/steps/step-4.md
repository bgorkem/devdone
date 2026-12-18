# Step 4: Save expenses in the browser so they survive a reload

Stage branch: `step-4` (suggested PR branch name: `feat/persist-localstorage`)

## Acceptance criteria

Same step, phrased so the current DevDone rule table can check it. Clear all asks for Confirm clear before the saved list is removed.

- Given £20 Food was added and £15 Transport was added, when the page is reloaded, then the text "£20.00, Food" is visible and the text "£15.00, Transport" is visible and the text "Total £35.00" is visible.
- Given £20 Food was added, when "Clear all" is clicked and "Confirm clear" is clicked, then the list shows 0 rows and the text "Total £0.00" is visible.

## UI after this step

The same as step 3, plus a "Clear all" button.
