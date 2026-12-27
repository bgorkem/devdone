import assert from "node:assert/strict";
import { createServer } from "node:http";
import { link, mkdir, mkdtemp, rm, symlink, truncate, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { buildDigest, launchExplorationBrowser, snapshotApp } from "../dist/explore/app.js";
import { compile } from "../dist/explore/contracts.js";
import { evaluate } from "../dist/explore/evaluate.js";
import { runScripted } from "../dist/explore/tools.js";

const policy = { ready: { role: "heading", name: "Dashboard" }, completeTable: true };
const main = '<main><h1>Dashboard</h1><output aria-label="State">Pending</output></main>';
const html = main + '<link rel="stylesheet" href="/style.css"><script type="module" src="/app.js"></script>';
const code = `
  import { result } from "./result.js";
  const state = document.querySelector("output");
  state.textContent = localStorage.seen || getComputedStyle(state).color !== "rgb(0, 128, 0)" ? "Wrong" : result;
  localStorage.seen = "yes";
`;
const state = { kind: "text", name: "State", expected: "Ready" };
let browser;
before(async () => { browser = await launchExplorationBrowser(); });
after(async () => { await browser?.close(); });

/** Construct a disposable public build with a module dependency and separate stylesheet. */
async function build(t) {
  const directory = await mkdtemp(path.join(tmpdir(), "devdone-static-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await writeFile(path.join(directory, "index.html"), html);
  await writeFile(path.join(directory, "style.css"), "output {color:green}");
  await writeFile(path.join(directory, "app.js"), code);
  await writeFile(path.join(directory, "result.js"), 'export const result = "Ready";');
  return directory;
}

/** Observe a single fact without offering any write permissions. */
async function read(app, predicate = state) {
  const contract = compile({
    source: "Check the initial view",
    stages: [{ id: "start", requires: [], reads: [{ id: "observed", requires: [], ...predicate }] }],
    claims: [{ id: "initial", mandatory: ["observed"] }],
  });
  const events = await runScripted(browser, contract, app, []);
  assert.equal(events[0].payload.build, buildDigest(app));
  assert.equal(browser.contexts().length, 0);
  return evaluate(contract, events);
}

test("a frozen build loads CSS and nested modules, with fresh storage on each attempt", async t => {
  const dir = await build(t);
  const app = await snapshotApp(dir, policy);
  assert.equal((await snapshotApp(dir, policy)).digest, app.digest);
  await writeFile(path.join(dir, "result.js"), 'export const result = "Changed";');
  const mutated = await snapshotApp(dir, policy);
  assert.notEqual(mutated.digest, app.digest);
  assert.equal((await read(mutated)).claims[0].disposition, "contradicted");
  for (let i = 0; i < 2; i++) assert.equal((await read(app)).claims[0].disposition, "supported");
});

test("missing, hidden and unreviewed tables never establish an empty collection", async t => {
  const dir = await build(t);
  for (const [table, complete] of [["", true], ["<table hidden><tbody></tbody></table>", true],
    ['<table style="width:100%"><tbody></tbody></table>', false],
    ['<table data-complete="true"><tbody></tbody></table>', false],
    ['<table><thead><tr><th>Name</th></tr></thead><tbody hidden></tbody></table>', true],
    ['<table data-complete="false"><tbody></tbody></table>', true]]) {
    await writeFile(path.join(dir, "index.html"), main.replace("</main>", table + "</main>"));
    const result = await read(await snapshotApp(dir, { ...policy, completeTable: complete }), { kind: "rowCount", expected: 0 });
    assert.equal(result.claims[0].disposition, "unverified");
  }
});

test("reject links, private files, oversized assets and invalid readiness rules", async t => {
  const dir = await build(t);
  const source = path.join(dir, "app.js");
  const alias = path.join(dir, "alias.js");
  for (const create of [symlink, link]) {
    await create(source, alias);
    await assert.rejects(snapshotApp(dir, policy));
    await rm(alias);
  }
  await assert.rejects(snapshotApp(dir, { ...policy, ready: { role: "heading", name: "" } }));
  const secret = path.join(dir, ".env");
  await writeFile(secret, "dummy");
  await assert.rejects(snapshotApp(dir, policy));
  await rm(secret);
  await truncate(source, 9 * 1024 * 1024);
  await assert.rejects(snapshotApp(dir, policy));
  await rm(source);
  await mkdir(path.join(dir, "nested"));
  await symlink(dir, path.join(dir, "nested", "loop"));
  await assert.rejects(snapshotApp(dir, policy));
});

test("policy violations prevent support and no browser request reaches a listening server", async t => {
  const dir = await build(t);
  let connections = 0;
  const server = createServer((_, response) => response.end());
  server.on("connection", () => { connections++; });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const host = "127.0.0.1:" + server.address().port;
  for (const attempt of [
    `fetch("http://${host}/").catch(() => {})`,
    'try { new RTCPeerConnection().close() } catch {}',
    'try { new webkitRTCPeerConnection().close() } catch {}',
    'try { new WebTransport("https://127.0.0.1:1/") } catch {}',
    `new WebSocket("ws://${host}/")`,
    `window.open("http://${host}/")`,
    'navigator.serviceWorker.register("/app.js").catch(() => {})',
    'const a=document.createElement("a"); a.download="asset"; a.href="/app.js"; document.body.append(a); a.click()',
    `location.href = "http://${host}/"`,
    `document.body.appendChild(document.createElement("iframe")).src = "http://${host}/"`,
    'document.body.appendChild(document.createElement("script")).src = "/missing.js"',
  ]) {
    await writeFile(path.join(dir, "index.html"), main.replace("Pending", "Ready") + "<script>" + attempt + "</script>");
    const report = await read(await snapshotApp(dir, policy));
    assert.equal(report.claims[0].disposition, "error", attempt);
  }
  assert.equal(connections, 0);
});

test("inline fixtures cannot silently use peer connections or WebTransport", async () => {
  const fixture = main.replace("<main>", '<main data-ready="true">').replace("Pending", "Ready");
  for (const name of ["RTCPeerConnection", "webkitRTCPeerConnection", "WebTransport"]) {
    const result = await read(fixture + `<script>try { new window["${name}"]() } catch {}</script>`);
    assert.equal(result.claims[0].disposition, "error", name);
  }
});
