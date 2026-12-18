import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { test } from "node:test";

test("verify exits when DEVDONE_MODEL_API_KEY is missing", { timeout: 120000 }, async () => {
  const cli = await runNode([
    "dist/cli.js",
    "verify",
    "--file",
    "mock/criteria.md",
    "--url",
    "mock/index.html",
    "--out",
    ".devdone/mock",
  ]);
  assert.equal(cli.code, 1, cli.stderr + cli.stdout);
  assert.match(cli.stderr, /verify needs DEVDONE_MODEL_API_KEY/);
});

function runNode(args) {
  const env = { ...process.env, DEVDONE_MODEL_API_KEY: "" };
  return new Promise((resolve) => {
    execFile("node", args, { env }, (err, stdout, stderr) => {
      resolve({ code: err && typeof err.code === "number" ? err.code : err ? 1 : 0, stdout, stderr });
    });
  });
}
