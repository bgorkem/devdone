import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { access, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { financeFixture } from "./fixture-model.mjs";
import { agentMapper } from "../dist/agent.js";
import { criteriaKey, loadCache, saveCache } from "../dist/cache.js";
import { startProofSession } from "../dist/capture.js";
import { Budget } from "../dist/model.js";
import { parseCriteria } from "../dist/parse-criteria.js";

const cachePath = "reference/finance-tracker/devdone-cache.json";
const url = "http://127.0.0.1:4174/";
const step4 = await readFile("reference/finance-tracker/steps/step-4.md", "utf8");

let preview;

const financeDir = "reference/finance-tracker";

describe("finance tracker step 4", { concurrency: 1 }, () => {
  before(async () => {
    await ensureFinanceDeps();
    await exec("npm", ["run", "build"], { cwd: financeDir });
    preview = spawn("npx", ["vite", "preview", "--host", "127.0.0.1", "--port", "4174", "--strictPort"], {
      cwd: financeDir,
      stdio: "ignore",
    });
    await waitFor(url);
  }, { timeout: 180000 });
  after(() => preview?.kill("SIGTERM"));

  test("step 4 passes from the model once, then from the cache with no model calls", { timeout: 180000 }, async () => {
  await rm(cachePath, { force: true });
  await waitFor(url);

  const criteria = parseCriteria(step4);
  assert.equal(criteria.length, 2);
  const browserRun = await runCriteria(criteria, {
    model: financeFixture(),
    budget: new Budget(8000),
    cache: await loadCache(cachePath),
    cachePath,
  });
  for (const result of browserRun) {
    assert.equal(result.verdict, "pass", `${result.criterion.raw}\n${result.detail ?? ""}`);
    assert.ok((result.modelCalls ?? 0) > 0);
  }

  const cached = await loadCache(cachePath);
  assert.ok(cached.entries.length >= 1);
  assert.equal(cached.entries.some((entry) => entry.controls.some((control) => control.purpose === "value-field")), true);

  const replay = await runCriteria(criteria, {
    model: {
      async complete() {
        throw new Error("model should not be called on a cache hit");
      },
    },
    budget: new Budget(8000),
    cache: await loadCache(cachePath),
    cachePath,
  });
  for (const result of replay) {
    assert.equal(result.verdict, "pass", result.detail);
    assert.equal(result.modelCalls ?? 0, 0);
  }

  const cli = await runNode([
    "dist/cli.js",
    "verify",
    "--file",
    "reference/finance-tracker/steps/step-4.md",
    "--url",
    url,
    "--cache",
    cachePath,
    "--out",
    ".devdone/step4",
  ]);
  assert.equal(cli.code, 0, cli.stderr + cli.stdout);
  assert.match(cli.stdout, /DevDone proven/);
  assert.match(cli.stdout, /Model calls: 0/);

  const shell = await runNode([
    "dist/cli.js",
    "verify",
    "--file",
    "reference/finance-tracker/steps/step-1.md",
    "--url",
    url,
    "--cache",
    cachePath,
    "--out",
    ".devdone/step1",
  ]);
  assert.equal(shell.code, 0, shell.stderr + shell.stdout);
  assert.match(shell.stdout, /Model calls: 0/);
});

test("a fresh context keeps one scenario from leaking into the next", { timeout: 120000 }, async () => {
  await waitFor(url);
  const criteria = parseCriteria(
    [
      '- Given £20 Food was added, then the text "£20.00, Food" is visible.',
      '- Given the page loads, then the text "£20.00, Food" is not visible.',
    ].join("\n"),
  );
  const isoCache = path.join(tmpdir(), `devdone-iso-${Date.now()}.json`);
  const session = await startProofSession({ outDir: ".devdone/isolation", video: false });
  const cache = await loadCache(isoCache);
  try {
    for (const criterion of criteria) {
      const opened = await session.openPage();
      const result = await agentMapper.run(
        opened.page,
        { url, model: financeFixture(), budget: new Budget(8000), cache, cachePath: isoCache },
        criterion,
      );
      await opened.close();
      assert.equal(result.verdict, "pass", `${criterion.raw}\n${result.detail ?? ""}`);
    }
  } finally {
    await session.close();
  }
});

test("a changed DOM hash drops the old map and reports rediscovery", { timeout: 120000 }, async () => {
  await waitFor(url);
  const [criterion] = parseCriteria(step4);
  const dir = await mkdtemp(path.join(tmpdir(), "devdone-cache-"));
  const stalePath = path.join(dir, "cache.json");
  const cache = await loadCache(cachePath);
  for (const entry of cache.entries) entry.domHash = `stale-${entry.domHash}`;
  await saveCache(stalePath, cache);
  const [result] = await runCriteria([criterion], {
    model: {
      async complete() {
        throw new Error("parsed steps should survive a DOM change");
      },
    },
    budget: new Budget(8000),
    cache: await loadCache(stalePath),
    cachePath: stalePath,
  });
  assert.equal(result.verdict, "pass", result.detail);
  assert.equal(result.modelCalls ?? 0, 0);
  assert.match(result.detail ?? "", /rediscovered:/);
  const saved = await loadCache(stalePath);
  assert.equal(saved.entries.some((entry) => entry.domHash.startsWith("stale-")), false);
  assert.equal(saved.entries.length, 1);
  assert.ok(saved.scenarios[criteriaKey(criterion.raw)]);
  await rm(dir, { recursive: true, force: true });
});

test("the mock signup criteria still pass on the generic rules", { timeout: 120000 }, async () => {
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

async function runCriteria(criteria, ctx) {
  const { chromium } = await import("playwright");
  const browser = await chromium.launch({ headless: true });
  const results = [];
  try {
    for (const criterion of criteria) {
      const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const page = await context.newPage();
      results.push(await agentMapper.run(page, { url, ...ctx }, criterion));
      await context.close();
    }
  } finally {
    await browser.close();
  }
  return results;
}

async function ensureFinanceDeps() {
  const vite = path.join(financeDir, "node_modules/vite/package.json");
  const installed = await access(vite).then(() => true).catch(() => false);
  if (!installed) await exec("npm", ["ci"], { cwd: financeDir });
}

function exec(cmd, args, opts) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { ...opts, maxBuffer: 10 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (!err) return resolve({ stdout, stderr });
      const output = `${stdout ?? ""}${stderr ?? ""}`.trim();
      if (output) err.message = `${err.message}\n${output}`;
      reject(err);
    });
  });
}

function runNode(args) {
  const env = { ...process.env, DEVDONE_MODEL_API_KEY: "" };
  return new Promise((resolve) => {
    execFile("node", args, { env }, (err, stdout, stderr) => {
      resolve({ code: err && typeof err.code === "number" ? err.code : err ? 1 : 0, stdout, stderr });
    });
  });
}

async function waitFor(target) {
  for (let i = 0; i < 60; i++) {
    try {
      const res = await fetch(target);
      if (res.ok) return;
    } catch {
      // preview is still starting
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`timed out waiting for ${target}`);
}

});
