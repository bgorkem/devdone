import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { chromium } from "playwright";
import { parseCriteria } from "../dist/parse-criteria.js";
import { indexSource, resolveQuote, loadSource } from "../dist/explore/source.js";
import { commitPlan } from "../dist/explore/plan.js";
import { Budget } from "../dist/explore/budget.js";
import { runCommitted, runAutonomous } from "../dist/explore/run.js";
import { evaluate } from "../dist/explore/evaluate.js";
import { search } from "./explore/plans.mjs";
import { fixture } from "./explore/fixture.mjs";

let browser;
before(async () => { browser = await chromium.launch(); });
after(async () => { await browser?.close(); });

const source = indexSource(Buffer.from(search.plan.source));
const allowed = search.plan.stages.slice(1).map(s => s.action);
const draft = {
  stages: search.plan.stages, claims: search.plan.claims,
  citations: [
    { claim: "search", line: 1, quote: "Search for EUR/USD and show one matching pair.", basis: "explicit" },
    { claim: "reset", line: 1, quote: "Clear filters to restore all five pairs.", basis: "explicit" },
  ],
  exclusions: [],
};
/** Simulate a successful provider reply with predictable usage. */
const answer = json => ({ status: 200, body: JSON.stringify(json), tokens: 20 });
/** Select a candidate from the current observation so the test uses a fresh ID. */
const choose = ({ candidates }, op) => answer({ op, candidate: candidates.find(c => c.action.op === op).id });

test("raw UTF-8 citations preserve exact bytes, CRLF and repeated lines", async () => {
  const bytes = Buffer.from("💷 **£35**\r\nrepeat\r\nrepeat\r\nx x");
  const indexed = indexSource(bytes);
  for (const [line, quote] of [[1, "£35"], [2, "repeat"], [3, "repeat"]]) {
    const { startByte, endByte } = resolveQuote(indexed, line, quote);
    assert.equal(bytes.subarray(startByte, endByte).toString(), quote);
  }
  assert.notEqual(indexed.lines[1].startByte, indexed.lines[2].startByte);
  for (const args of [[1, "£30"], [4, "x"], [5, "x"], [1, "\ud83d"]]) {
    assert.throws(() => resolveQuote(indexed, ...args));
  }
  for (const input of [Buffer.from(" "), Buffer.from([0xff]), Buffer.alloc(65537)]) {
    assert.throws(() => indexSource(input));
  }
  assert.ok((await loadSource("mock/criteria.md")).text.length);
});

test("uncovered clauses, explicit exclusions and source changes remain visible", () => {
  const extended = indexSource(Buffer.from(source.text + " Another requirement.\nBackground\nUntouched"));
  const plan = commitPlan(extended, { ...draft, exclusions: [
    { line: 2, kind: "context", reason: "Background only" },
  ] }, allowed);
  assert.ok(plan.uncovered.some(g => g.line === 1 && extended.text.slice(g.startByte, g.endByte).includes("Another")));
  assert.equal(plan.uncovered.find(g => g.line === 2).kind, "context");
  assert.equal(plan.uncovered.find(g => g.line === 3).kind, "omitted");
  assert.notEqual(plan.contract.digest, commitPlan(source, draft, allowed).contract.digest);
  assert.ok(Object.isFrozen(plan.contract.plan.stages[1].action));
});

test("raw prose bypasses the parser and planning precedes browser access", async () => {
  assert.deepEqual(parseCriteria(source.text), []);
  const seen = [];
  const send = async req => {
    seen.push(req.role);
    assert.equal(req.source.text, source.text);
    if (req.role === "planner") {
      assert.equal(browser.contexts().length, 0);
      assert.deepEqual(Object.keys(req).sort(), ["capabilities", "role", "source"]);
      return answer(draft);
    }
    assert.match(req.snapshot, /Search pairs/);
    assert.ok(!("claims" in req));
    return choose(req, req.goal.op);
  };
  const result = await runCommitted({ browser, source, allowed, html: fixture(), send });
  assert.deepEqual(seen, ["planner", "navigator", "navigator"]);
  assert.deepEqual(result.report.claims.map(c => c.disposition), ["supported", "supported"]);
  assert.deepEqual(evaluate(result.commitment.contract, result.events), result.report);
  const other = commitPlan(indexSource(Buffer.from(source.text + "\n")), draft, allowed);
  assert.throws(() => evaluate(other.contract, result.events));
});

test("invalid citations, extra fields and unauthorized writes fail before context creation", async () => {
  for (const edit of [
    d => d.citations.pop(),
    d => d.citations.push(d.citations[0]),
    d => { d.citations[0].quote = "invented"; },
    d => { d.verdict = "pass"; },
    d => { d.stages[1].action.value = "GBP/USD"; },
    d => { d.stages[1].requires = ["one"]; },
  ]) {
    const invalid = structuredClone(draft);
    edit(invalid);
    let opened = false;
    await assert.rejects(runCommitted({ browser: { newContext() { opened = true; } },
      source, allowed, html: fixture(), send: async () => answer(invalid) }));
    assert.equal(opened, false);
  }
});

test("a model verdict cannot dispatch an action or award support", async () => {
  const send = async req => answer(req.role === "planner" ? draft : { op: "finish", verdict: "pass" });
  const result = await runCommitted({ browser, source, allowed, html: fixture(), send });
  assert.ok(result.report.claims.every(c => c.disposition !== "supported"));
  assert.ok(!result.events.some(e => e.payload.type === "intent"));
});

test("autonomous navigation has no plan or answer key and its prediction stays separate", async () => {
  let turn = 0;
  const send = async req => {
    assert.equal(req.role, "autonomous");
    assert.equal(req.source.text, source.text);
    assert.ok(!("goal" in req) && !("claims" in req));
    if (turn++ === 0) return choose(req, "fill");
    assert.match(req.snapshot, /Showing 5 of 5 pairs/);
    return answer({ op: "finish", prediction: { text: "supported", evidence: [req.observation] } });
  };
  const result = await runAutonomous({ browser, source, allowed, html: fixture("ignoreQuery"), send });
  assert.equal(result.prediction.text, "supported");
  assert.deepEqual(result.prediction.evidence, [result.observations[1].seq]);
  assert.equal(result.observations.length, 2);
  assert.equal(result.events.filter(e => e.payload.type === "receipt").length, 1);
  assert.ok(!("report" in result));
  assert.ok(!JSON.stringify(result.events).includes("supported"));
  assert.throws(() => evaluate(search, result.events));
  const committed = await runCommitted({ browser, source, allowed, html: fixture("ignoreQuery"),
    send: async req => req.role === "planner" ? answer(draft) : choose(req, "fill") });
  assert.deepEqual(committed.report.claims.map(c => c.disposition), ["contradicted", "unverified"]);
});

test("an expired candidate cannot repeat a write", async () => {
  let first;
  const result = await runAutonomous({ browser, source, allowed, html: fixture(),
    send: async req => first ??= choose(req, "fill") });
  assert.equal(result.events.filter(e => e.payload.type === "intent").length, 1);
  assert.equal(result.events.at(-1).payload.reason, "blocked");
});

test("each retry is reserved, unknown usage stays charged, invalid responses stop", async () => {
  const budget = new Budget(3);
  const req = { role: "planner", source };
  const replies = [{ status: 429 }, { status: 503 }, answer(draft)];
  assert.deepEqual(await budget.ask(async () => replies.shift(), req), draft);
  assert.deepEqual(budget.attempts.map(a => a.status), [429, 503, 200]);
  assert.ok(budget.attempts[0].charged >= 32768);
  assert.equal(budget.attempts[2].charged, 20);
  await assert.rejects(budget.ask(assert.fail, req), /Budget/);
  await assert.rejects(new Budget(2, 1).ask(assert.fail, req), /Budget/);
  for (const response of [{ status: 200, body: "{" }, { status: 400 }, { ...answer({}), tokens: -1 }]) {
    const b = new Budget();
    await assert.rejects(b.ask(async () => response, req));
    assert.equal(b.attempts.length, 1);
  }
});

test("cancellation bounds a stalled transport and retains the charge", async () => {
  const controller = new AbortController();
  const b = new Budget(3, 100000, 5000, controller.signal);
  const pending = b.ask(() => new Promise(() => {}), { role: "planner", source });
  controller.abort();
  await assert.rejects(pending, /abort/i);
  assert.equal(b.attempts.length, 1);
  assert.equal(b.attempts[0].usageKnown, false);
});

test("autonomous predictions cannot cite fabricated evidence", async () => {
  const send = async () => answer({ op: "finish", prediction: { text: "pass", evidence: [999] } });
  const result = await runAutonomous({ browser, source, allowed, html: fixture(), send });
  assert.equal(result.prediction, undefined);
  assert.equal(result.events.at(-1).payload.reason, "blocked");
});

test("a navigator cannot change the committed action to another allowed one", async () => {
  const send = async req => req.role === "planner" ? answer(draft) : choose(req, "click");
  const result = await runCommitted({ browser, source, allowed, html: fixture(), send });
  assert.equal(result.report.stop.reason, "blocked");
  assert.ok(result.report.claims.every(c => c.disposition === "unverified"));
  assert.ok(!result.events.some(e => e.payload.type === "intent"));
});

test("a transport failure preserves already settled evidence without another write", async () => {
  const send = async req => {
    if (req.role === "planner") return answer(draft);
    if (req.goal.op === "fill") return choose(req, "fill");
    throw new Error("private transport detail");
  };
  const result = await runCommitted({ browser, source, allowed, html: fixture(), send });
  assert.deepEqual(result.report.claims.map(c => c.disposition), ["supported", "error"]);
  assert.equal(result.events.filter(e => e.payload.type === "intent").length, 1);
  assert.ok(!JSON.stringify(result).includes("private transport detail"));
  assert.equal(browser.contexts().length, 0);
});
