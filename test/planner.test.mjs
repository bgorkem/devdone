import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { agent } from "../dist/agent.js";
import { parseCriteria } from "../dist/parse-criteria.js";

const hello = pathToFileURL(path.resolve("test/fixtures/hello.html")).href;
async function run(url, text, ctx = {}) {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  try {
    return await agent.prove(page, { url, overlay: false, ...ctx }, parseCriteria(text)[0]);
  } finally {
    await browser.close();
  }
}

test("an add-item phrase is not executed unless the model names elements", async () => {
  const result = await run(hello, 'Given 2 bolts were added, then the text "Hello" is visible.', {
    model: { async complete() { return { json: { intent: "add-item", item: { name: "bolts", value: 2 } }, tokens: 1 }; } },
  });
  assert.equal(result.verdict, "unmapped");
});

test("two elements with the same role and name are not clicked", async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  try {
    await page.addInitScript(() => {
      window.clicks = 0;
      document.addEventListener("DOMContentLoaded", () => {
        for (const label of ["Save", "Save"]) {
          const button = document.createElement("button");
          button.textContent = label;
          button.addEventListener("click", () => { window.clicks += 1; });
          document.body.append(button);
        }
      });
    });
    const result = await agent.prove(page, {
      url: hello,
      overlay: false,
      model: {
        async complete(req) {
          if (req.clause === "when") return { json: { op: "click", target: { role: "button", name: "Save" } }, tokens: 1 };
          return { json: { op: "check", target: { role: "heading", name: "Hello" }, expect: "visible" }, tokens: 1 };
        },
      },
    }, parseCriteria('Given the page loads, when "Save" is clicked, then the text "Hello" is visible.')[0]);
    assert.equal(result.verdict, "unmapped", result.detail);
    assert.equal(await page.evaluate(() => window.clicks), 0);
  } finally {
    await browser.close();
  }
});

test("a check reads only the element the model named", async () => {
  const model = {
    async complete(req) {
      if (req.clause === "given") return { json: { op: "check", target: { role: "heading", name: "Hello" }, expect: "visible" }, tokens: 1 };
      return { json: { op: "check", target: { text: req.text.includes("missing") ? "missing" : "Hello" }, expect: "visible" }, tokens: 1 };
    },
  };
  assert.equal((await run(hello, 'Given the page loads, then the text "Hello" is visible.', { model })).verdict, "pass");
  assert.equal((await run(hello, 'Given the page loads, then the text "missing" is visible.', { model })).verdict, "fail");
});
