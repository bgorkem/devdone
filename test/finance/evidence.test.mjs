import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { loadCache } from "../../dist/cache.js";
import { parseCriteria } from "../../dist/parse-criteria.js";
import { finance } from "./browser.mjs";

test("the committed scenarios still prove persistence and confirmed clear", async t => {
  const root = "reference/finance-tracker";
  const cache = await loadCache(`${root}/devdone-cache.json`);
  const criteria = parseCriteria(await readFile(`${root}/steps/step-4.md`, "utf8"));
  assert.equal(criteria.length, 2);
  for (const criterion of criteria) {
    const {run} = await finance(t);
    const result = await run(criterion.raw, {cache});
    assert.equal(result.verdict, "pass", result.detail);
  }
});

test("a row amount cannot prove the running total; neither can a weaker model assertion", async t => {
  const { run, page } = await finance(t);
  await page.addInitScript(() => localStorage.setItem("devdone-finance-expenses",
    JSON.stringify([{amount: 35, category: "Food"}, {amount: 7, category: "Travel"}])));
  const model = { async complete() { return {json:{intent:"number-equals", expected:35}, tokens:1}; } };
  const wrong = await run("Given the page loads, then the total is 35.", {model});
  assert.equal(wrong.verdict, "fail", wrong.detail);
  assert.match(wrong.detail, /42/);
  const right = await run("Given the page loads, then the total is 42.", {model});
  assert.equal(right.verdict, "pass", right.detail);
});

test("an absent form cannot be shown or cleared and a missing list cannot prove zero", async t => {
  const { run, page } = await finance(t);
  await page.addInitScript(() => {
    new MutationObserver(() => document.querySelectorAll("form,table").forEach(el => el.remove()))
      .observe(document, {childList:true,subtree:true});
  });
  for (const check of ["the form is shown", "the form is cleared", "the list shows 0 rows", "the page is reloaded"]) {
    const result = await run(`Given the page loads, then ${check}.`);
    assert.notEqual(result.verdict, "pass", check);
  }
});

test("a heading does not prove an empty area and mismatched quoted text cannot pass", async t => {
  const { run, page } = await finance(t);
  await page.addInitScript(() => localStorage.setItem("devdone-finance-expenses",
    JSON.stringify([{amount:35, category:"Food"}])));
  const model = { async complete() { return {json:{intent:"text-visible",expected:"Finance Tracker"},tokens:1}; } };
  assert.equal((await run('Given the page loads, then an empty area labelled "Expenses" is visible.')).verdict, "fail");
  assert.equal((await run('Given the page loads, then the text "Total £3" is visible.', {model})).verdict, "fail");
});
