# Mock signup: acceptance criteria

Sample criteria for the mock page (`mock/index.html`). All of these should pass.

- Given the app is opened, when the page loads, then the heading "Mock Signup" is visible.
- Given the form is shown, then it has a field labelled "Name" and a field labelled "Email" and a "Sign up" button.
- Given the Name field is empty, when "Sign up" is clicked, then an error "Please enter your name" is shown.
- Given the name is "Bulent" and the email is "not-an-email", when "Sign up" is clicked, then an error "Please enter a valid email" is shown.
- Given the name is "Bulent" and the email is "bulent@example.com", when "Sign up" is clicked, then a confirmation "Welcome, Bulent!" appears and the form is cleared.
