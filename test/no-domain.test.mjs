import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { MCP_TOOLS } from "../dist/tools.js";

test("the CLI source has no finance-tracker field names or storage key", async () => {
  const files = await walk("src");
  const banned = /\bAmount\b|\bCategory\b|Add expense|devdone-finance|\bFood\b|\bTransport\b|Finance Tracker|£|localStorage\.removeItem/;
  const hits = [];
  for (const file of files) {
    const text = await readFile(file, "utf8");
    if (banned.test(text)) hits.push(file);
  }
  assert.deepEqual(hits, []);
});

test("the tool boundary is the six primitives and nothing is served as MCP yet", () => {
  assert.deepEqual([...MCP_TOOLS], ["locate", "fill", "click", "read", "reload", "count"]);
});

async function walk(dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await walk(full)));
    else if (entry.name.endsWith(".ts")) out.push(full);
  }
  return out;
}
