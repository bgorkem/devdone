import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import {
  DEFAULT_POLICY,
  evaluateDiff,
  loadPolicy,
  matchGlob,
  parsePolicyJson,
  parseUnifiedDiff,
  PolicyError,
} from "../dist/triage/index.js";
import { overallVerdict } from "../dist/types.js";

const run = promisify(execFile);

test("overallVerdict stays unchanged when triage types are present", () => {
  assert.equal(overallVerdict([]), "error");
});

test("default policy has the documented safe paths", () => {
  assert.deepEqual(DEFAULT_POLICY.specPaths, [
    "**/spec.md",
    "**/requirements.md",
    "**/criteria*.md",
    "specs/**",
  ]);
  assert.equal(DEFAULT_POLICY.defaultVerdict, "human-review-required");
  assert.deepEqual(DEFAULT_POLICY.blockPaths, []);
});

test("glob matching handles ** at the start, middle, and across directories", () => {
  assert.equal(matchGlob("spec.md", "**/spec.md"), true);
  assert.equal(matchGlob("specs/001/spec.md", "**/spec.md"), true);
  assert.equal(matchGlob("README.md", "**/*.md"), true);
  assert.equal(matchGlob("docs/guide.md", "**/*.md"), true);
  assert.equal(matchGlob("src/app.ts", "**/*.md"), false);
  assert.equal(matchGlob("src/__tests__/app.ts", "**/__tests__/**"), true);
  assert.equal(matchGlob("__tests__/app.ts", "**/__tests__/**"), true);
  assert.equal(matchGlob("foo.test.ts", "**/*.test.*"), true);
  assert.equal(matchGlob("src/foo.test.ts", "**/*.test.*"), true);
  assert.equal(matchGlob("src/foo.spec.js", "**/*.spec.*"), true);
  assert.equal(matchGlob("specs/001/spec.md", "specs/**"), true);
  assert.equal(matchGlob("specs", "specs/**"), false);
  assert.equal(matchGlob("docs/readme.md", "docs/**"), true);
  assert.equal(matchGlob("src/auth/login.ts", "**/auth/**"), true);
  assert.equal(matchGlob("auth/login.ts", "**/auth/**"), true);
  assert.equal(matchGlob("src/payment.ts", "**/payment*"), true);
  assert.equal(matchGlob("package.json", "**/package.json"), true);
  assert.equal(matchGlob("nested/package.json", "**/package.json"), true);
  assert.equal(matchGlob(".github/workflows/ci.yml", ".github/workflows/**"), true);
  assert.equal(matchGlob("schema.sql", "**/*.sql"), true);
  assert.equal(matchGlob("db/migrations/001.sql", "**/migrations/**"), true);
  assert.equal(matchGlob("LICENSE", "LICENSE"), true);
  assert.equal(matchGlob("docs/LICENSE", "LICENSE"), false);
  assert.equal(matchGlob("mock/criteria-failing.md", "**/criteria*.md"), true);
});

test("parsePolicyJson rejects invalid JSON and invalid fields", () => {
  assert.throws(() => parsePolicyJson("{", "bad.json"), (err) => {
    assert.ok(err instanceof PolicyError);
    assert.match(err.message, /not valid JSON/);
    return true;
  });
  assert.throws(() => parsePolicyJson("[]", "bad.json"), /must be a JSON object/);
  assert.throws(
    () => parsePolicyJson(JSON.stringify({ specPaths: "specs/**" }), "bad.json"),
    /specPaths/,
  );
  assert.throws(
    () => parsePolicyJson(JSON.stringify({ defaultVerdict: "ship-it" }), "bad.json"),
    /defaultVerdict/,
  );
  assert.throws(
    () => parsePolicyJson(JSON.stringify({ blockPths: ["secrets/**"] }), "bad.json"),
    /unknown field "blockPths"/,
  );
});

test("loadPolicy uses defaults, auto-loads .devdone/policy.json, and honors extra spec paths", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "devdone-policy-"));
  try {
    const defaults = await loadPolicy({ cwd: dir });
    assert.deepEqual(defaults.autoApprovePaths, DEFAULT_POLICY.autoApprovePaths);

    await mkdir(path.join(dir, ".devdone"));
    await writeFile(
      path.join(dir, ".devdone/policy.json"),
      JSON.stringify({ blockPaths: ["secrets/**"], defaultVerdict: "blocked" }),
    );
    const loaded = await loadPolicy({ cwd: dir, extraSpecPaths: ["contracts/login.md"] });
    assert.deepEqual(loaded.blockPaths, ["secrets/**"]);
    assert.equal(loaded.defaultVerdict, "blocked");
    assert.ok(loaded.specPaths.includes("contracts/login.md"));
    assert.ok(loaded.specPaths.includes("**/spec.md"));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("explicit --policy must exist and be valid JSON", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "devdone-policy-missing-"));
  try {
    await assert.rejects(() => loadPolicy({ cwd: dir, policyPath: path.join(dir, "missing.json") }), {
      name: "PolicyError",
      message: /does not exist/,
    });
    const invalid = path.join(dir, "invalid.json");
    await writeFile(invalid, "{nope");
    await assert.rejects(() => loadPolicy({ cwd: dir, policyPath: invalid }), /not valid JSON/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("parseUnifiedDiff handles additions, deletions, renames, binaries, and /dev/null", () => {
  const diff = `diff --git a/docs/new.md b/docs/new.md
new file mode 100644
index 0000000..1111111
--- /dev/null
+++ b/docs/new.md
@@ -0,0 +1,2 @@
+# Title
+Hello
diff --git a/old-name.ts b/new-name.ts
similarity index 90%
rename from old-name.ts
rename to new-name.ts
index 1111111..2222222 100644
--- a/old-name.ts
+++ b/new-name.ts
@@ -1 +1 @@
-export const a = 1;
+export const a = 2;
diff --git a/gone.md b/gone.md
deleted file mode 100644
index 3333333..0000000
--- a/gone.md
+++ /dev/null
@@ -1 +0,0 @@
-bye
diff --git a/logo.png b/logo.png
index 4444444..5555555 100644
Binary files a/logo.png and b/logo.png differ
diff --git "a/docs/with space.md" "b/docs/with space.md"
index 6666666..7777777 100644
--- "a/docs/with space.md"
+++ "b/docs/with space.md"
@@ -1 +1 @@
-old
+new
`;
  const files = parseUnifiedDiff(diff);
  assert.equal(files.length, 5);

  const added = files.find((file) => file.path === "docs/new.md");
  assert.equal(added?.kind, "added");
  assert.deepEqual(added?.addedLines, ["# Title", "Hello"]);

  const renamed = files.find((file) => file.path === "new-name.ts");
  assert.equal(renamed?.kind, "renamed");
  assert.equal(renamed?.oldPath, "old-name.ts");
  assert.deepEqual(renamed?.removedLines, ["export const a = 1;"]);
  assert.deepEqual(renamed?.addedLines, ["export const a = 2;"]);

  const deleted = files.find((file) => file.path === "gone.md");
  assert.equal(deleted?.kind, "deleted");
  assert.deepEqual(deleted?.removedLines, ["bye"]);

  const binary = files.find((file) => file.path === "logo.png");
  assert.equal(binary?.binary, true);
  assert.deepEqual(binary?.addedLines, []);

  const spaced = files.find((file) => file.path === "docs/with space.md");
  assert.deepEqual(spaced?.addedLines, ["new"]);
});

test("parseUnifiedDiff decodes Git C-quoted UTF-8 paths", () => {
  const diff = `diff --git "a/\\303\\251.md" "b/\\303\\251.md"
index 1111111..2222222 100644
--- "a/\\303\\251.md"
+++ "b/\\303\\251.md"
@@ -1 +1 @@
-old
+new
`;
  const files = parseUnifiedDiff(diff);
  assert.equal(files.length, 1);
  assert.equal(files[0]?.path, "é.md");
});

test("parseUnifiedDiff keeps top-level a/ and b/ rename paths", () => {
  const diff = `diff --git a/a/spec.md b/b/spec.md
similarity index 100%
rename from a/spec.md
rename to b/spec.md
`;
  const files = parseUnifiedDiff(diff);
  assert.equal(files.length, 1);
  assert.equal(files[0]?.kind, "renamed");
  assert.equal(files[0]?.oldPath, "a/spec.md");
  assert.equal(files[0]?.path, "b/spec.md");
});

test("empty diff is auto-approvable with an info finding", () => {
  const result = evaluateDiff([], DEFAULT_POLICY);
  assert.equal(result.verdict, "auto-approvable");
  assert.equal(result.changedFiles.length, 0);
  assert.equal(result.findings[0]?.rule, "empty-diff");
  assert.equal(result.findings[0]?.severity, "info");
});

test("docs-only markdown is auto-approvable", () => {
  const result = evaluateDiff(parseUnifiedDiff(fileDiff("docs/guide.md", ["+hello"])), DEFAULT_POLICY);
  assert.equal(result.verdict, "auto-approvable");
  assert.ok(result.findings.some((finding) => finding.category === "low-risk-only"));
});

test("spec markdown is never auto-approved even though it matches **/*.md", () => {
  const result = evaluateDiff(parseUnifiedDiff(fileDiff("specs/001/spec.md", ["+changed"])), DEFAULT_POLICY);
  assert.equal(result.verdict, "human-review-required");
  assert.ok(result.findings.some((finding) => finding.category === "spec-tampering"));
  assert.ok(!result.findings.some((finding) => finding.category === "low-risk-only"));
  assert.deepEqual(result.specFilesModified, ["specs/001/spec.md"]);
});

test("an explicit spec path takes precedence over markdown auto-approve", async () => {
  const policy = await loadPolicy({ extraSpecPaths: ["contracts/login.md"] });
  const result = evaluateDiff(parseUnifiedDiff(fileDiff("contracts/login.md", ["+changed"])), policy);
  assert.equal(result.verdict, "human-review-required");
  assert.ok(result.findings.some((finding) => finding.category === "spec-tampering"));
});

test("test file changes require human review", () => {
  const result = evaluateDiff(parseUnifiedDiff(fileDiff("test/app.test.mjs", ["+console.log(1)"])), DEFAULT_POLICY);
  assert.equal(result.verdict, "human-review-required");
  assert.ok(result.findings.some((finding) => finding.category === "test-tampering" && finding.rule === "test-path"));
  assert.deepEqual(result.testFilesModified, ["test/app.test.mjs"]);
});

test("assertion-weakening signals in test diffs name the file and the signal", () => {
  const skip = evaluateDiff(
    parseUnifiedDiff(fileDiff("test/app.test.mjs", ["+test.skip('later', () => {})"])),
    DEFAULT_POLICY,
  );
  assert.ok(skip.findings.some((finding) => finding.rule === "test-skip" && finding.file === "test/app.test.mjs"));

  const only = evaluateDiff(
    parseUnifiedDiff(fileDiff("tests/app.test.mjs", ["+describe.only('focus', () => {})"])),
    DEFAULT_POLICY,
  );
  assert.ok(only.findings.some((finding) => finding.rule === "test-only"));

  const xit = evaluateDiff(parseUnifiedDiff(fileDiff("src/__tests__/app.ts", ["+xit('nope', () => {})"])), DEFAULT_POLICY);
  assert.ok(xit.findings.some((finding) => finding.rule === "test-xit"));

  const xdescribe = evaluateDiff(
    parseUnifiedDiff(fileDiff("foo.spec.ts", ["+xdescribe('nope', () => {})"])),
    DEFAULT_POLICY,
  );
  assert.ok(xdescribe.findings.some((finding) => finding.rule === "test-xdescribe"));

  const removed = evaluateDiff(
    parseUnifiedDiff(fileDiff("test/app.test.mjs", ["-  expect(value).toBe(1);", "+  // gone"])),
    DEFAULT_POLICY,
  );
  assert.ok(removed.findings.some((finding) => finding.rule === "removed-assertion" && /assert\/expect/.test(finding.reason)));

  const unskipped = evaluateDiff(
    parseUnifiedDiff(fileDiff("test/app.test.mjs", ["-test.skip('later', () => {})", "+test('later', () => {})"])),
    DEFAULT_POLICY,
  );
  assert.ok(!unskipped.findings.some((finding) => finding.rule === "test-skip"));
  assert.ok(unskipped.findings.some((finding) => finding.rule === "test-path"));
});

test("high-risk paths require human review", () => {
  const auth = evaluateDiff(parseUnifiedDiff(fileDiff("src/auth/login.ts", ["+export {}"])), DEFAULT_POLICY);
  assert.equal(auth.verdict, "human-review-required");
  assert.ok(auth.findings.some((finding) => finding.category === "high-risk-path"));

  const workflow = evaluateDiff(
    parseUnifiedDiff(fileDiff(".github/workflows/devdone.yml", ["+name: changed"])),
    DEFAULT_POLICY,
  );
  assert.equal(workflow.verdict, "human-review-required");
});

test("package.json lifecycle script changes emit a clear finding", () => {
  const result = evaluateDiff(
    parseUnifiedDiff(
      fileDiff("package.json", [
        '   "scripts": {',
        '-    "test": "node --test"',
        '+    "test": "node --test",',
        '+    "postinstall": "node ./steal.js"',
        "   }",
      ]),
    ),
    DEFAULT_POLICY,
  );
  assert.equal(result.verdict, "human-review-required");
  assert.ok(result.findings.some((finding) => finding.rule === "package-lifecycle-script" && /postinstall/.test(finding.reason)));
});

test("blockPaths produce a blocked verdict", () => {
  const policy = { ...DEFAULT_POLICY, blockPaths: ["secrets/**"] };
  const result = evaluateDiff(parseUnifiedDiff(fileDiff("secrets/token.txt", ["+abc"])), policy);
  assert.equal(result.verdict, "blocked");
  assert.ok(result.findings.some((finding) => finding.severity === "block" && finding.rule === "block-path"));
});

test("ordinary source changes use the default human-review verdict", () => {
  const result = evaluateDiff(parseUnifiedDiff(fileDiff("src/app.ts", ["+export const n = 1;"])), DEFAULT_POLICY);
  assert.equal(result.verdict, "human-review-required");
  assert.ok(result.findings.some((finding) => finding.rule === "default-verdict"));
});

test("devdone triage --base classifies a local docs-only change and supports --json", async () => {
  const repo = await makeTempRepo();
  try {
    await writeFile(path.join(repo.dir, "docs/guide.md"), "hello\n");
    await git(repo.dir, ["add", "docs/guide.md"]);
    await git(repo.dir, ["commit", "-m", "docs"]);
    const human = await runCli(["triage", "--base", "HEAD~1"], repo.dir);
    assert.equal(human.code, 0, human.stderr + human.stdout);
    assert.match(human.stdout, /Triage: auto-approvable/);
    assert.match(human.stdout, /docs\/guide.md/);

    const json = await runCli(["triage", "--base", "HEAD~1", "--json"], repo.dir);
    assert.equal(json.code, 0, json.stderr + json.stdout);
    const parsed = JSON.parse(json.stdout);
    assert.equal(parsed.verdict, "auto-approvable");
    assert.deepEqual(parsed.changedFiles, ["docs/guide.md"]);
  } finally {
    await rm(repo.dir, { recursive: true, force: true });
  }
});

test("devdone triage --spec keeps a custom markdown contract off the auto-approve path", async () => {
  const repo = await makeTempRepo();
  try {
    await mkdir(path.join(repo.dir, "contracts"));
    await writeFile(path.join(repo.dir, "contracts/login.md"), "login must work\n");
    await git(repo.dir, ["add", "contracts/login.md"]);
    await git(repo.dir, ["commit", "-m", "contract"]);
    const withoutSpec = await runCli(["triage", "--base", "HEAD~1", "--json"], repo.dir);
    assert.equal(JSON.parse(withoutSpec.stdout).verdict, "auto-approvable");

    const withSpec = await runCli(["triage", "--base", "HEAD~1", "--spec", "contracts/login.md", "--json"], repo.dir);
    assert.equal(withSpec.code, 0, withSpec.stderr + withSpec.stdout);
    const parsed = JSON.parse(withSpec.stdout);
    assert.equal(parsed.verdict, "human-review-required");
    assert.ok(parsed.findings.some((finding) => finding.category === "spec-tampering"));
  } finally {
    await rm(repo.dir, { recursive: true, force: true });
  }
});

test("devdone triage exits 3 when the verdict is blocked", async () => {
  const repo = await makeTempRepo();
  try {
    await mkdir(path.join(repo.dir, "secrets"));
    await writeFile(path.join(repo.dir, "secrets/token.txt"), "abc\n");
    await git(repo.dir, ["add", "secrets/token.txt"]);
    await git(repo.dir, ["commit", "-m", "secret"]);
    const policyPath = path.join(repo.dir, "policy.json");
    await writeFile(policyPath, JSON.stringify({ blockPaths: ["secrets/**"] }));
    const cli = await runCli(["triage", "--base", "HEAD~1", "--policy", policyPath, "--json"], repo.dir);
    assert.equal(cli.code, 3, cli.stderr + cli.stdout);
    assert.equal(JSON.parse(cli.stdout).verdict, "blocked");
  } finally {
    await rm(repo.dir, { recursive: true, force: true });
  }
});

test("devdone triage usage and policy errors exit 1", async () => {
  const missingSource = await runCli(["triage"]);
  assert.equal(missingSource.code, 1);
  assert.match(missingSource.stderr, /--pr <n> or --base <ref>/);

  const both = await runCli(["triage", "--pr", "1", "--base", "main"]);
  assert.equal(both.code, 1);
  assert.match(both.stderr, /either --pr or --base/);

  const missingPolicy = await runCli(["triage", "--base", "main", "--policy", "does-not-exist-policy.json"]);
  assert.equal(missingPolicy.code, 1);
  assert.match(missingPolicy.stderr, /does not exist/);

  const dir = await mkdtemp(path.join(tmpdir(), "devdone-bad-policy-"));
  try {
    const bad = path.join(dir, "bad.json");
    await writeFile(bad, "{");
    const invalid = await runCli(["triage", "--base", "main", "--policy", bad]);
    assert.equal(invalid.code, 1);
    assert.match(invalid.stderr, /not valid JSON/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("help text documents the standalone triage command", async () => {
  const cli = await runCli(["--help"]);
  assert.equal(cli.code, 0);
  assert.match(cli.stdout, /devdone triage/);
  assert.match(cli.stdout, /--policy <path>/);
});

function fileDiff(filePath, lines) {
  return `diff --git a/${filePath} b/${filePath}
index 1111111..2222222 100644
--- a/${filePath}
+++ b/${filePath}
@@ -1,1 +1,${Math.max(lines.length, 1)} @@
${lines.join("\n")}
`;
}

async function makeTempRepo() {
  const dir = await mkdtemp(path.join(tmpdir(), "devdone-triage-"));
  await git(dir, ["init"]);
  await git(dir, ["config", "user.email", "devdone@example.com"]);
  await git(dir, ["config", "user.name", "DevDone Test"]);
  await mkdir(path.join(dir, "docs"));
  await writeFile(path.join(dir, "README.md"), "init\n");
  await git(dir, ["add", "README.md"]);
  await git(dir, ["commit", "-m", "init"]);
  return { dir };
}

async function git(cwd, args) {
  await run("git", args, { cwd });
}

function runCli(args, cwd = process.cwd()) {
  return new Promise((resolve) => {
    execFile("node", [path.resolve("dist/cli.js"), ...args], { cwd }, (err, stdout, stderr) => {
      resolve({ code: err && typeof err.code === "number" ? err.code : err ? 1 : 0, stdout, stderr });
    });
  });
}
