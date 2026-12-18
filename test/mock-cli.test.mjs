import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

test("the mock signup criteria pass on the generic rules", { timeout: 120000 }, async () => {
  const cli = await runNode([
    "dist/cli.js",
    "verify",
    "--file",
    "mock/criteria.md",
    "--url",
    "mock/index.html",
    "--cache",
    path.join(tmpdir(), "devdone-mock-cache.json"),
    "--out",
    ".devdone/mock",
  ]);
  assert.equal(cli.code, 0, cli.stderr + cli.stdout);
  assert.match(cli.stdout, /DevDone proven/);
});

function runNode(args) {
  const env = { ...process.env, DEVDONE_MODEL_API_KEY: "" };
  return new Promise((resolve) => {
    execFile("node", args, { env }, (err, stdout, stderr) => {
      resolve({ code: err && typeof err.code === "number" ? err.code : err ? 1 : 0, stdout, stderr });
    });
  });
}
