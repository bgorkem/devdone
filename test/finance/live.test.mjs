import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import { manifestFor } from "../../dist/explore/bundle.js";
import { canonicalJson } from "../../dist/provenance/hash.js";

const spec = "docs/examples/live";
const quote = (await readFile(spec + "/spec.md", "utf8")).trim();
const { draft } = JSON.parse(await readFile("docs/examples/static-app/plan.json", "utf8"));
draft.citations[0].quote = quote;

/** Serve chat completions on loopback only. Record requests to verify role isolation and retry behavior. */
async function fixture(t, reply) {
  const dir = await mkdtemp(path.join(tmpdir(), "devdone-live-"));
  const calls = [];
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const wire = JSON.parse(body);
    const data = JSON.parse(wire.messages[1].content);
    calls.push({ wire, data, path: req.url, auth: req.headers.authorization });
    const { status = 200, content, usage = { total_tokens: 100 } } = reply(data, calls.length);
    if (status !== 200) return res.writeHead(status, { Location: "/redirect" }).end("private-error");
    res.end(JSON.stringify({ usage, choices: [{ finish_reason: "stop", message: { content: JSON.stringify(content) } }] }));
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => {
    server.close();
    await rm(dir, { recursive: true, force: true });
  });
  const args = ["explore", "--live", "--spec", spec, "--policy", spec + "/policy.json",
    "--app-dir", "reference/finance-tracker/dist", "--out", dir];
  /** Run the built CLI with synthetic credentials. Replay gets no provider credentials. */
  async function run(code, env = {}, command = args) {
    const result = await promisify(execFile)(process.execPath, ["dist/cli.js", ...command, "--json"], {
      timeout: 30000, env: { ...process.env, OPENAI_API_KEY: "", DEVDONE_MODEL_API_KEY: "local",
        DEVDONE_MODEL: "stub", DEVDONE_MODEL_BASE_URL: "http://127.0.0.1:" + server.address().port + "/v1",
        DEVDONE_EXPLORE_MAX_CENTS: "100", DEVDONE_EXPLORE_USD_PER_MILLION: "5",
        DEVDONE_MODEL_BUDGET_TOKENS: "100000", ...env },
    }).catch(e => e);
    assert.equal(result.code ?? 0, code, result.stdout + result.stderr);
    assert.doesNotMatch(result.stdout + result.stderr, /private-error|Bearer local/);
    return JSON.parse(result.stdout);
  }
  return { run, calls, args };
}

test("live CLI separates roles, retries, measures React and replays usage offline", async t => {
  const { calls, run } = await fixture(t, (data, n) => {
    if (n === 1) return { status: 429 };
    if (data.lines) return { content: draft };
    return { content: { op: data.goal.op, candidate: data.candidates[0].id } };
  });
  const result = await run(0);
  assert.equal(result.counts.supported, 1);
  assert.equal(result.usage.actions, 3);
  assert.equal(result.usage.requests, 5);
  assert.equal(result.usage.tokens, 400);
  assert.equal(result.usage.unknownUsage, 1);
  assert.equal(result.usage.estimatedMaxMicroUsd, result.usage.chargedTokens * 5);
  assert.ok(result.usage.chargedTokens > 8192);
  assert.ok(calls.every(c => c.path === "/v1/chat/completions" && c.auth === "Bearer local"));
  assert.deepEqual(Object.keys(calls[0].data).sort(), ["capabilities", "lines"]);
  assert.equal(calls[0].data.lines[0].text, quote);
  assert.equal(calls[0].wire.max_completion_tokens, 8192);
  assert.deepEqual(calls.slice(2).map(c => c.data.candidates.length), [3, 2, 1]);
  assert.match(calls[2].data.snapshot, /Finance Tracker/);
  assert.deepEqual(Object.keys(calls[2].data).sort(), ["candidates", "goal", "snapshot"]);
  const file = path.join(result.runDir, "exploration.json");
  const text = await readFile(file, "utf8");
  assert.doesNotMatch(text, /Bearer local|accessibility snapshot|private-error/);
  const doc = JSON.parse(text);
  assert.equal(doc.metadata.engine, "live");
  const replay = ["check-exploration", result.runDir, "--spec", spec];
  assert.deepEqual((await run(0, { DEVDONE_MODEL_API_KEY: "" }, replay)).usage, result.usage);
  doc.live.attempts[1].charged++;
  const changed = Buffer.from(canonicalJson(doc) + "\n");
  await writeFile(file, changed);
  await writeFile(path.join(result.runDir, "manifest.json"),
    manifestFor(changed, await readFile(path.join(result.runDir, "ledger.jsonl"))));
  assert.equal((await run(3, {}, replay)).checks.consistency, "failed");
  assert.equal(calls.length, 5);
});

test("unauthorized navigation cannot replace a committed goal", async t => {
  const { run } = await fixture(t, data => ({ content: data.lines ? draft :
    { op: data.candidates[1].action.op, candidate: data.candidates[1].id }, usage: null }));
  const result = await run(0);
  assert.equal(result.stopReason, "blocked");
  assert.equal(result.counts.unverified, 1);
  assert.equal(result.usage.actions, 0);
  assert.equal(result.usage.unknownUsage, 2);
});

test("live mode rejects unsafe configuration, inadequate funds and incompatible flags before sending", async t => {
  const { calls, run, args } = await fixture(t, () => ({ status: 400 }));
  await run(1, { DEVDONE_MODEL_API_KEY: "private-error" });
  await run(1, { DEVDONE_EXPLORE_MAX_CENTS: "" });
  await run(1, {}, args.slice(0, 1).concat(args.slice(2)));
  await run(1, {}, [...args.slice(0, -1), "."]);
  await run(1, {}, [...args, "--build-digest", "0".repeat(64)]);
  await run(1, {}, [...args, "--plan", "unused"]);
  await run(1, {}, [...args, "--url", "http://localhost"]);
  assert.equal((await run(1, { DEVDONE_EXPLORE_MAX_CENTS: "1" })).usage.requests, 0);
  assert.equal((await run(1, { DEVDONE_MODEL_BUDGET_TOKENS: "200" })).usage.requests, 0);
  assert.equal(calls.length, 0);
});

test("invalid plans, missing actions and redirects fail before navigation", async t => {
  const { calls, run } = await fixture(t, (_, n) => {
    if (n === 1) return { content: { ...draft, citations: [] } };
    if (n === 2) return { content: { ...draft, stages: draft.stages.slice(0, 1),
      claims: [{ ...draft.claims[0], mandatory: ["empty"] }] } };
    return { status: 307 };
  });
  assert.equal((await run(1)).phase, "plan validation");
  assert.equal((await run(1)).phase, "plan validation");
  assert.equal((await run(1)).phase, "planning");
  assert.equal(calls.length, 3);
});

test("failed navigation keeps earlier facts and counts each server retry", async t => {
  const { run, calls } = await fixture(t, data => data.lines ? { content: draft } : { status: 503 });
  const result = await run(1);
  assert.equal(result.execution, "error");
  assert.equal(result.facts[0].disposition, "supported");
  assert.equal(result.usage.actions, 0);
  assert.equal(result.usage.unknownUsage, 3);
  assert.equal(calls.length, 4);
});
