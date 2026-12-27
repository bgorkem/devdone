import assert from "node:assert/strict";
import { test } from "node:test";
import { launchExplorationBrowser, buildDigest } from "../dist/explore/app.js";
import { indexSource } from "../dist/explore/source.js";
import { mutate, variants } from "../benchmark/build.mjs";
import { labels, reference } from "../benchmark/control.mjs";
import { compare, metrics, predict, replay } from "../benchmark/compare.mjs";
import { checkMatrix } from "../benchmark/replay.mjs";
import { fixture } from "./explore/fixture.mjs";

test("mutation sites must be unique and the reference must distinguish every fault", () => {
  const anchor = "return groupOk && queryOk;";
  assert.equal(mutate(anchor, "ignoreQuery"), "return groupOk;");
  for (const input of ["", anchor + anchor]) assert.throws(() => mutate(input, "ignoreQuery"));
  assert.throws(() => mutate(anchor, "unknown"));
  for (const variant of variants.slice(1)) {
    const journey = ["wrongGroup", "ghostCount"].includes(variant) ? "add" : "search";
    assert.throws(() => labels(variant, journey, reference("healthy", journey)));
  }
});

test("missing, duplicate, mismatched or equivalent builds cannot produce a score", () => {
  const records = variants.flatMap((variant, index) => ["search", "add"].map(journey =>
    ({ variant, journey, buildSha256: String(index).repeat(64) })));
  checkMatrix(records);
  assert.throws(() => checkMatrix(records.slice(1)));
  assert.throws(() => checkMatrix([records[0], ...records.slice(0, -1)]));
  records[0].buildSha256 = records[2].buildSha256;
  assert.throws(() => checkMatrix(records));
  records[1].buildSha256 = records[2].buildSha256;
  assert.throws(() => checkMatrix(records));
});

test("healthy, broken and ineligible denominators stay separate", () => {
  const records = variants.flatMap(variant => ["search", "add"].map(journey => {
    const expected = labels(variant, journey, reference(variant, journey));
    return { expected, predictions: Object.fromEntries(Object.keys(expected).map(id => [id, "supported"])) };
  }));
  assert.deepEqual(metrics(records, "predictions"), { healthy: 12, supported: 12, broken: 6,
    detected: 0, falseSupport: 6, ineligible: 3, prematureSupport: 3 });
  delete records[0].predictions.reset;
  assert.throws(() => metrics(records, "predictions"));
});

test("status-only prediction ignores matching text outside the status", () => {
  assert.deepEqual(predict("add", [{}, {}, {}, { snapshot: "- heading Showing 6 of 6 pairs" }]),
    { addition: "contradicted" });
});

test("the paired runner catches a misleading status and rejects foreign or damaged evidence", async t => {
  const browser = await launchExplorationBrowser();
  t.after(() => browser.close());
  const source = indexSource(Buffer.from(Array.from({ length: 99 }, (_, i) => "Requirement " + i).join("\n")));
  const html = fixture("statusOnly");
  const result = await compare(browser, html, source, "search");
  assert.deepEqual(result.predictions, { search: "supported", reset: "supported" });
  assert.deepEqual(result.dispositions, { search: "contradicted", reset: "unverified" });
  const events = JSON.parse(JSON.stringify(result.committed.events));
  const digest = buildDigest(html);
  assert.deepEqual(replay(source, "search", digest, events).dispositions, result.dispositions);
  assert.throws(() => replay(source, "search", "0".repeat(64), events));
  assert.throws(() => replay(source, "search", digest, events.filter(e => e.payload.type !== "receipt")));
});
