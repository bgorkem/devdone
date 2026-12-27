import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";

/** Run the CLI against the real production build with a synthetic environment sentinel. */
async function run(code, ...args) {
  const result = await promisify(execFile)(process.execPath, ["dist/cli.js", ...args, "--json"], {
    env: { ...process.env, DEVDONE_MODEL_API_KEY: "test-only-secret" }, timeout: 30000,
  }).catch(error => error);
  assert.equal(result.code ?? 0, code, result.stderr + result.stdout);
  assert.doesNotMatch(result.stdout + result.stderr, /test-only-secret/);
  return JSON.parse(result.stdout);
}

test("Finance Tracker works from built React assets and replays with both pins", async t => {
  const dir = await mkdtemp(path.join(tmpdir(), "devdone-finance-app-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const spec = "docs/examples/static-app";
  const args = ["explore", "--app-dir", "reference/finance-tracker/dist", "--out", dir,
    "--spec", spec, "--plan", path.join(spec, "plan.json")];
  const result = await run(0, ...args);
  assert.equal(result.counts.supported, 1, JSON.stringify(result));
  assert.equal(result.usage.actions, 3);
  assert.equal(result.usage.requests, 0);
  assert.deepEqual(result.facts.find(f => f.id === "expense").actual, [["£20.00, Food", ""]]);
  const file = await readFile(path.join(result.runDir, "exploration.json"), "utf8");
  assert.doesNotMatch(file, /test-only-secret/);
  assert.equal(JSON.parse(file).metadata.fixture, "offline-static");
  const replay = ["check-exploration", result.runDir, "--digest", result.manifestSha256, "--spec", spec];
  assert.equal((await run(0, ...replay, "--build-digest", result.buildSha256)).checks.build, "matched");
  assert.equal((await run(3, ...replay, "--build-digest", "0".repeat(64))).checks.build, "failed");
  await run(1, ...args, "--build-digest", "0".repeat(64));
  await run(1, ...args, "--url", "http://127.0.0.1/");
});
