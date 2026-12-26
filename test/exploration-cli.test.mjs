import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createServer } from "node:http";
import { mkdtemp, readFile, readdir, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import { canonicalJson, sha256Bytes } from "../dist/provenance/hash.js";
import { checkExploration } from "../dist/explore/read-bundle.js";

const spec = "docs/examples/explore";
const plan = path.join(spec, "plan.json");
const html = await readFile(path.join(spec, "index.html"), "utf8");

/** Invoke the public CLI with no model credentials and require exactly one JSON result. */
async function cli(code, ...args) {
  const result = await promisify(execFile)(process.execPath, ["dist/cli.js", ...args, "--json"], {
    env: { ...process.env, DEVDONE_MODEL_API_KEY: "", OPENAI_API_KEY: "" }, timeout: 30000,
  }).catch(error => error);
  assert.equal(result.code ?? 0, code, result.stderr + result.stdout);
  assert.doesNotMatch(result.stdout, /DevDone proven/);
  return JSON.parse(result.stdout);
}

/** Serve only the synthetic document and keep a sentinel next to every run. */
async function fixture(t) {
  const dir = await mkdtemp(path.join(tmpdir(), "devdone-advisory-"));
  const sentinel = path.join(dir, "sentinel");
  await writeFile(sentinel, "preserve");
  const requests = [];
  const server = createServer((req, res) => {
    requests.push(req.url);
    if (req.url === "/redirect") return res.writeHead(302, { Location: "/" }).end();
    const body = req.url === "/broken" ? html.replace('"Running"', '"Ready"')
      : req.url === "/error" ? html.replace('document.querySelector("button").onclick', 'throw Error("private exception"); window.handler')
      : html;
    res.writeHead(200, { "Content-Type": "text/html" }).end(body);
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => {
    server.close();
    assert.equal(await readFile(sentinel, "utf8"), "preserve");
    await rm(dir, { recursive: true, force: true });
  });
  const url = "http://127.0.0.1:" + server.address().port;
  const args = ["explore", "--spec", spec, "--plan", plan, "--out", dir];
  return { dir, requests, url, args, run: (route, code = 0) => cli(code, ...args, "--url", url + route) };
}

test("CLI runs in private siblings, reports contradictions and checks source and trust separately", async t => {
  const { run, dir } = await fixture(t);
  const [good, bad] = await Promise.all([run("/"), run("/broken")]);
  assert.notEqual(good.runDir, bad.runDir);
  assert.equal((await stat(good.runDir)).mode & 0o077, 0);
  assert.equal(good.advisory, true);
  assert.equal(good.counts.supported, 1);
  assert.equal(bad.counts.contradicted, 1);
  assert.equal(bad.facts.find(f => f.id === "running").actual, "Ready");
  assert.equal(bad.usage.requests, 0);
  assert.deepEqual((await readdir(good.runDir)).sort(), ["exploration.json", "ledger.jsonl", "manifest.json"]);
  const args = ["check-exploration", bad.runDir];
  const replay = await cli(0, ...args);
  assert.equal(replay.checks.trust, "unanchored");
  assert.deepEqual(replay.findings, bad.findings);
  const pinned = await cli(0, ...args, "--digest", bad.manifestSha256, "--spec", spec);
  assert.equal(pinned.checks.source, "matched");
  assert.equal(pinned.checks.trust, "anchored");
  assert.equal((await cli(3, ...args, "--digest", "0".repeat(64))).checks.trust, "failed");
  assert.equal((await cli(3, ...args, "--commit", "0".repeat(40))).checks.commit, "failed");
  assert.equal((await cli(3, ...args, "--file", plan)).checks.source, "failed");
  assert.equal((await cli(1, "check-exploration", path.join(dir, "missing"))).execution, "error");
});

test("incompatible options, empty sources, stale plans and unsafe paths fail before network access", async t => {
  const { args, dir, requests, url } = await fixture(t);
  for (const flags of [["--post"], ["--triage"], ["--mode", "gate"], ["--metrics", "x"], ["--fail-fast"],
    ["--file", plan], ["--plan", plan], ["--issue", "1"]]) {
    await cli(1, ...args, "--url", url, ...flags);
  }
  for (const invalid of ["file:///tmp/test", "https://example.com", url + "?token=secret"]) {
    await cli(1, ...args, "--url", invalid);
  }
  const file = path.join(dir, "source");
  const local = ["explore", "--url", url, "--file", file, "--plan", plan, "--out"];
  await writeFile(file, "   \n");
  await cli(2, ...local, dir);
  await writeFile(file, "unrelated source");
  await cli(1, ...local, dir);
  const alias = path.join(dir, "alias");
  await symlink(dir, alias, "dir");
  for (const out of [alias, path.join(alias, "nested"), ".", path.parse(dir).root]) {
    await cli(1, "explore", "--spec", spec, "--plan", plan, "--url", url, "--out", out);
  }
  assert.deepEqual(requests, []);
  assert.deepEqual((await readdir(dir)).sort(), ["alias", "sentinel", "source"]);
});

test("redirects are refused and operational errors retain a replayable diagnostic", async t => {
  const { requests, run } = await fixture(t);
  await run("/redirect", 1);
  assert.deepEqual(requests, ["/redirect"]);
  const failed = await run("/error", 1);
  assert.equal(failed.execution, "error");
  assert.equal(failed.counts.error, 1);
  assert.doesNotMatch(JSON.stringify(failed), /private exception/);
  assert.equal((await cli(0, "check-exploration", failed.runDir)).execution, "error");
});

test("offline replay rejects forged summaries and invalid evidence even with refreshed local hashes", async t => {
  const { run } = await fixture(t);
  const { runDir, manifestSha256 } = await run("/");
  const file = path.join(runDir, "exploration.json");
  const manifestPath = path.join(runDir, "manifest.json");
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  const original = JSON.parse(await readFile(file, "utf8"));
  for (const edit of [
    doc => { doc.report.counts.supported++; },
    doc => { doc.script.draft.citations[0].quote = "invented"; },
    doc => { doc.commitment.spans[0].endByte++; },
    doc => { doc.events[1].attempt = "another"; },
    doc => { doc.events.find(e => e.payload.type === "receipt").payload.intent = 1; },
    doc => { doc.events.pop(); },
    doc => { doc.metadata.buildSha256 = "0".repeat(64); },
    doc => { doc.schema = "unknown"; },
  ]) {
    const changed = structuredClone(original);
    edit(changed);
    const bytes = canonicalJson(changed) + "\n";
    await writeFile(file, bytes);
    assert.equal((await checkExploration(runDir)).checks.integrity, "failed");
    manifest.files["exploration.json"] = sha256Bytes(bytes);
    await writeFile(manifestPath, canonicalJson(manifest) + "\n");
    assert.equal((await checkExploration(runDir)).checks.consistency, "failed");
    assert.equal((await checkExploration(runDir, { digest: manifestSha256 })).checks.trust, "failed");
  }
  await rm(file);
  assert.equal((await checkExploration(runDir)).checks.integrity, "failed");
  await symlink(manifestPath, file);
  assert.equal((await checkExploration(runDir)).checks.integrity, "failed");
});
