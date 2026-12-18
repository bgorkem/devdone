import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { loadCache } from "../dist/cache.js";

test("a cache that stored steps under the DOM hash keeps those steps", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "devdone-legacy-"));
  const file = path.join(dir, "cache.json");
  await writeFile(
    file,
    JSON.stringify({
      version: 1,
      entries: [
        {
          domHash: "old",
          appVersion: null,
          controls: [],
          scenarios: {
            abc: { pieces: { "given\nready": { clause: "given", intent: "reload" } } },
          },
        },
      ],
    }),
  );
  const cache = await loadCache(file);
  assert.equal(cache.version, 2);
  assert.equal(cache.entries[0].scenarios, undefined);
  assert.deepEqual(cache.entries[0].controls, []);
  assert.deepEqual(cache.scenarios.abc.pieces["given\nready"].intent, "reload");
});

test("an unknown cache version is rejected", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "devdone-bad-"));
  const file = path.join(dir, "cache.json");
  await writeFile(file, JSON.stringify({ version: 9, entries: [] }));
  await assert.rejects(() => loadCache(file), /supported DevDone cache/);
});
