import assert from "node:assert/strict";
import { test } from "node:test";
import { finance } from "./browser.mjs";

test("the model must name the text it wants; a nearby amount is not substituted", async t => {
  const { run, page } = await finance(t);
  await page.addInitScript(() => localStorage.setItem("devdone-finance-expenses",
    JSON.stringify([{ amount: 35, category: "Food" }, { amount: 7, category: "Travel" }])));
  const model = {
    async complete(req) {
      const text = req.text?.includes("35") ? "Total £35.00" : "Total £42.00";
      if (req.clause === "given") return { json: { op: "check", target: { role: "heading", name: "Finance Tracker" }, expect: "visible" }, tokens: 1 };
      return { json: { op: "check", target: { text }, expect: "visible" }, tokens: 1 };
    },
  };
  assert.equal((await run("Given the page loads, then the total is 35.", { model })).verdict, "fail");
  assert.equal((await run("Given the page loads, then the total is 42.", { model })).verdict, "pass");
});

test("a missing element the model named cannot pass", async t => {
  const { run, page } = await finance(t);
  await page.addInitScript(() => {
    new MutationObserver(() => document.querySelectorAll("form,table").forEach(el => el.remove()))
      .observe(document, { childList: true, subtree: true });
  });
  const model = {
    async complete() {
      return { json: { op: "check", target: { role: "textbox", name: "Amount" }, expect: "visible" }, tokens: 1 };
    },
  };
  const result = await run("Given the page loads, then the form is shown.", { model });
  assert.equal(result.verdict, "fail");
});
