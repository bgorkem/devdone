import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { agent } from "../dist/agent.js";
import { parseCriteria } from "../dist/parse-criteria.js";

const table = pathToFileURL(path.resolve("test/fixtures/table.html")).href;
const related = pathToFileURL(path.resolve("test/fixtures/related-roles.html")).href;

async function run(criterion, model, url = table) {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  try {
    return await agent.prove(page, { url, overlay: false, model }, criterion);
  } finally {
    await browser.close();
  }
}

test("a shortened row name still finds the visible cell", async () => {
  const [criterion] = parseCriteria('Given the page loads, then Ada is visible.');
  const result = await run(criterion, {
    async complete(req) {
      if (req.clause === "then") {
        return { json: { op: "check", target: { role: "row", name: "Ada" }, expect: "visible" }, tokens: 1 };
      }
      return { json: { op: "check", target: { role: "heading", name: "Board" }, expect: "visible" }, tokens: 1 };
    },
  });
  assert.equal(result.verdict, "pass", result.detail);
});

test("a textbox name can fill the matching search box", async () => {
  const [criterion] = parseCriteria('Given the page loads, when the user fills Search items with Ada, then Ada is visible.');
  const result = await run(criterion, {
    async complete(req) {
      if (req.clause === "when") {
        return { json: { op: "fill", target: { role: "textbox", name: "Search items" }, value: "Ada" }, tokens: 1 };
      }
      if (req.clause === "then") {
        return { json: { op: "check", target: { text: "Ada" }, expect: "visible" }, tokens: 1 };
      }
      return { json: { op: "check", target: { role: "heading", name: "Board" }, expect: "visible" }, tokens: 1 };
    },
  });
  assert.equal(result.verdict, "pass", result.detail);
});

test("a containing name that matches two rows stays ambiguous", async () => {
  const [criterion] = parseCriteria('Given the page loads, then Core is visible.');
  const result = await run(criterion, {
    async complete(req) {
      if (req.clause === "then") {
        return { json: { op: "check", target: { role: "row", name: "Core" }, expect: "visible" }, tokens: 1 };
      }
      return { json: { op: "check", target: { role: "heading", name: "Board" }, expect: "visible" }, tokens: 1 };
    },
  });
  assert.equal(result.verdict, "unmapped");
  assert.match(result.detail ?? "", /ambiguous element/);
});

test("a missed element gets one corrected model command", async () => {
  const [criterion] = parseCriteria('Given the page loads, then Ada is visible.');
  let thenCalls = 0;
  const result = await run(criterion, {
    async complete(req) {
      if (req.clause !== "then") {
        return { json: { op: "check", target: { role: "heading", name: "Board" }, expect: "visible" }, tokens: 1 };
      }
      thenCalls += 1;
      if (!req.repair) {
        return { json: { op: "check", target: { role: "heading", name: "Missing" }, expect: "visible" }, tokens: 1 };
      }
      assert.match(req.repair.reason, /not visible/);
      return { json: { op: "check", target: { role: "cell", name: "Ada" }, expect: "visible" }, tokens: 1 };
    },
  });
  assert.equal(result.verdict, "pass", result.detail);
  assert.equal(thenCalls, 2);
  assert.equal(result.modelCalls, 3);
});

test("a textbox value check reads the matching search box", async () => {
  const [criterion] = parseCriteria("Given the page loads, then the search value is Ada.");
  const result = await run(criterion, {
    async complete(req) {
      if (req.clause === "then") {
        return { json: { op: "check", target: { role: "textbox", name: "Search items" }, expect: "value", expected: "Ada" }, tokens: 1 };
      }
      return { json: { op: "check", target: { role: "heading", name: "Board" }, expect: "visible" }, tokens: 1 };
    },
  }, related);
  assert.equal(result.verdict, "pass", result.detail);
});

test("two related fill controls with the same name stay ambiguous", async () => {
  const [criterion] = parseCriteria("Given the page loads, when the user fills Filter with Core, then Board is visible.");
  const result = await run(criterion, {
    async complete(req) {
      if (req.clause === "when") {
        return { json: { op: "fill", target: { role: "textbox", name: "Filter" }, value: "Core" }, tokens: 1 };
      }
      return { json: { op: "check", target: { role: "heading", name: "Board" }, expect: "visible" }, tokens: 1 };
    },
  }, related);
  assert.equal(result.verdict, "unmapped");
  assert.match(result.detail ?? "", /ambiguous element/);
});

test("a row target is not filled through a search box", async () => {
  const [criterion] = parseCriteria("Given the page loads, when the user fills Query with Core, then Board is visible.");
  const result = await run(criterion, {
    async complete(req) {
      if (req.clause === "when") {
        return { json: { op: "fill", target: { role: "row", name: "Query" }, value: "Core" }, tokens: 1 };
      }
      return { json: { op: "check", target: { role: "heading", name: "Board" }, expect: "visible" }, tokens: 1 };
    },
  }, related);
  assert.equal(result.verdict, "unmapped");
  assert.match(result.detail ?? "", /no element|not visible/);
});

test("a text mismatch is not repaired into a pass", async () => {
  const [criterion] = parseCriteria('Given the page loads, then the heading text is Board.');
  let calls = 0;
  const result = await run(criterion, {
    async complete(req) {
      calls += 1;
      if (req.clause === "then") {
        return { json: { op: "check", target: { role: "heading", name: "Board" }, expect: "text", expected: "Other" }, tokens: 1 };
      }
      return { json: { op: "check", target: { role: "heading", name: "Board" }, expect: "visible" }, tokens: 1 };
    },
  });
  assert.equal(result.verdict, "fail");
  assert.match(result.detail ?? "", /read "Board", expected "Other"/);
  assert.equal(calls, 2);
});
