#!/usr/bin/env node
/**
 * End-to-end check of Finance Tracker step 4 against the real model.
 * Not part of `npm test`. Requires DEVDONE_MODEL_API_KEY.
 *
 *   npm run test:e2e
 */
import { execFile, spawn } from "node:child_process";
import { access, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const financeDir = "reference/finance-tracker";
const port = 4174;
const url = `http://127.0.0.1:${port}/`;

if (!process.env.DEVDONE_MODEL_API_KEY?.trim()) {
  console.error("DEVDONE_MODEL_API_KEY is required. This script calls the real model, not a fixture.");
  process.exit(1);
}

const preview = await startApp();
try {
  const cacheDir = await mkdtemp(path.join(tmpdir(), "devdone-e2e-"));
  const cache = path.join(cacheDir, "cache.json");
  const cold = await devdone(cache, ".devdone/e2e-cold");
  expectProven(cold, /Model calls: [1-9]\d*/, "the cold run did not call the model");
  const warm = await devdone(cache, ".devdone/e2e-cache");
  expectProven(warm, /Model calls: 0\b/, "the cache run still called the model");
  console.log("Finance Tracker step 4 passed with the real model, then again from the cache.");
} finally {
  preview.kill("SIGTERM");
}

async function startApp() {
  const vite = path.join(financeDir, "node_modules/vite/package.json");
  const installed = await access(vite).then(() => true).catch(() => false);
  if (!installed) await run("npm", ["ci"], financeDir);
  await run("npm", ["run", "build"], financeDir);
  const child = spawn("npx", ["vite", "preview", "--host", "127.0.0.1", "--port", String(port), "--strictPort"], {
    cwd: financeDir,
    stdio: "ignore",
  });
  await waitFor(url);
  return child;
}

function devdone(cache, out) {
  return run(
    "node",
    ["dist/cli.js", "verify", "--file", "reference/finance-tracker/steps/step-4.md", "--url", url, "--cache", cache, "--out", out],
    process.cwd(),
  );
}

function expectProven(result, pattern, why) {
  const output = `${result.stdout}\n${result.stderr}`;
  if (result.code !== 0) {
    console.error(output);
    console.error(`step 4 was not proven (exit ${result.code}).`);
    process.exit(result.code);
  }
  if (!pattern.test(output)) {
    console.error(output);
    console.error(why);
    process.exit(1);
  }
}

function run(cmd, args, cwd) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { cwd, maxBuffer: 10 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err && typeof err.code !== "number") return reject(err);
      resolve({ code: err ? err.code : 0, stdout: stdout ?? "", stderr: stderr ?? "" });
    });
  });
}

async function waitFor(target) {
  for (let i = 0; i < 60; i++) {
    try {
      const res = await fetch(target);
      if (res.ok) return;
    } catch {
      // the preview server is still starting
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`timed out waiting for ${target}`);
}
