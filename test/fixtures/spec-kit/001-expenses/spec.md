# Feature Specification: Expense Tracker

**Feature Branch**: `001-expenses`

**Created**: 2026-12-23

**Status**: Draft

**Input**: User description: "Track personal expenses in the browser"

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Add an expense (Priority: P1)

A person records a dated expense so the list and total stay current.

**Why this priority**: Adding expenses is the core journey.

**Independent Test**: Open the app, add one expense, and confirm the row and total.

**Acceptance Scenarios**:

1. **Given** the form is shown, **When** amount 20, category Food and a date are entered and "Add expense" is clicked, **Then** a confirmation appears and the form clears
2. **Given** the amount is empty or zero, **When** "Add expense" is clicked, **Then** an error is shown and nothing is added

```
1. **Given** this fenced scenario, **When** it is ignored, **Then** it is not parsed
- **FR-099**: System MUST ignore fenced requirements
- What happens when a fence contains an edge case?
```

---

### User Story 2 - Review spending (Priority: P2)

A person reviews saved expenses after a reload.

**Why this priority**: Persistence is required after the first successful add.

**Independent Test**: Add expenses, reload, and confirm the rows remain.

**Acceptance Scenarios**:

1. **Given** dated January and March expenses, **When** the page is reloaded, **Then** both expense rows are still shown

---

## User Story 3 - Clear the list

A person clears every saved expense after confirming.

**Acceptance Scenarios**:

1. **Given** the list has expenses, **When** "Clear all" is clicked and "Confirm clear" is clicked, **Then** the list is empty and the total reads £0.00

### Edge Cases

- What happens when the amount is negative?
- How does the system handle a missing date?
- **Given** the list is empty, **When** "Clear all" is clicked, **Then** the confirm dialog stays hidden
- WHEN the stored data is corrupt, the system shall start with an empty list
- System MUST keep the previous total if a save fails

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: System MUST persist expenses in the browser
- **FR-002**: System MUST show a running total of saved expenses
- **FR-003**: Users MUST be able to clear every saved expense
- **FR-004**: When the amount is empty or zero, the system MUST reject the expense
- **FR-005**: IF the date is missing, THEN the system MUST keep the form open
- **FR-006**: WHILE the confirm dialog is open, the system MUST block further edits
- **FR-007**: WHERE monthly totals are shown, the system MUST group expenses by month
- **FR-008**: Make the layout look polished on a small screen

### Key Entities

- **Expense**: A dated amount with a category and an optional note

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Users can add an expense in under 30 seconds

## Assumptions

- Amounts are stored and shown in GBP
