import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { chromium } from "playwright";
import { compile } from "../dist/explore/contracts.js";
import { evaluate } from "../dist/explore/evaluate.js";
import { runScripted } from "../dist/explore/tools.js";
import { fixture } from "./explore/fixture.mjs";
import { add, addScript, search, searchScript } from "./explore/plans.mjs";

let browser;
before(async () => { browser = await chromium.launch(); });
after(async () => { await browser?.close(); });

async function trial(fault, contract = search, script = searchScript) {
  const events = await runScripted(browser, contract, fixture(fault), script);
  const report = evaluate(contract, events);
  return {
    events, report,
    dispositions: report.claims.map(c => c.disposition),
    fact: id => report.facts.find(f => f.id === id),
  };
}

test("healthy search and reset have independent, replayable witnesses", async () => {
  const { report, dispositions, events, fact } = await trial("healthy");
  assert.deepEqual(dispositions, ["supported", "supported"], JSON.stringify(report));
  assert.equal(fact("query").actual, "EUR/USD");
  assert.deepEqual(fact("symbol").actual, [["EUR/USD", "G10"]]);
  assert.equal(fact("restoredRows").actual, 5);
  assert.equal(events.filter(e => e.payload.type === "receipt").length, 2);
  assert.deepEqual(evaluate(search, JSON.parse(JSON.stringify(events))), report);
  assert.equal(browser.contexts().length, 0);

  for (const type of ["intent", "receipt", "settled"]) {
    const damaged = structuredClone(events);
    damaged.splice(damaged.findIndex(e => e.payload.type === type), 1);
    damaged.forEach((e, i) => { e.seq = i + 1; });
    assert.throws(() => evaluate(search, damaged), /Invalid exploration evidence/);
  }
  for (const change of [
    e => { e.attempt = "another"; },
    e => { e.contract = "foreign"; },
    e => { e.payload.action.value = "GBP/USD"; },
    e => { e.payload.verdict = "pass"; },
    e => { e.ms = -1; },
  ]) {
    const damaged = structuredClone(events);
    change(damaged.find(e => e.payload.type === "intent"));
    assert.throws(() => evaluate(search, damaged), /Invalid exploration evidence/);
  }
  const inconsistent = structuredClone(events);
  for (const { payload } of inconsistent) {
    if (payload.type === "sample" && payload.stage === "filter") payload.values[3] = 5;
  }
  assert.throws(() => evaluate(search, inconsistent), /Invalid exploration evidence/);

  const wrongValue = structuredClone(events);
  for (const { payload } of wrongValue) {
    if (payload.type === "sample" && payload.stage === "clear") payload.values[0] = "still active";
  }
  assert.equal(evaluate(search, wrongValue).claims[1].disposition, "contradicted");
  const truncated = events.slice(0, events.findIndex(e => e.payload.stage === "clear"));
  assert.equal(evaluate(search, truncated).claims[1].disposition, "unverified");
});

for (const [fault, expected, detail] of [
  ["ignoreQuery", ["contradicted", "unverified"], "filteredText"],
  ["lostInput", ["unverified", "unverified"], "query"],
  ["noopClear", ["supported", "contradicted"], "cleared"],
  ["statusOnly", ["contradicted", "unverified"], "one"],
  ["wrongSymbol", ["contradicted", "unverified"], "symbol"],
  ["transient", ["contradicted", "unverified"], "filteredText"],
  ["crash", ["error", "error"], null],
]) {
  test(`search and reset: ${fault}`, async () => {
    const { dispositions, fact, report } = await trial(fault);
    assert.deepEqual(dispositions, expected, JSON.stringify(report));
    if (detail) assert.equal(fact(detail).disposition, "contradicted");
    if (fault === "lostInput") assert.equal(fact("filteredText").disposition, "unverified");
    if (fault === "statusOnly" || fault === "wrongSymbol") {
      assert.equal(fact("filteredText").disposition, "supported");
      assert.equal(fact("one").actual, fault === "statusOnly" ? 5 : 1);
    }
  });
}

for (const fault of ["missing", "incomplete", "twoTables", "virtual", "placeholder", "ambiguous"]) {
  test(`unqualified setup prevents dispatch: ${fault}`, async () => {
    const { dispositions, fact, events } = await trial(fault);
    assert.deepEqual(dispositions, ["unverified", "unverified"]);
    assert.equal(fact(fault === "ambiguous" ? "empty" : "five").actual, null);
    assert.ok(!events.some(e => e.payload.type === "intent"));
  });
}

for (const fault of ["healthy", "wrongGroup", "ghostCount"]) {
  test(`add requires a matching row and a single submit: ${fault}`, async () => {
    const { dispositions, fact, events } = await trial(fault, add, [...addScript, addScript.at(-1)]);
    assert.deepEqual(dispositions, [fault === "healthy" ? "supported" : "contradicted"]);
    assert.equal(events.filter(e => e.payload.type === "intent" && e.payload.stage === "submit").length, 1);
    assert.equal(fact("total").actual, "Showing 6 of 6 pairs");
    if (fault !== "healthy") assert.equal(fact("total").disposition, "unverified");
  });
}

test("a script cannot award support, change values or skip a prerequisite", async () => {
  for (const proposal of [{ op: "finish" }, { ...searchScript[0], value: "GBP/USD" }, searchScript[1]]) {
    const { events, dispositions } = await trial("healthy", search, [proposal]);
    assert.deepEqual(dispositions, ["unverified", "unverified"]);
    assert.ok(!events.some(e => e.payload.type === "intent"));
  }
});

test("invalid plans fail before dispatch and compiled plans are immutable", () => {
  for (const change of [
    p => { p.claims[0].mandatory = []; },
    p => { p.stages[0].requires.push("query"); },
    p => { p.stages[1].action.selector = "input"; },
    p => { p.stages[0].reads[3].expected = 0.5; },
    p => { p.stages[1].id = "initial"; },
  ]) {
    const plan = structuredClone(search.plan);
    change(plan);
    assert.throws(() => compile(plan), /Invalid exploration plan/);
  }
  assert.throws(() => { search.plan.stages[1].action.value = "changed"; }, TypeError);
});

test("matching text cannot substitute for a required button", async () => {
  const { dispositions, events } = await trial("wrongRole");
  assert.deepEqual(dispositions, ["supported", "unverified"]);
  assert.equal(events.filter(e => e.payload.type === "intent").length, 1);
});

test("a delayed readiness signal still permits a stable measurement", async () => {
  const { dispositions } = await trial("delayed");
  assert.deepEqual(dispositions, ["supported", "supported"]);
});

test("an unavailable browser is an operational failure", async () => {
  const closed = await chromium.launch();
  await closed.close();
  const events = await runScripted(closed, search, fixture(), searchScript);
  const report = evaluate(search, events);
  assert.equal(report.stop.reason, "error");
  assert.deepEqual(report.claims.map(c => c.disposition), ["error", "error"]);
});
