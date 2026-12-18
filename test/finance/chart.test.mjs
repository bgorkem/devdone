import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { parseCriteria } from "../../dist/parse-criteria.js";
import { finance } from "./browser.mjs";

test("Finance Tracker stage 5 measures the drawn monthly bars", async t => {
  const criteria = parseCriteria(await readFile("reference/finance-tracker/steps/step-5.md", "utf8"));
  assert.equal(criteria.length, 3);
  for (const criterion of criteria) {
    const { run } = await finance(t);
    const result = await run(criterion.raw);
    assert.equal(result.verdict, "pass", `${criterion.raw}\n${result.detail}`);
  }
});

test("a shortened March bar fails even when the month label is still March", async t => {
  const { run, page } = await finance(t);
  await page.addInitScript(() => {
    const shrink = () => {
      const months = [...document.querySelectorAll(".chart-month")];
      const index = months.findIndex((el) => el.textContent === "March");
      const bar = document.querySelectorAll(".chart-bar")[index];
      if (bar instanceof HTMLElement) bar.style.height = "40px";
    };
    new MutationObserver(shrink).observe(document, { childList: true, subtree: true });
  });
  const result = await run(`Given the form is shown
When enter "1200" in the amount field and enter "Travel" in the category field and enter "2026-03-02" in the date field and "Add expense" is clicked
Then the March bar shows £1200`);
  assert.equal(result.verdict, "fail", result.detail);
});

test("a skipped month cannot prove the chart", async t => {
  const { run } = await finance(t);
  const result = await run(`Given the form is shown
When enter "1200" in the amount field and enter "Travel" in the category field and enter "2026-03-02" in the date field and "Add expense" is clicked
Then the February bar shows £400`);
  assert.notEqual(result.verdict, "pass", result.detail);
});
