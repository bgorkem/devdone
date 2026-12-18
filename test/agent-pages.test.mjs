import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { agent } from "../dist/agent.js";
import { Budget, ModelFailure } from "../dist/model.js";
import { parseCriteria } from "../dist/parse-criteria.js";

const hello = pathToFileURL(path.resolve("test/fixtures/hello.html")).href;

async function run(url, criterion, ctx) {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  try {
    return await agent.prove(page, { url, overlay: false, ...ctx }, criterion);
  } finally {
    await browser.close();
  }
}

test("a model timeout is an unmapped model failure", async () => {
  const [criterion] = parseCriteria('Given the page loads, then the text "Hello" is visible.');
  const result = await run(hello, criterion, {
    model: { async complete() { throw new ModelFailure("timed out"); } },
    budget: new Budget(8000),
  });
  assert.equal(result.verdict, "unmapped");
  assert.match(result.detail ?? "", /^model failure: timed out$/);
});

test("the token budget stops further model calls", async () => {
  const [criterion] = parseCriteria('Given the page loads, when the page is reloaded, then the text "Hello" is visible.');
  let calls = 0;
  const result = await run(hello, criterion, {
    budget: new Budget(10),
    model: {
      async complete() {
        calls += 1;
        return { json: { op: "reload" }, tokens: 10 };
      },
    },
  });
  assert.equal(result.verdict, "unmapped");
  assert.match(result.detail ?? "", /budget/);
  assert.equal(calls, 1);
});

test("the model receives the current page with the clause", async () => {
  const [criterion] = parseCriteria('Given the page loads, then the text "Hello" is visible.');
  let seen = "";
  const result = await run(hello, criterion, {
    model: {
      async complete(req) {
        seen = req.page ?? "";
        if (req.clause === "then") return { json: { op: "check", target: { text: "Hello" }, expect: "visible" }, tokens: 1 };
        return { json: { op: "check", target: { role: "heading", name: "Hello" }, expect: "visible" }, tokens: 1 };
      },
    },
  });
  assert.equal(result.verdict, "pass", result.detail);
  assert.match(seen, /Hello/);
});

test("Then cannot click", async () => {
  const [criterion] = parseCriteria('Given the page loads, then the text "Hello" is visible.');
  const result = await run(hello, criterion, {
    model: {
      async complete(req) {
        if (req.clause === "then") return { json: { op: "click", target: { role: "button", name: "Save" } }, tokens: 1 };
        return { json: { op: "check", target: { role: "heading", name: "Hello" }, expect: "visible" }, tokens: 1 };
      },
    },
  });
  assert.equal(result.verdict, "unmapped");
  assert.equal(result.steps[1].status, "unmapped");
});
