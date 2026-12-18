# Mock app

A tiny static sign-up page, separate from the finance tracker reference app, for trying the DevDone CLI.

During a run, the current Given, When, or Then clause appears in a dark label at the top-right of the page. It is easiest to follow with `--headed` or `--video`. The CLI draws that label (`src/overlay.ts`); this page does not.

- `index.html`: heading "Mock Signup", a form with Name and Email, a "Sign up" button, an error or confirmation message.
- `criteria.md`: five Given/When/Then criteria that should all pass.
- `criteria-failing.md`: three criteria, one of which deliberately expects the wrong heading, to show a failed check.

Set `DEVDONE_MODEL_API_KEY` in the environment before `verify`. The model is required.

```bash
npm run build
export DEVDONE_MODEL_API_KEY=...
node dist/cli.js verify --file mock/criteria.md --url mock/index.html --out .devdone/mock
node dist/cli.js verify --file mock/criteria-failing.md --url mock/index.html --out .devdone/mock-failing --video

# Demo run you can watch: show the browser and pause 1 second between steps.
node dist/cli.js verify --file mock/criteria.md --url mock/index.html --headed --delay 1000 --video
```
