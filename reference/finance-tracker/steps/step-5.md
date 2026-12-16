# Step 5: Filter the expense list by category

Stage branch: `step-5` (suggested PR branch name: `feat/category-filter`)

## Acceptance criteria

- Given expenses of £20 Food, £15 Transport and £10 Food, when the filter is set to Food, then only the 2 Food rows show and the visible total reads £30.00.
- Given the filter is Food, when it is set back to All, then all 3 rows show and the total reads £45.00.
- Given the filter is set to a category with no expenses, then "No expenses in this category" is shown.

## UI after this step

A category dropdown above the list.
