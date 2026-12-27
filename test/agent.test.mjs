import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, readFile, writeFile, symlink, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createModel } from "../dist/model.js";
import { investigate } from "../dist/agent.js";
import { launchBrowser, openFixture, snapshotApp } from "../dist/app.js";
import { observe, perform } from "../dist/tools.js";

const env = { DEVDONE_MODEL_API_KEY: "local", DEVDONE_MODEL: "mock", DEVDONE_MODEL_BASE_URL: "http://127.0.0.1:1",
  DEVDONE_EXPLORE_USD_PER_MILLION: "5", DEVDONE_EXPLORE_MAX_CENTS: "100" };

/** Create a private fixture and evidence directory with cleanup scoped to the test. */
async function temporary(t) {
  const dir = await mkdtemp(path.join(tmpdir(), "devdone-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test("reject unsafe providers, trivial budgets and malformed limits before dispatch", async () => {
  assert.throws(() => createModel({ ...env, DEVDONE_MODEL_API_KEY: "real" }));
  assert.throws(() => createModel({ ...env, DEVDONE_MODEL_BUDGET_TOKENS: "-1" }));
  const model = createModel({ ...env, DEVDONE_EXPLORE_MAX_CENTS: "1" });
  await assert.rejects(model.ask([], AbortSignal.timeout(1000)), /Budget exhausted.*next request reserves \d+.*1 cents/);
  assert.equal(model.usage.requests, 0);
});

test("provider errors retain their reservation and do not expose HTTP response bodies", async t => {
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    assert.equal(options.redirect, "error");
    return new Response("sensitive", { status: 429 });
  });
  const model = createModel(env);
  await assert.rejects(model.ask([], AbortSignal.timeout(1000)), e => e.message === "Provider HTTP 429");
  assert.equal(model.usage.unknown, 1);
  assert.ok(model.usage.chargedTokens > 4096);
  assert.equal(model.usage.estimatedMicroUsd, model.usage.chargedTokens * 5);
});

test("static snapshots reject links and private build files", async t => {
  const dir = await temporary(t);
  await symlink("absent", path.join(dir, "index.html"));
  await assert.rejects(snapshotApp(dir));
  const second = await temporary(t);
  await writeFile(path.join(second, ".env"), "hidden");
  await assert.rejects(snapshotApp(second));
});

test("one conversation preserves raw prose and corrects fabricated evidence without dispatching writes", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const context = await browser.newContext({ offline: true, serviceWorkers: "block" });
  const page = await openFixture(context, await snapshotApp("scenarios/cards"), assert.fail);
  const dir = await temporary(t);
  const trace = { observations: [], actions: [], browserMs: 0 };
  const spec = "An unstructured note about a shelf.";
  let calls = 0;
  const model = { async ask(messages) {
    calls++;
    assert.ok(messages[1].content.includes(spec));
    assert.equal(messages.length, 1 + calls * 2);
    if (calls === 1) return JSON.stringify({ tool: "screenshot" });
    assert.ok(Array.isArray(messages[4].content));
    return JSON.stringify({ tool: "finish", findings: [{ line: 1, requirement: "Shelf", expected: "Books",
      observed: "Two books", verdict: "pass", evidence: [calls === 2 ? 99 : 1] }] });
  } };
  const findings = await investigate(page, spec, model, trace, dir, AbortSignal.timeout(10000));
  assert.equal(calls, 3);
  assert.equal(trace.observations.length, 2);
  let attempts = 0;
  const invalid = { async ask(messages) {
    if (++attempts === 2) assert.match(messages.at(-1).content, /findings\[0\] line/);
    return JSON.stringify({ tool: "finish", findings: [{ line: 99 }] });
  } };
  const partial = { observations: [], actions: [], browserMs: 0 };
  await assert.rejects(investigate(page, spec, invalid, partial, await temporary(t), AbortSignal.timeout(5000)),
    /Invalid findings after correction.*line/);
  assert.equal(attempts, 2);
  assert.equal(partial.observations.length, 1);
  assert.deepEqual(findings[0].evidence, [1]);
  assert.equal(trace.actions.length, 1);
  assert.ok((await readFile(path.join(dir,"1.jpg"))).length > 100);
  const snapshot = await observe(page);
  for (const ref of ["#target", "e99999", "e1 >> button"]) {
    assert.match(await perform(page, { tool: "click", ref }, snapshot), /No action/);
  }
});

test("an attempted connection outside the static build triggers isolation failure", async t => {
  const dir = await temporary(t);
  await writeFile(path.join(dir, "index.html"), '<script>fetch("https://example.invalid").catch(()=>{})</script>');
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const context = await browser.newContext({ offline: true, serviceWorkers: "block" });
  const blocked = new AbortController();
  await openFixture(context, await snapshotApp(dir), () => blocked.abort());
  if (!blocked.signal.aborted) await new Promise((resolve, reject) => {
    const timer = setTimeout(reject, 3000);
    blocked.signal.addEventListener("abort", () => { clearTimeout(timer); resolve(); }, { once: true });
  });
  assert.ok(blocked.signal.aborted);
});

test("CLI rejects linked output ancestors and preserves original UTF-8 bytes", async t => {
  const { execFile } = await import("node:child_process");
  const { promisify } = await import("node:util");
  const { realpath, readdir } = await import("node:fs/promises");
  const { createHash } = await import("node:crypto");
  const { createServer } = await import("node:http");
  const root = await realpath(await temporary(t));
  const external = await temporary(t);
  await symlink(external, path.join(root, "link"), "dir");
  const spec = path.join(root, "spec.md");
  const original = "\uFEFFFilter books and reset.";
  await writeFile(spec, original);
  // A fixed transport response isolates formatting and hashing from any browser journey.
  const content = JSON.stringify({ tool: "finish", findings: [{ line: 1, requirement: "Example",
    expected: "Example", observed: "Example", verdict: "pass", evidence: [1] }] });
  const server = createServer((req, res) => {
    req.resume();
    res.end(JSON.stringify({ choices: [{ finish_reason: "stop", message: { content } }] }));
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  /** Run the public command with an isolated provider and a caller-selected evidence parent. */
  const run = (out, flags = ["--json"]) => promisify(execFile)(process.execPath, ["dist/cli.js", "verify", "--spec", spec,
    "--app-dir", "scenarios/cards", "--out", path.join(root, out, "runs"), ...flags],
    { env: { ...process.env, ...env, DEVDONE_MODEL_BASE_URL: "http://127.0.0.1:" + server.address().port } });
  await assert.rejects(run("link"), error => JSON.parse(error.stdout).error === "Unsafe output directory");
  assert.deepEqual(await readdir(external), []);
  const { stdout: human } = await run("private", []);
  assert.match(human, /✓ PASS  1\. Example/);
  assert.match(human, /Evidence  1\.jpg/);
  assert.match(human, /1 passed  ·  0 failed  ·  0 unclear/);
  assert.doesNotMatch(human, /\x1b/);
  const { stdout } = await run("private");
  const { dir, source } = JSON.parse(stdout);
  assert.equal(source, createHash("sha256").update(original).digest("hex"));
  assert.equal(JSON.parse(await readFile(path.join(dir, "report.json"), "utf8")).spec, original);
});

test("a blank line cannot be cited and unclear work can resume once without renumbering evidence", async t => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const page = await openFixture(await browser.newContext({ offline: true }), await snapshotApp("scenarios/cards"), assert.fail);
  const trace = { observations: [], actions: [], browserMs: 0 };
  let turns = 0;
  const model = { async ask(messages) {
    turns++;
    assert.deepEqual(JSON.parse(messages[1].content).specification, [[1,"Books"],[null,""],[3,"Check shelf"],[null,""]]);
    if (turns === 2) assert.match(messages.at(-1).content, /Valid IDs: 1, 3$/);
    if (turns === 3) {
      assert.match(messages.at(-1).content, /browser session is still open/);
      return JSON.stringify({ tool: "reload" });
    }
    assert.ok(turns <= 4);
    const finding = { line: 3, requirement: "Shelf", expected: "Books", observed: "Ambiguous",
      verdict: "unclear", evidence: [turns === 4 ? 2 : 1] };
    return JSON.stringify({ tool: "finish", findings: [finding, { ...finding, line: turns === 1 ? 4 : 3 }] });
  } };
  const result = await investigate(page, "Books\n\nCheck shelf\n", model, trace, await temporary(t), AbortSignal.timeout(10000));
  assert.equal(turns, 4);
  assert.equal(trace.observations.length, 2);
  assert.deepEqual(result.map(item => item.verdict), ["unclear", "unclear"]);
});

test("price cache reads once and treat absent usage details as uncached", async t => {
  const rates = { ...env, DEVDONE_MODEL_INPUT_USD_PER_MILLION: "0.75",
    DEVDONE_MODEL_CACHED_INPUT_USD_PER_MILLION: "0.075", DEVDONE_MODEL_OUTPUT_USD_PER_MILLION: "4.50" };
  assert.throws(() => createModel({ ...rates, DEVDONE_MODEL_OUTPUT_USD_PER_MILLION: undefined }));
  const model = createModel(rates);
  for (const cached of [400, undefined]) {
    t.mock.method(globalThis, "fetch", async () => Response.json({
      choices: [{ finish_reason: "stop", message: { content: "{}" } }],
      usage: { prompt_tokens: 1000, completion_tokens: 100, total_tokens: 1100,
        prompt_tokens_details: { cached_tokens: cached } }
    }));
    await model.ask([], AbortSignal.timeout(1000));
  }
  assert.equal(model.usage.cachedInputTokens, 400);
  assert.equal(model.usage.estimatedMicroUsd, 2130);
  assert.equal(model.usage.chargedTokens, 2200);
});
