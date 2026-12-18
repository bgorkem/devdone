import assert from "node:assert/strict";
import { test } from "node:test";
import { finance } from "./browser.mjs";

const click = { op: "click", clause: "when", target: { role: "button", name: "Clear all" } };

test("a model refuses two buttons with the same name", async t => {
  const { page, run } = await finance(t);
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
  const model = { async complete() { return { json: click, tokens: 1 }; } };
  const result = await run(text, { model });
  assert.equal(result.verdict, "unmapped", result.detail);
  assert.equal(await page.evaluate(() => window.clicks), 0);
});

test("the model can name the Note field, and a second call can name Category", async t => {
  const { run, page } = await finance(t);
  const model = {
    async complete(req) {
      if (req.text?.includes("category")) {
        return { json: { op: "fill", target: { role: "textbox", name: "Category" }, value: "Food" }, tokens: 1 };
      }
      if (req.clause !== "then") {
        return { json: { op: "fill", target: { role: "textbox", name: "Note" }, value: "lunch" }, tokens: 1 };
      }
      return { json: { op: "check", target: { role: "heading", name: "Finance Tracker" }, expect: "visible" }, tokens: 1 };
    },
  };
  const result = await run('Given the note is "lunch" and the category is "Food", then the form is visible.', { model });
  assert.equal(result.verdict, "pass", result.detail);
  assert.equal(await page.getByRole("textbox", { name: "Note", exact: true }).inputValue(), "lunch");
  assert.equal(await page.getByRole("textbox", { name: "Category", exact: true }).inputValue(), "Food");
});
