import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createServer } from "node:http";
import { access, mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";

const run = promisify(execFile);
const repoRoot = path.resolve(".");
const cliPath = path.join(repoRoot, "dist/cli.js");
const helloHtml = path.join(repoRoot, "test/fixtures/hello.html");

test("help text documents --mode, --fail-fast, --json on verify, and sensor-feedback.json", async () => {
  const cli = await runCli(["--help"]);
  assert.equal(cli.code, 0);
  assert.match(cli.stdout, /--mode <sensor\|gate>/);
  assert.match(cli.stdout, /--fail-fast/);
  assert.match(cli.stdout, /sensor-feedback\.json/);
  assert.match(cli.stdout, /GITHUB_STEP_SUMMARY/);
  assert.match(cli.stdout, /On verify, print the/);
});

test("unknown --mode values exit 1 with a UsageError", async () => {
  const cli = await runCli([
    "verify",
    "--file",
    "mock/criteria.md",
    "--url",
    "mock/index.html",
    "--mode",
    "repair",
  ]);
  assert.equal(cli.code, 1, cli.stderr + cli.stdout);
  assert.match(cli.stderr, /--mode must be "sensor" or "gate"/);
  assert.match(cli.stderr, /Run "devdone --help" for usage/);
});

test("triage and verify-bundle reject verify-only --mode and --fail-fast", async () => {
  const triageMode = await runCli(["triage", "--base", "main", "--mode", "sensor"]);
  assert.equal(triageMode.code, 1, triageMode.stderr + triageMode.stdout);
  assert.match(triageMode.stderr, /--mode is only valid with verify/);

  const triageFailFast = await runCli(["triage", "--base", "main", "--fail-fast"]);
  assert.equal(triageFailFast.code, 1, triageFailFast.stderr + triageFailFast.stdout);
  assert.match(triageFailFast.stderr, /--fail-fast is only valid with verify/);

  const bundleMode = await runCli(["verify-bundle", ".devdone/proof", "--mode", "gate"]);
  assert.equal(bundleMode.code, 1, bundleMode.stderr + bundleMode.stdout);
  assert.match(bundleMode.stderr, /--mode is only valid with verify/);

  const bundleFailFast = await runCli(["verify-bundle", ".devdone/proof", "--fail-fast"]);
  assert.equal(bundleFailFast.code, 1, bundleFailFast.stderr + bundleFailFast.stdout);
  assert.match(bundleFailFast.stderr, /--fail-fast is only valid with verify/);

  const parseMode = await runCli(["parse", "--file", "mock/criteria.md", "--mode", "sensor"]);
  assert.equal(parseMode.code, 1, parseMode.stderr + parseMode.stdout);
  assert.match(parseMode.stderr, /--mode is only valid with verify/);
});

test("--mode sensor rejects --post before the model key is required", async () => {
  const cli = await runCli([
    "verify",
    "--file",
    "mock/criteria.md",
    "--url",
    "mock/index.html",
    "--mode",
    "sensor",
    "--pr",
    "7",
    "--post",
  ]);
  assert.equal(cli.code, 1, cli.stderr + cli.stdout);
  assert.match(cli.stderr, /--mode sensor cannot be combined with --post/);
});

test("verify without --mode stays backwards compatible and does not write sensor-feedback.json", { timeout: 120000 }, async () => {
  const fixture = await makeVerifyRepo();
  const model = await startMockModel();
  try {
    const cli = await runVerify(fixture, model, []);
    assert.equal(cli.code, 0, cli.stderr + cli.stdout);
    assert.match(cli.stdout, /DevDone proven/);
    const verdict = JSON.parse(await readFile(path.join(fixture.outDir, "verdict.json"), "utf8"));
    assert.equal("mode" in verdict, false);
    assert.equal("stoppedEarly" in verdict, false);
    await assert.rejects(() => access(path.join(fixture.outDir, "sensor-feedback.json")));
    const bundled = await runCli(["verify-bundle", fixture.outDir], fixture.dir);
    assert.equal(bundled.code, 0, bundled.stderr + bundled.stdout);
  } finally {
    await model.close();
    await rm(fixture.dir, { recursive: true, force: true });
  }
});

test("--mode sensor writes sensor-feedback.json and verify-bundle still accepts the directory", { timeout: 120000 }, async () => {
  const fixture = await makeVerifyRepo({ failingFirst: true });
  const model = await startMockModel();
  try {
    const cli = await runVerify(fixture, model, ["--mode", "sensor"]);
    assert.equal(cli.code, 3, cli.stderr + cli.stdout);
    const feedback = JSON.parse(await readFile(path.join(fixture.outDir, "sensor-feedback.json"), "utf8"));
    const evidence = JSON.parse(await readFile(path.join(fixture.outDir, "evidence.json"), "utf8"));
    assert.equal(feedback.schemaVersion, "1");
    assert.equal(feedback.mode, "sensor");
    assert.equal(feedback.overall, "fail");
    assert.equal(feedback.proven, false);
    assert.equal(feedback.passedCount, 1);
    assert.equal(feedback.criteriaCount, 2);
    assert.equal(feedback.stoppedEarly, false);
    assert.equal(feedback.skippedCount, 0);
    assert.equal(typeof feedback.modelCalls, "number");
    assert.equal(typeof feedback.durationMs, "number");
    assert.equal(feedback.manifestSha256, evidence.manifestSha256);
    assert.equal(feedback.failures.length, 1);
    assert.equal(feedback.failures[0].criterionIndex, 1);
    assert.equal(feedback.failures[0].verdict, "fail");
    assert.match(feedback.failures[0].raw, /Missing/);
    assert.equal(feedback.failures[0].failingStep.status, "fail");
    assert.ok(feedback.failures[0].screenshot);
    assert.equal(
      evidence.artifacts.some((artifact) => artifact.path === "sensor-feedback.json"),
      false,
    );
    const verdict = JSON.parse(await readFile(path.join(fixture.outDir, "verdict.json"), "utf8"));
    assert.equal(verdict.mode, "sensor");
    const bundled = await runCli(["verify-bundle", fixture.outDir], fixture.dir);
    assert.equal(bundled.code, 0, bundled.stderr + bundled.stdout);
    assert.match(bundled.stdout, /Evidence bundle: intact/);
  } finally {
    await model.close();
    await rm(fixture.dir, { recursive: true, force: true });
  }
});

test("--fail-fast stops after the first non-pass criterion", { timeout: 120000 }, async () => {
  const fixture = await makeVerifyRepo({ failingFirst: true, extraPass: true });
  const model = await startMockModel();
  try {
    const full = await runVerify(fixture, model, ["--mode", "sensor"]);
    assert.equal(full.code, 3, full.stderr + full.stdout);
    const fullVerdict = JSON.parse(await readFile(path.join(fixture.outDir, "verdict.json"), "utf8"));
    assert.equal(fullVerdict.results.length, 3);

    fixture.outDir = path.join(fixture.dir, "proof-2");
    const cli = await runVerify(fixture, model, ["--mode", "sensor", "--fail-fast", "--json"]);
    assert.equal(cli.code, 3, cli.stderr + cli.stdout);
    const summary = JSON.parse(cli.stdout);
    assert.equal(summary.stoppedEarly, true);
    assert.equal(summary.skippedCount, 2);
    assert.equal(summary.criteriaCount, 3);
    assert.equal(summary.passedCount, 0);
    assert.equal(summary.verdict, "fail");
    assert.equal(summary.proven, false);
    assert.equal(summary.failures.length, 1);
    const verdict = JSON.parse(await readFile(path.join(fixture.outDir, "verdict.json"), "utf8"));
    assert.equal(verdict.results.length, 1);
    assert.equal(verdict.stoppedEarly, true);
    assert.equal(verdict.skippedCount, 2);
    assert.equal(verdict.proven, false);
    const feedback = JSON.parse(await readFile(path.join(fixture.outDir, "sensor-feedback.json"), "utf8"));
    assert.equal(feedback.stoppedEarly, true);
    assert.equal(feedback.skippedCount, 2);
    assert.equal(feedback.overall, "fail");
  } finally {
    await model.close();
    await rm(fixture.dir, { recursive: true, force: true });
  }
});

test("verify --json prints only JSON on stdout and keeps progress on stderr", { timeout: 120000 }, async () => {
  const fixture = await makeVerifyRepo();
  const model = await startMockModel();
  try {
    const cli = await runVerify(fixture, model, ["--json"]);
    assert.equal(cli.code, 0, cli.stderr + cli.stdout);
    const summary = JSON.parse(cli.stdout);
    assert.equal(summary.mode, null);
    assert.equal(summary.verdict, "pass");
    assert.equal(summary.proven, true);
    assert.equal(summary.passedCount, 1);
    assert.equal(summary.criteriaCount, 1);
    assert.equal(summary.stoppedEarly, false);
    assert.equal(typeof summary.durationMs, "number");
    assert.match(summary.manifestSha256, /^[0-9a-f]{64}$/);
    assert.deepEqual(summary.failures, []);
    assert.equal(cli.stdout.trim().startsWith("{"), true);
    assert.doesNotMatch(cli.stdout, /DevDone proven/);
    assert.match(cli.stderr, /pass/);
  } finally {
    await model.close();
    await rm(fixture.dir, { recursive: true, force: true });
  }
});

test("--mode sensor --json aligns stdout with sensor-feedback.json", { timeout: 120000 }, async () => {
  const fixture = await makeVerifyRepo({ failingFirst: true });
  const model = await startMockModel();
  try {
    const cli = await runVerify(fixture, model, ["--mode", "sensor", "--json"]);
    assert.equal(cli.code, 3, cli.stderr + cli.stdout);
    const summary = JSON.parse(cli.stdout);
    const feedback = JSON.parse(await readFile(path.join(fixture.outDir, "sensor-feedback.json"), "utf8"));
    assert.equal(summary.schemaVersion, feedback.schemaVersion);
    assert.equal(summary.mode, "sensor");
    assert.equal(summary.overall, feedback.overall);
    assert.equal(summary.verdict, feedback.overall);
    assert.equal(summary.proven, feedback.proven);
    assert.equal(summary.passedCount, feedback.passedCount);
    assert.equal(summary.criteriaCount, feedback.criteriaCount);
    assert.equal(summary.manifestSha256, feedback.manifestSha256);
    assert.deepEqual(summary.failures, feedback.failures);
    assert.doesNotMatch(cli.stdout, /DevDone not proven/);
  } finally {
    await model.close();
    await rm(fixture.dir, { recursive: true, force: true });
  }
});

test("--mode gate enables triage and writes GITHUB_STEP_SUMMARY", { timeout: 120000 }, async () => {
  const fixture = await makeVerifyRepo({ change: "docs" });
  const model = await startMockModel();
  const summaryFile = path.join(fixture.dir, "step-summary.md");
  await writeFile(summaryFile, "");
  try {
    const cli = await runVerify(fixture, model, ["--mode", "gate", "--base", "HEAD~1"], {
      GITHUB_STEP_SUMMARY: summaryFile,
    });
    assert.equal(cli.code, 0, cli.stderr + cli.stdout);
    assert.match(cli.stdout, /Triage: auto-approvable/);
    const verdict = JSON.parse(await readFile(path.join(fixture.outDir, "verdict.json"), "utf8"));
    assert.equal(verdict.mode, "gate");
    assert.equal(verdict.triage.verdict, "auto-approvable");
    await assert.rejects(() => access(path.join(fixture.outDir, "sensor-feedback.json")));
    const summary = await readFile(summaryFile, "utf8");
    assert.match(summary, /## DevDone Gate Summary/);
    assert.match(summary, /Overall: pass/);
    assert.match(summary, /Criteria: 1\/1 passed/);
    assert.match(summary, /Triage: auto-approvable/);
    assert.match(summary, /Bundle digest:/);
    assert.match(summary, /Isolation: builder model unset/);
    const bundled = await runCli(["verify-bundle", fixture.outDir], fixture.dir);
    assert.equal(bundled.code, 0, bundled.stderr + bundled.stdout);
  } finally {
    await model.close();
    await rm(fixture.dir, { recursive: true, force: true });
  }
});

test("--mode gate auto-enables strict isolation when a builder model is set", { timeout: 120000 }, async () => {
  const fixture = await makeVerifyRepo({ change: "docs" });
  const model = await startMockModel();
  try {
    const matched = await runVerify(fixture, model, ["--mode", "gate", "--base", "HEAD~1", "--builder-model", "mock"]);
    assert.equal(matched.code, 3, matched.stderr + matched.stdout);
    assert.match(matched.stdout, /--strict-isolation prevents auto-approval/);
    const matchedVerdict = JSON.parse(await readFile(path.join(fixture.outDir, "verdict.json"), "utf8"));
    assert.equal(matchedVerdict.proven, true);
    assert.equal(matchedVerdict.provenance.isolationViolation, true);
    assert.equal(matchedVerdict.triage.verdict, "human-review-required");

    fixture.outDir = path.join(fixture.dir, "proof-3");
    const fromEnv = await runVerify(
      fixture,
      model,
      ["--mode", "gate", "--base", "HEAD~1"],
      { DEVDONE_BUILDER_MODEL: "mock" },
    );
    assert.equal(fromEnv.code, 3, fromEnv.stderr + fromEnv.stdout);

    fixture.outDir = path.join(fixture.dir, "proof-4");
    const independent = await runVerify(fixture, model, [
      "--mode",
      "gate",
      "--base",
      "HEAD~1",
      "--builder-model",
      "other-model",
    ]);
    assert.equal(independent.code, 0, independent.stderr + independent.stdout);
    const markdown = await readFile(path.join(fixture.outDir, "verdict.md"), "utf8");
    assert.match(markdown, /Strict isolation: passed/);
  } finally {
    await model.close();
    await rm(fixture.dir, { recursive: true, force: true });
  }
});

test("--mode gate warns and continues when GITHUB_STEP_SUMMARY is not writable", { timeout: 120000 }, async () => {
  const fixture = await makeVerifyRepo({ change: "docs" });
  const model = await startMockModel();
  const blocked = path.join(fixture.dir, "not-a-dir");
  await writeFile(blocked, "file\n");
  try {
    const cli = await runVerify(fixture, model, ["--mode", "gate", "--base", "HEAD~1"], {
      GITHUB_STEP_SUMMARY: path.join(blocked, "summary.md"),
    });
    assert.equal(cli.code, 0, cli.stderr + cli.stdout);
    assert.match(cli.stderr, /could not write GITHUB_STEP_SUMMARY/);
  } finally {
    await model.close();
    await rm(fixture.dir, { recursive: true, force: true });
  }
});

async function makeVerifyRepo({ change, failingFirst = false, extraPass = false } = {}) {
  const dir = await mkdtemp(path.join(tmpdir(), "devdone-verify-mode-"));
  await git(dir, ["init", "-b", "main"]);
  await git(dir, ["config", "user.email", "devdone@example.com"]);
  await git(dir, ["config", "user.name", "DevDone Test"]);
  await mkdir(path.join(dir, "docs"));
  await writeFile(path.join(dir, "README.md"), "init\n");
  await writeFile(path.join(dir, "docs/guide.md"), "init\n");
  const lines = [];
  if (failingFirst) {
    lines.push('- Given the page loads, then the heading "Missing" is visible.');
  }
  lines.push('- Given the page loads, then the heading "Hello" is visible.');
  if (extraPass) {
    lines.push('- Given the page loads, then the heading "Hello" is visible.');
  }
  await writeFile(path.join(dir, "criteria.md"), `${lines.join("\n")}\n`);
  await git(dir, ["add", "."]);
  await git(dir, ["commit", "-m", "init"]);
  if (change === "docs") {
    await writeFile(path.join(dir, "docs/guide.md"), "init\nhello\n");
    await git(dir, ["add", "docs/guide.md"]);
    await git(dir, ["commit", "-m", "docs"]);
  }
  return { dir, outDir: path.join(dir, "proof"), criteria: path.join(dir, "criteria.md") };
}

async function startMockModel() {
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    let json = { op: "check", target: { role: "heading", name: "Hello" }, expect: "visible" };
    try {
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      const user = body.messages?.find((message) => message.role === "user")?.content ?? "";
      const text = /Text:\s*(.*)/.exec(user)?.[1] ?? "";
      if (text.includes("Missing")) {
        json = { op: "check", target: { role: "heading", name: "Missing" }, expect: "visible" };
      }
    } catch {
      json = { unresolved: true };
    }
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        choices: [{ message: { content: JSON.stringify(json) } }],
        usage: { total_tokens: 3 },
      }),
    );
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  return {
    baseUrl: `http://127.0.0.1:${port}/v1`,
    close: () => new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve()))),
  };
}

async function runVerify(fixture, model, extraArgs, extraEnv = {}) {
  return runCli(
    ["verify", "--file", "criteria.md", "--url", helloHtml, "--out", fixture.outDir, ...extraArgs],
    fixture.dir,
    {
      DEVDONE_MODEL_API_KEY: "test-key",
      DEVDONE_MODEL_BASE_URL: model.baseUrl,
      DEVDONE_MODEL: "mock",
      ...extraEnv,
    },
  );
}

async function git(cwd, args) {
  await run("git", args, { cwd });
}

function runCli(args, cwd = repoRoot, extraEnv = {}) {
  const env = {
    ...process.env,
    DEVDONE_MODEL_API_KEY: "",
    DEVDONE_BUILDER_MODEL: "",
    GITHUB_STEP_SUMMARY: "",
    ...extraEnv,
  };
  return new Promise((resolve) => {
    execFile("node", [cliPath, ...args], { cwd, env }, (err, stdout, stderr) => {
      resolve({ code: err && typeof err.code === "number" ? err.code : err ? 1 : 0, stdout, stderr });
    });
  });
}
