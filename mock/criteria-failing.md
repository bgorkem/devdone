# Mock signup: criteria with one deliberate failure

Same mock page, but criterion 2 expects a heading that does not exist, to show a failed check.
This file is labelled as a failing demo on purpose.

- Given the app is opened, when the page loads, then the heading "Mock Signup" is visible.
- Given the app is opened, when the page loads, then the heading "Finance Tracker" is visible.
- Given the Name field is empty, when "Sign up" is clicked, then an error "Please enter your name" is shown.
