import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import { withProofOutput } from "../dist/output.js";
import { collectProofArtifacts } from "../dist/provenance/collect.js";

async function fixture(t) {
  const dir = await mkdtemp(path.join(tmpdir(), "devdone-output-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return { dir, out: path.join(dir, "proof") };
}

// Fail before any provider request, even if an output check regresses.
function verify(out, ...args) {
  return verifyWithEnv(out, {}, ...args);
}

function verifyWithEnv(out, env, ...args) {
  return promisify(execFile)(process.execPath, [
    "dist/cli.js", "verify", "--file", "mock/criteria.md", "--url", "mock/index.html", "--out", out, "--video", ...args,
  ], { env: { ...process.env, ...env, DEVDONE_MODEL_API_KEY: "offline", PLAYWRIGHT_BROWSERS_PATH: path.join(out, "missing") } });
}

test("verify preserves existing bytes, including the video directory and symlinked children", async t => {
  const { dir, out } = await fixture(t);
  await mkdir(path.join(out, "video"), { recursive: true });
  const bytes = Buffer.from([0, 255, 42]);
  const sentinel = path.join(out, "video", "sentinel");
  await writeFile(sentinel, bytes);
  await writeFile(path.join(dir, "other"), bytes);
  await symlink(path.join(dir, "other"), path.join(out, "verdict.json"));
  await assert.rejects(verify(out), e => e.code === 1 && /fresh or empty --out/.test(e.stderr));
  assert.deepEqual(await readFile(sentinel), bytes);
  assert.deepEqual(await readFile(path.join(dir, "other")), bytes);
  assert.deepEqual((await readdir(out)).sort(), ["verdict.json", "video"]);
  assert.deepEqual((await readdir(dir)).sort(), ["other", "proof"]);
});

test("rejects unsafe paths and symlinks before allocating anything", async t => {
  const { dir, out } = await fixture(t);
  await symlink(dir, out, "dir");
  for (const unsafe of [process.cwd(), path.parse(dir).root]) {
    await assert.rejects(withProofOutput(unsafe, assert.fail), /Unsafe --out/);
  }
  for (const link of [out, path.join(out, "nested", "proof")]) {
    await assert.rejects(withProofOutput(link, assert.fail), /Symlink/);
  }
  assert.deepEqual(await readdir(dir), ["proof"]);
});

test("only one run can publish and the completed bundle cannot be reused", async t => {
  const { dir, out } = await fixture(t);
  await mkdir(out);
  await withProofOutput(out, async stage => {
    assert.equal((await stat(stage)).mode & 0o077, 0);
    await writeFile(path.join(stage, "evidence.json"), "first");
    assert.deepEqual(await readdir(out), []);
    await assert.rejects(withProofOutput(out, assert.fail), /Output locked/);
  });
  await assert.rejects(withProofOutput(out, assert.fail), /fresh or empty/);
  assert.equal(await readFile(path.join(out, "evidence.json"), "utf8"), "first");
  assert.deepEqual(await readdir(dir), ["proof"]);
});

test("a late file prevents promotion and survives cleanup", async t => {
  const { dir, out } = await fixture(t);
  await assert.rejects(withProofOutput(out, async stage => {
    await writeFile(path.join(stage, "report"), "new");
    await mkdir(out);
    await writeFile(path.join(out, "report"), "other");
  }), /fresh or empty/);
  assert.equal(await readFile(path.join(out, "report"), "utf8"), "other");
  assert.deepEqual(await readdir(dir), ["proof"]);
});

test("interrupted writes and failed Chromium launch release the lock without publishing", async t => {
  const { dir, out } = await fixture(t);
  await assert.rejects(withProofOutput(out, async stage => {
    await writeFile(path.join(stage, "partial"), "unfinished");
    throw new Error("interrupted");
  }), /interrupted/);
  assert.deepEqual(await readdir(dir), []);
  await assert.rejects(verify(out), e => e.code === 1 && /browserType.launch|Executable doesn't exist/.test(e.stderr));
  assert.deepEqual(await readdir(dir), []);
});

test("artifact collection excludes unrelated images and recordings", async t => {
  const { dir } = await fixture(t);
  for (const file of ["owned.png", "other.png", "other.webm"]) await writeFile(path.join(dir, file), "");
  const artifacts = await collectProofArtifacts(dir, [{ screenshot: "proof/owned.png", criterion: { index: 1 } }]);
  assert.deepEqual(artifacts, [{ kind: "screenshot", path: "owned.png", criterionIndex: 1 }]);
});

test("an auxiliary ledger cannot append to a published report", async t => {
  const { dir, out } = await fixture(t);
  await assert.rejects(verify(out, "--metrics", path.join(out, "verdict.json")),
    e => e.code === 1 && /outside the --out directory/.test(e.stderr));
  assert.deepEqual(await readdir(dir), []);
});

test("metrics cannot reach a future report through an external directory symlink", async t => {
  const { dir, out } = await fixture(t);
  await mkdir(out);
  const alias = path.join(dir, "alias");
  await symlink(out, alias, "dir");
  await assert.rejects(verify(out, "--metrics", path.join(alias, "verdict.json")),
    e => e.code === 1 && /outside the --out directory/.test(e.stderr));
  assert.deepEqual(await readdir(out), []);
});

test("a dangling GitHub summary symlink cannot target a future report", async t => {
  const { dir, out } = await fixture(t);
  const summary = path.join(dir, "summary");
  await symlink(path.join(out, "verdict.json"), summary);
  await assert.rejects(verifyWithEnv(out, { GITHUB_STEP_SUMMARY: summary }, "--mode", "gate"),
    e => e.code === 1 && /symlink/i.test(e.stderr));
  assert.deepEqual(await readdir(dir), ["summary"]);
});
