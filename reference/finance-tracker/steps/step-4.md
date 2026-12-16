# Step 4: Save expenses in the browser so they survive a reload

Stage branch: `step-4` (suggested PR branch name: `feat/persist-localstorage`)

## Acceptance criteria

- Given £20 Food and £15 Transport were added, when the page is reloaded, then both rows are still shown and the total still reads £35.00.
- Given saved expenses exist, when "Clear all" is clicked and confirmed, then the list is empty and the total reads £0.00.

## UI after this step

The same as step 3, plus a "Clear all" button.
