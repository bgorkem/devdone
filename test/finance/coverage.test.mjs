import assert from "node:assert/strict";
import { test } from "node:test";
import { overallVerdict } from "../../dist/types.js";
import { finance } from "./browser.mjs";

test("Finance Tracker: intermediate checks run before the next action", async t => {
  const {run} = await finance(t);
  const result = await run(`Given the page loads
When "Clear all" is clicked
Then the "Confirm clear" button is visible
When "Confirm clear" is clicked
Then the text "Confirm clear" is not visible`);
  assert.equal(result.verdict, "pass", result.detail);
  assert.deepEqual(result.steps.map(s => s.line), [1,2,3,4,5]);
  assert.equal(overallVerdict([result]), "pass");
  result.steps.splice(2, 1);
  assert.equal(overallVerdict([result]), "unmapped");
});

test("Finance Tracker: an unsupported testing instruction blocks proof", async t => {
  const {run} = await finance(t);
  const result = await run(`Given the page loads, then the heading "Finance Tracker" is visible.
## Testing steps
1. Compare the exported spreadsheet with the displayed expenses.`);
  assert.equal(result.verdict, "unmapped");
  assert.equal(result.steps.at(-1).status, "unmapped");
  assert.match(result.detail, /line 3.*spreadsheet/);
});

test("Finance Tracker: a failed checkpoint leaves later steps explicitly blocked", async t => {
  const {run} = await finance(t);
  const result = await run(`Given the page loads
Then the total is 777
When the page is reloaded
Then the total is 0`);
  assert.deepEqual(result.steps.map(s => s.status), ["pass","fail","blocked","blocked"]);
});
