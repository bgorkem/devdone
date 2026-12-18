import assert from "node:assert/strict";
import { test } from "node:test";
import { criteriaKey, emptyCache, pieceKey } from "../../dist/cache.js";
import { finance } from "./browser.mjs";

test("rule, model and replay refuse ambiguous buttons without clicking either", async t => {
  const {page, run} = await finance(t);
  await page.addInitScript(() => {
    window.clicks = 0;
    document.addEventListener("click", () => window.clicks++);
    document.addEventListener("DOMContentLoaded", () => {
      const extra = document.createElement("button");
      extra.textContent = "Clear all";
      document.body.append(extra);
    });
  });
  const text = 'When "Clear all" is clicked, then the total is 0.';
  const click = {intent:"click", clause:"when", target:{name:"Clear all"}};
  const cache = emptyCache();
  cache.scenarios[criteriaKey(text)] = {pieces:{[pieceKey("when", '"Clear all" is clicked')]:click}};
  const model = {async complete() { return {json:click, tokens:1}; }};
  for (const options of [{}, {model}, {cache}]) {
    const result = await run(text, options);
    assert.equal(result.verdict, "unmapped", result.detail);
    assert.equal(await page.evaluate(() => window.clicks), 0);
  }
});

test("exact field targeting writes the Note textarea, not the single-line field", async t => {
  const {run, page} = await finance(t);
  const result = await run('Given the note is "lunch", then the form is visible.');
  assert.equal(result.verdict, "pass", result.detail);
  assert.equal(await page.getByRole("textbox", { name: "Note", exact: true }).inputValue(), "lunch");
  assert.equal(await page.getByRole("textbox", { name: "Category", exact: true }).inputValue(), "");
});

test("a filled Note textarea is still the unique Note field", async t => {
  const {run, page} = await finance(t);
  const result = await run('Given the note is "lunch", then the form has a field "Note".');
  assert.equal(result.verdict, "pass", result.detail);
  assert.equal(await page.getByRole("textbox", { name: "Note", exact: true }).inputValue(), "lunch");
});

test("a Given conjunction still fills each named field", async t => {
  const {run, page} = await finance(t);
  const result = await run('Given the amount is "20" and the category is "Food", then the form is visible.');
  assert.equal(result.verdict, "pass", result.detail);
  assert.equal(await page.getByRole("textbox", { name: "Amount", exact: true }).inputValue(), "20");
  assert.equal(await page.getByRole("textbox", { name: "Category", exact: true }).inputValue(), "Food");
});

test("the Date field can be filled by its accessible name", async t => {
  const {run, page} = await finance(t);
  const result = await run('Given the date is "2026-12-18", then the form has a field "Date".');
  assert.equal(result.verdict, "pass", result.detail);
  assert.equal(await page.getByLabel("Date").inputValue(), "2026-12-18");
});
