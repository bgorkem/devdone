import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { agentMapper } from "../dist/agent.js";
import { emptyCache } from "../dist/cache.js";
import { Budget } from "../dist/model.js";
import { parseCriteria } from "../dist/parse-criteria.js";
import { finance } from "./finance/browser.mjs";

const planner = pathToFileURL(path.resolve("test/fixtures/planner.html")).href;
const repeated = pathToFileURL(path.resolve("test/fixtures/repeated-labels.html")).href;
const rows = pathToFileURL(path.resolve("test/fixtures/rows.html")).href;
const twoConfirms = pathToFileURL(path.resolve("test/fixtures/two-confirms.html")).href;
const listRows = pathToFileURL(path.resolve("test/fixtures/list-rows.html")).href;
const sameName = pathToFileURL(path.resolve("test/fixtures/same-name-confirm.html")).href;
const rowAction = pathToFileURL(path.resolve("test/fixtures/row-action.html")).href;

const addModel = {
  async complete(req) {
    if (req.kind === "disambiguate") return { json: { unresolved: true }, tokens: 1 };
    if (/\badded\b/i.test(req.text ?? "")) {
      const named = /^(\d+)\s+(.+?)\s+were added$/i.exec(req.text ?? "");
      return {
        json: {
          intent: "add-item",
          item: { name: named?.[2] ?? "part", value: Number(named?.[1] ?? 1), unit: "item" },
        },
        tokens: 4,
      };
    }
    return { json: { unresolved: true }, tokens: 1 };
  },
};

async function run(url, text, ctx = {}) {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  try {
    return await agentMapper.run(page, { url, cache: emptyCache(), overlay: false, ...ctx }, parseCriteria(text)[0]);
  } finally {
    await browser.close();
  }
}

test("an unrelated form with a dialog and a delayed result uses the same planner", async () => {
  const result = await run(
    planner,
    'Given 2 bolts were added, then the "bolts" row shows "2".',
    { model: addModel, budget: new Budget(8000) },
  );
  assert.equal(result.verdict, "pass", result.detail);
});

test("reordered finance fields still add from the live page", async t => {
  const { run, page } = await finance(t);
  await page.addInitScript(() => {
    const reorder = () => {
      const form = document.querySelector("form");
      if (!form || form.dataset.reordered) return;
      const labels = [...form.querySelectorAll(":scope > label")];
      if (labels.length < 2) return;
      form.insertBefore(labels[1], labels[0]);
      form.dataset.reordered = "1";
    };
    new MutationObserver(reorder).observe(document, { childList: true, subtree: true });
  });
  const result = await run('Given £20 Food was added, then the text "£20.00, Food" is visible.', {
    cache: emptyCache(),
    model: {
      async complete(req) {
        if (req.text === "£20 Food was added") {
          return { json: { intent: "add-item", item: { name: "Food", value: 20, unit: "pound" } }, tokens: 3 };
        }
        return { json: { unresolved: true }, tokens: 1 };
      },
    },
    budget: new Budget(8000),
  });
  assert.equal(result.verdict, "pass", result.detail);
  assert.equal(await page.getByRole("textbox", { name: "Amount", exact: true }).inputValue(), "");
});

test("a value from another row cannot prove the named row", async () => {
  const result = await run(rows, 'Given the page loads, then the "bolts" row shows "2".');
  assert.equal(result.verdict, "fail", result.detail);
  const subject = await run(rows, 'Given the page loads, then the "bolts" row shows "3".');
  assert.equal(subject.verdict, "fail", subject.detail);
});

test("two newly revealed confirmations stay ambiguous even if the dialog text changes", async () => {
  const result = await run(
    twoConfirms,
    'Given 2 bolts were added, then the "bolts" row shows "2".',
    { model: addModel, budget: new Budget(8000) },
  );
  assert.equal(result.verdict, "unmapped", result.detail);
  assert.match(result.detail ?? "", /ambiguous/);
});

test("list items and row headers can prove a same-row value", async () => {
  const list = await run(listRows, 'Given the page loads, then the "screws" row shows "2".');
  assert.equal(list.verdict, "pass", list.detail);
  const header = await run(rows, 'Given the page loads, then the "washers" row shows "4".');
  assert.equal(header.verdict, "pass", header.detail);
  const partial = await run(listRows, 'Given the page loads, then the "bolts" row shows "2".');
  assert.equal(partial.verdict, "fail", partial.detail);
  const phrase = await run(listRows, 'Given the page loads, then the "red bolts" row shows "5".');
  assert.equal(phrase.verdict, "pass", phrase.detail);
});

test("a newly revealed row action is not treated as a confirmation", async () => {
  const result = await run(
    rowAction,
    'Given 2 bolts were added, then the "bolts" row shows "2".',
    { model: addModel, budget: new Budget(8000) },
  );
  assert.equal(result.verdict, "pass", result.detail);
});

test("a newly revealed button that reuses an existing name stays ambiguous", async () => {
  const result = await run(
    sameName,
    'Given 2 bolts were added, then the "bolts" row shows "2".',
    { model: addModel, budget: new Budget(8000) },
  );
  assert.equal(result.verdict, "unmapped", result.detail);
  assert.match(result.detail ?? "", /ambiguous/);
});

test("repeated labels stay an explicit ambiguity gap", async () => {
  const result = await run(
    repeated,
    'Given the name is "washer", then the form is visible.',
  );
  assert.equal(result.verdict, "unmapped", result.detail);
  assert.match(result.detail ?? "", /ambiguous/);
});

test("an exhausted action budget is an explicit gap", async () => {
  const result = await run(
    planner,
    'Given 2 bolts were added, then the "bolts" row shows "2".',
    { model: addModel, budget: new Budget(8000), actionLimit: 2 },
  );
  assert.equal(result.verdict, "unmapped", result.detail);
  assert.match(result.detail ?? "", /budget exhausted/);
});
