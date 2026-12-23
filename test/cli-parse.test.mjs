import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { test } from "node:test";

const fixtureFile = "test/fixtures/spec-kit/001-expenses/spec.md";
const fixtureDir = "test/fixtures/spec-kit/001-expenses";
const missingDir = "test/fixtures/spec-kit/missing-spec";

test("parse prints specId and sourceFormat for a Spec Kit file", async () => {
  const cli = await runCli(["parse", "--spec", fixtureFile]);
  assert.equal(cli.code, 0, cli.stderr + cli.stdout);
  assert.match(cli.stdout, /format: spec-kit/);
  assert.match(cli.stdout, /specId: US1\.S1/);
  assert.match(cli.stdout, /sourceFormat: spec-kit/);
  assert.match(cli.stdout, /specId: FR-001/);
  assert.match(cli.stdout, /specId: EC-1/);
  assert.match(cli.stdout, /unsupported: What happens when the amount is negative\?/);
});

test("parse resolves spec.md inside a Spec Kit directory", async () => {
  const cli = await runCli(["parse", "--spec", fixtureDir, "--format", "spec-kit"]);
  assert.equal(cli.code, 0, cli.stderr + cli.stdout);
  assert.match(cli.stdout, /001-expenses\/spec\.md/);
  assert.match(cli.stdout, /specId: US2\.S1/);
  assert.match(cli.stdout, /sourceFile: .*001-expenses\/spec\.md/);
});

test("parse --file still reads Given/When/Then criteria", async () => {
  const cli = await runCli(["parse", "--file", "mock/criteria.md"]);
  assert.equal(cli.code, 0, cli.stderr + cli.stdout);
  assert.match(cli.stdout, /format: gwt/);
  assert.match(cli.stdout, /sourceFormat: gwt/);
  assert.match(cli.stdout, /given: the app is opened/);
});

test("unknown --format names exit 1 with a clear error", async () => {
  const parse = await runCli(["parse", "--file", "mock/criteria.md", "--format", "markdown"]);
  assert.equal(parse.code, 1, parse.stderr + parse.stdout);
  assert.match(parse.stderr, /Unknown requirements format "markdown"/);
  assert.match(parse.stderr, /gwt, ears, spec-kit/);

  const verify = await runCli([
    "verify",
    "--file",
    "mock/criteria.md",
    "--url",
    "mock/index.html",
    "--format",
    "cucumber",
  ]);
  assert.equal(verify.code, 1, verify.stderr + verify.stdout);
  assert.match(verify.stderr, /Unknown requirements format "cucumber"/);
});

test("a Spec Kit directory without spec.md exits 1 with a clear error", async () => {
  const parse = await runCli(["parse", "--spec", missingDir]);
  assert.equal(parse.code, 1, parse.stderr + parse.stdout);
  assert.match(parse.stderr, /No spec\.md found in Spec Kit directory/);

  const verify = await runCli(["verify", "--spec", missingDir, "--url", "mock/index.html"]);
  assert.equal(verify.code, 1, verify.stderr + verify.stdout);
  assert.match(verify.stderr, /No spec\.md found in Spec Kit directory/);
});

test("verify --spec accepts a Spec Kit directory and still requires the model key", async () => {
  const cli = await runCli([
    "verify",
    "--spec",
    fixtureDir,
    "--url",
    "mock/index.html",
    "--format",
    "auto",
  ]);
  assert.equal(cli.code, 1, cli.stderr + cli.stdout);
  assert.match(cli.stderr, /verify needs DEVDONE_MODEL_API_KEY/);
});

function runCli(args) {
  const env = { ...process.env, DEVDONE_MODEL_API_KEY: "" };
  return new Promise((resolve) => {
    execFile("node", ["dist/cli.js", ...args], { env }, (err, stdout, stderr) => {
      resolve({ code: err && typeof err.code === "number" ? err.code : err ? 1 : 0, stdout, stderr });
    });
  });
}
