import assert from "node:assert/strict";
import { canonicalJson, isSha256Hex, sha256Bytes } from "../dist/provenance/hash.js";
import { indexSource } from "../dist/explore/source.js";
import { revision, specDigest, variants } from "./build.mjs";
import { journeyInputs, metrics, predict, replay } from "./compare.mjs";
import { labels } from "./control.mjs";

/** Check the fixed comparison driver's action sequence and recalculate its immediate prediction. */
function prediction(source, { journey, buildSha256, autonomous }) {
  const { events, observations } = autonomous;
  const { allowed } = journeyInputs(source, journey);
  const digest = sha256Bytes(canonicalJson({ source: source.sha256, allowed, role: "autonomous" }));
  assert.equal(events.length, 3 * allowed.length + 3);
  assert.equal(observations.length, allowed.length + 1);
  assert.deepEqual(events[0].payload, { type: "start", build: buildSha256 });
  assert.ok(events.every((e, i) => e.attempt === events[0].attempt && e.contract === digest && e.seq === i + 1));
  for (const [i, observation] of observations.entries()) {
    const sample = events[1 + i * 3];
    const stage = "observation-" + i;
    assert.equal(sample.payload.stage, stage);
    assert.equal(sample.payload.type, "sample");
    assert.equal(observation.seq, sample.seq);
    if (i === allowed.length) break;
    assert.deepEqual(events[sample.seq].payload, { type: "intent", stage, action: allowed[i] });
    assert.deepEqual(events[sample.seq + 1].payload, { type: "receipt", stage, intent: sample.seq + 1 });
  }
  assert.equal(events.at(-1).payload.type, "stop");
  assert.equal(events.at(-1).payload.reason, "finish");
  assert.deepEqual(autonomous.prediction.evidence, observations.map(o => o.seq));
  const result = predict(journey, observations);
  assert.deepEqual(JSON.parse(autonomous.prediction.text), result);
  return result;
}

/** Require both journeys on every distinct build before including any scores in the summary. */
export function checkMatrix(records) {
  assert.equal(records.length, variants.length * 2);
  const builds = new Set();
  for (const variant of variants) {
    const pair = records.filter(r => r.variant === variant);
    assert.deepEqual(pair.map(r => r.journey).sort(), ["add", "search"]);
    const digest = pair[0].buildSha256;
    assert.ok(typeof digest === "string" && isSha256Hex(digest) && digest === pair[1].buildSha256);
    builds.add(digest);
  }
  assert.equal(builds.size, variants.length);
}

/**
 * Recompute both arms from a saved run. Reject any mismatch in reviewed labels,
 * committed findings or scores. This consistency check cannot authenticate a run.
 */
export function score(report) {
  const source = indexSource(Buffer.from(report.source));
  assert.equal(report.revision, revision);
  assert.equal(source.sha256, specDigest);
  assert.equal(report.sourceSha256, specDigest);
  assert.equal(report.provider, "offline-stubs");
  checkMatrix(report.records);
  for (const record of report.records) {
    const { journey, committed, buildSha256, variant, trace } = record;
    assert.deepEqual(record.expected, labels(variant, journey, trace));
    assert.deepEqual(record.predictions, prediction(source, record));
    const derived = replay(source, journey, buildSha256, committed.events);
    assert.deepEqual(record.dispositions, derived.dispositions);
    assert.equal(canonicalJson(committed.commitment), canonicalJson(derived.commitment));
    assert.equal(canonicalJson(committed.report), canonicalJson(derived.report));
  }
  return { statusOnly: metrics(report.records, "predictions"), committed: metrics(report.records, "dispositions") };
}
