import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { parseCriteria } from "../dist/parse-criteria.js";
import { splitConjunctions } from "../dist/mapper.js";
import { formatComment } from "../dist/report.js";
import { commentOnPr } from "../dist/comment.js";
import { overallVerdict } from "../dist/types.js";

test("unrelated checklists stay out; a trailing action cannot be certified externally", () => {
  const criteria = parseCriteria(`## Roadmap
- Build a demo
## Acceptance criteria
- Given the page loads, then the text "Hello" is visible
When the page is reloaded
## Release checklist
- Update docs`);
  assert.equal(criteria.length, 1);
  const [criterion] = criteria;
  assert.deepEqual(criterion.steps.map(s => s.clause), ["given", "then", "when"]);
  const steps = criterion.steps.map(s => ({...s, status:"pass"}));
  assert.equal(overallVerdict([{criterion, steps, verdict:"pass"}]), "unmapped");
});

test("parses single-line Given/When/Then bullets", () => {
  const c = parseCriteria('- Given an empty list, when £20 Food is added, then the list shows "£20.00, Food" and the total reads £20.00.');
  assert.equal(c.length, 1);
  assert.deepEqual(c[0].given, ["an empty list"]);
  assert.deepEqual(c[0].when, ["£20 Food is added"]);
  assert.deepEqual(c[0].then, ['the list shows "£20.00, Food" and the total reads £20.00']);
});

test("parses Given/Then without When, and multi-line criteria", () => {
  const c = parseCriteria('Given the page loads, then an empty area labelled "Expenses" is visible.\n\nGiven £20 Food\nWhen the page is reloaded\nThen both rows are still shown\nAnd the total still reads £35.00');
  assert.equal(c.length, 2);
  assert.deepEqual(c[0].when, []);
  assert.deepEqual(c[1].then, ["both rows are still shown", "the total still reads £35.00"]);
});

test("ignores headings and prose", () => {
  const c = parseCriteria('# Step 1\n\nSome prose with then in it.\n\n- Given the app is opened, when the page loads, then the heading "Finance Tracker" is visible.');
  assert.equal(c.length, 1);
});

test("multiline identity, quoted transitions, and nested test sections preserve coverage", () => {
  const [first, second] = parseCriteria(`Given the page loads
Then the text "Now, then later" is visible
Given the page loads
Then the text "Saved" is visible
## Testing steps
### Manual
1. Export transactions`);
  assert.notEqual(first.raw, second.raw);
  assert.deepEqual(first.then, ['the text "Now, then later" is visible']);
  assert.equal(second.steps.at(-1).clause, "unsupported");
  assert.equal(second.steps.at(-1).line, 7);
});

test("parses every reference step file and the mock criteria", async () => {
  const expected = { 1: 2, 2: 3, 3: 3, 4: 2, 5: 3, 6: 3, 7: 3 };
  for (const [n, count] of Object.entries(expected)) {
    const text = await readFile(`reference/finance-tracker/steps/step-${n}.md`, "utf8");
    assert.equal(parseCriteria(text).length, count, `step-${n}`);
  }
  assert.equal(parseCriteria(await readFile("mock/criteria.md", "utf8")).length, 5);
});

test("splits 'and' outside quotes only", () => {
  assert.deepEqual(splitConjunctions('the name is "Bulent" and the email is "not-an-email"'), ['the name is "Bulent"', 'the email is "not-an-email"']);
  assert.deepEqual(splitConjunctions('a confirmation "Welcome, Bulent!" appears and the form is cleared'), ['a confirmation "Welcome, Bulent!" appears', "the form is cleared"]);
});

test("comment is dry run by default", async () => {
  const out = await commentOnPr({ pr: 1, body: "hello" });
  assert.equal(out.posted, false);
});

test("comment heading says not proven unless all pass", () => {
  const md = formatComment({ url: "http://x", results: [], startedAt: "", finishedAt: "" });
  assert.match(md, /DevDone not proven/);
});
