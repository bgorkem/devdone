import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { test } from "node:test";
import { chromium } from "playwright";
import { agentMapper } from "../dist/agent.js";
import { parseCriteria } from "../dist/parse-criteria.js";

async function open(t, file) {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  const url = pathToFileURL(path.resolve(file)).href;
  return {
    page,
    run(text) {
      return agentMapper.run(page, { url, overlay: false }, parseCriteria(text)[0]);
    },
  };
}

test("a correctly drawn March bar passes by measurement", async t => {
  const { run } = await open(t, "test/fixtures/bars.html");
  const result = await run("Given the page loads, then the March bar shows £1200.");
  assert.equal(result.verdict, "pass", result.detail);
});

test("a short March bar fails even when the label and April bar say 1200", async t => {
  const { run } = await open(t, "test/fixtures/bars-lie.html");
  const result = await run("Given the page loads, then the March bar shows £1200.");
  assert.equal(result.verdict, "fail", result.detail);
  assert.match(result.detail ?? "", /March/);
});

test("a missing month or an unreadable axis cannot pass", async t => {
  const missing = await open(t, "test/fixtures/bars.html");
  const skipped = await missing.run("Given the page loads, then the February bar shows £400.");
  assert.notEqual(skipped.verdict, "pass", skipped.detail);

  const unread = await open(t, "test/fixtures/bars-no-axis.html");
  const axis = await unread.run("Given the page loads, then the March bar shows £1200.");
  assert.notEqual(axis.verdict, "pass", axis.detail);
});
