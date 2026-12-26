import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";

test("the CLI source has no Finance or FX fixture literals", async () => {
  const files = await walk("src");
  const banned = /\bAmount\b|\bCategory\b|Add expense|devdone-finance|\bFood\b|\bTransport\b|Finance Tracker|£|localStorage\.removeItem|[Ww]atchlist|\bG10\b|(?:EUR|GBP|NZD)\/(?:USD|GBP)/;
  const hits = [];
  for (const file of files) {
    const text = await readFile(file, "utf8");
    if (banned.test(text)) hits.push(file);
  }
  assert.deepEqual(hits, []);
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
