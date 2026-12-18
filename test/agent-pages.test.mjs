import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { agentMapper } from "../dist/agent.js";
import { emptyCache } from "../dist/cache.js";
import { Budget, ModelFailure } from "../dist/model.js";
import { parseCriteria } from "../dist/parse-criteria.js";

const hello = pathToFileURL(path.resolve("test/fixtures/hello.html")).href;
const twoFields = pathToFileURL(path.resolve("test/fixtures/two-fields.html")).href;

async function run(url, criterion, ctx) {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  try {
    return await agentMapper.run(page, { url, cache: emptyCache(), ...ctx }, criterion);
  } finally {
    await browser.close();
  }
}

test("a model timeout falls back to a generic rule", async () => {
  const [criterion] = parseCriteria('Given the page loads, when the page is reloaded, then the text "Hello" is visible.');
  const result = await run(hello, criterion, {
    model: {
      async complete() {
        throw new ModelFailure("timed out");
      },
    },
    budget: new Budget(8000),
  });
  assert.equal(result.verdict, "pass", result.detail);
});

test("a model timeout on an unknown phrase is an unmapped model failure", async () => {
  const [criterion] = parseCriteria('Given the page loads, when 2 widgets were added, then the text "Hello" is visible.');
  const result = await run(hello, criterion, {
    model: {
      async complete() {
        throw new ModelFailure("timed out");
      },
    },
    budget: new Budget(8000),
  });
  assert.equal(result.verdict, "unmapped");
  assert.match(result.detail ?? "", /^model failure: timed out$/);
});

test("the token budget stops further model calls and the rule still runs", async () => {
  const [criterion] = parseCriteria('Given the page loads, when the page is reloaded, then the text "Hello" is visible.');
  let calls = 0;
  const result = await run(hello, criterion, {
    budget: new Budget(60),
    model: {
      async complete(req) {
        calls += 1;
        if (req.text === "the page is reloaded") return { json: { intent: "reload" }, tokens: 50 };
        return { json: { unresolved: true }, tokens: 10 };
      },
    },
  });
  assert.equal(result.verdict, "pass", result.detail);
  assert.equal(calls, 2);
});

test("an ambiguous control is confirmed once by the model", async () => {
  const [criterion] = parseCriteria('Given the page loads, when 2 widgets were added, then the text "2/widgets" is visible.');
  let disambiguations = 0;
  const result = await run(twoFields, criterion, {
    budget: new Budget(8000),
    model: {
      async complete(req) {
        if (req.kind === "disambiguate") {
          disambiguations += 1;
          const wanted = req.purpose === "value-field" ? "Title" : "Subtitle";
          const found = (req.candidates ?? []).find((candidate) => candidate.name === wanted);
          if (!found) return { json: { unresolved: true }, tokens: 1 };
          return { json: { index: found.index }, tokens: 1 };
        }
        if (req.text === "2 widgets were added") {
          return {
            json: {
              intent: "add-item",
              item: { name: "widgets", value: 2, unit: "item" },
              fields: { value: { purpose: "value-field" }, name: { purpose: "name-field" } },
              target: { purpose: "submit-add" },
            },
            tokens: 5,
          };
        }
        return { json: { unresolved: true }, tokens: 1 };
      },
    },
  });
  assert.equal(result.verdict, "pass", result.detail);
  assert.equal(disambiguations, 2);
});
