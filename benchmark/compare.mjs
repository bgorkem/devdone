import assert from "node:assert/strict";
import { add, search } from "../test/explore/plans.mjs";
import { buildDigest } from "../dist/explore/app.js";
import { runAutonomous, runCommitted } from "../dist/explore/run.js";
import { commitPlan } from "../dist/explore/plan.js";
import { evaluate } from "../dist/explore/evaluate.js";

const lines = { search: [55, 82, 98], reset: [56, 83, 98], addition: [70, 71, 84, 99] };

/** Bind the test plans to the pinned short spec and its actual rendered group labels. */
export function journeyInputs(source, journey) {
  const { stages, claims } = structuredClone(({ search, add })[journey].plan);
  if (journey === "add") {
    const group = stages.at(-1).reads.find(r => r.id === "newPair");
    group.expected = ["NZD/USD", "Group G10"];
  }
  const citations = claims.flatMap(({ id }) => lines[id].map(line =>
    ({ claim: id, line, quote: source.lines[line - 1].text, basis: "inferred" })));
  const allowed = stages.slice(1).map(stage => stage.action);
  return { allowed, draft: { stages, claims, citations, exclusions: [] } };
}

/** Return a simulated response with unknown billing. Use the current one-time ID only. */
function answer(value) {
  return { status: 200, body: JSON.stringify(value) };
}

/** Offer the same fixed action order to both strategies, without consulting the private fault label. */
function choose(request) {
  const choice = request.candidates[0];
  return answer({ op: choice.action.op, candidate: choice.id });
}

/** Score immediate status messages without access to table observations or the control. */
export function predict(journey, samples) {
  /** Classify the exact status shown immediately after a particular operation. */
  const status = (index, text) => samples[index].snapshot.split("\n")
    .some(line => line.trim() === '- status "Watchlist count": ' + text) ? "supported" : "contradicted";
  return journey === "search"
    ? { search: status(1, "Showing 1 of 5 pairs"), reset: status(2, "Showing 5 of 5 pairs") }
    : { addition: status(3, "Showing 6 of 6 pairs") };
}

/**
 * Deliberately weak comparison policy. Predict from visible status strings alone.
 * This measures the failure mode of trusting a counter, not model quality.
 */
function statusOnlyProvider(journey) {
  const samples = [];
  return async request => {
    assert.equal(request.role, "autonomous");
    samples.push({ seq: request.observation, snapshot: request.snapshot });
    if (request.candidates.length) return choose(request);
    const result = predict(journey, samples);
    return answer({ op: "finish", prediction: { text: JSON.stringify(result), evidence: samples.map(s => s.seq) } });
  };
}

/** Replay the committed journal against fresh source links and the original reviewed action policy. */
export function replay(source, journey, digest, events) {
  const { draft, allowed } = journeyInputs(source, journey);
  const commitment = commitPlan(source, draft, allowed);
  assert.equal(events[0].payload.build, digest);
  const report = evaluate(commitment.contract, events);
  const { claims, stop } = report;
  assert.ok(stop && ["complete", "blocked"].includes(stop.reason), "Incomplete benchmark execution");
  return { dispositions: Object.fromEntries(claims.map(c => [c.id, c.disposition])),
    commitment, report };
}

/** Run both strategies in fresh contexts on the same snapshot. Neither sees the control trace. */
export async function compare(browser, html, source, journey) {
  const { allowed, draft } = journeyInputs(source, journey);
  const trial = { browser, html, source, allowed };
  const autonomous = await runAutonomous({ ...trial, send: statusOnlyProvider(journey) });
  assert.equal(autonomous.events[0].payload.build, buildDigest(html));
  assert.ok(autonomous.prediction, "Missing autonomous prediction");
  const committed = await runCommitted({ ...trial,
    send: async request => request.role === "planner" ? answer(draft) : choose(request) });
  const { dispositions } = replay(source, journey, buildDigest(html), committed.events);
  return { autonomous, committed, dispositions, predictions: JSON.parse(autonomous.prediction.text) };
}

/** Count healthy, broken and prerequisite-blocked cases separately. Reject missing predictions. */
export function metrics(records, field) {
  const counts = { healthy: 0, supported: 0, broken: 0, detected: 0, falseSupport: 0, ineligible: 0, prematureSupport: 0 };
  for (const record of records) {
    for (const [id, expected] of Object.entries(record.expected)) {
      const actual = record[field][id];
      assert.ok(["supported", "contradicted", "unverified", "error"].includes(actual));
      if (expected === "supported") {
        counts.healthy++;
        if (actual === "supported") counts.supported++;
      } else if (expected === "contradicted") {
        counts.broken++;
        if (actual === "supported") counts.falseSupport++;
        if (actual === "contradicted") counts.detected++;
      } else {
        counts.ineligible++;
        if (actual === "supported") counts.prematureSupport++;
      }
    }
  }
  return counts;
}
