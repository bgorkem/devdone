import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium } from "playwright";
import { agent } from "../dist/agent.js";
import { parseSpecKit } from "../dist/parsers/index.js";

// Synthetic reproductions of a v1 defect, not historical model traces or
// acceptance tests for the future evaluator. The page never changes.
const url = new URL("./fixtures/fx/unchanged.html", import.meta.url).href;
const criteria = parseSpecKit({ text: `## Functional Requirements
- **FR-002**: When I select G10, the system MUST show 4/5
- **FR-003**: When I select Cross, the system MUST show 1/5
- **FR-006**: When I add NZD/USD to G10, the system MUST show 6/6` });

test("legacy characterization: visibility can mask missing actions and wrong counts", async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  for (const [id, name, required, repair] of [
    ["FR-002", "G10", "4/5", true],
    ["FR-003", "Cross", "1/5", true],
    ["FR-006", "Group", "6/6", true],
    ["FR-006", "Group", "6/6", false],
  ]) {
    const page = await browser.newPage();
    try {
      const criterion = criteria.find(c => c.specId === id);
      const model = {
        async complete(request) {
          let target = { role: "status", name: "Watchlist count" };
          if (request.clause === "when") target = { role: name === "Group" ? "combobox" : "button", name };
          else if (repair && !request.repair) target = { text: required };
          return { json: { op: "check", target, expect: "visible" }, tokens: 1 };
        },
      };
      const result = await agent.prove(page, { url, model, overlay: false }, criterion);
      const actual = await page.getByRole("status").innerText();
      assert.equal(actual, "5/5");
      assert.notEqual(actual, required);
      assert.equal(result.modelCalls, repair ? 3 : 2);
      assert.equal(result.verdict, "pass", "known v1 false positive");
    } finally {
      await page.close();
    }
  }
});
