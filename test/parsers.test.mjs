import { test } from "node:test";
import assert from "node:assert/strict";
import { parseCriteria } from "../dist/parse-criteria.js";
import { gwtParser, earsParser, specKitParser, ParserRegistry, createDefaultRegistry } from "../dist/parsers/index.js";
import { overallVerdict } from "../dist/types.js";

const gwtText = 'Given the page loads, then the text "Hello" is visible.';

function stubParser(id, score, criteria = []) {
  return {
    id,
    detect() { return score; },
    parse() { return criteria; },
  };
}

test("ParserRegistry auto-detection picks the highest-scoring parser", () => {
  const registry = new ParserRegistry()
    .register(stubParser("low", 0.2))
    .register(stubParser("high", 0.9))
    .register(stubParser("mid", 0.5));
  assert.equal(registry.resolve("auto", { text: "anything" }).id, "high");
});

test("ParserRegistry auto-detection uses the built-in gwt parser for Given/When/Then text", () => {
  const registry = createDefaultRegistry();
  assert.equal(registry.resolve("auto", { text: gwtText }).id, "gwt");
  assert.ok(gwtParser.detect({ text: gwtText }) > gwtParser.detect({ text: "plain notes" }));
  assert.equal(earsParser.detect({ text: gwtText }), 0);
  assert.equal(specKitParser.detect({ text: gwtText }), 0);
});

test("gwt detect scores only clauses parseGwt actually recognizes", () => {
  const fenced = "```\nGiven the page loads, when the button is clicked, then Hello is visible\n```";
  const prose = "The ticket was given a title. When it shipped, then the notes mentioned Then.";
  assert.equal(parseCriteria(fenced).length, 0);
  assert.equal(parseCriteria(prose).length, 0);
  assert.equal(gwtParser.detect({ text: fenced }), 0);
  assert.equal(gwtParser.detect({ text: prose }), 0);

  const other = {
    id: "other",
    detect() { return 0.5; },
    parse() { return [{ index: 1, raw: "other", steps: [], given: [], when: [], then: [] }]; },
  };
  const registry = new ParserRegistry().register(gwtParser).register(other);
  assert.equal(registry.resolve("auto", { text: fenced }).id, "other");
  assert.equal(registry.resolve("auto", { text: gwtText }).id, "gwt");
});

test("ParserRegistry explicit format selection ignores a higher auto score", () => {
  const chosen = [{ index: 1, raw: "explicit", steps: [], given: [], when: [], then: [] }];
  const registry = new ParserRegistry()
    .register(stubParser("gwt", 1, []))
    .register(stubParser("other", 0.1, chosen));
  assert.equal(registry.resolve("other", { text: gwtText }).id, "other");
  assert.deepEqual(registry.parse({ text: gwtText }, "other"), chosen);
});

test("ParserRegistry throws a clear error for an unknown format", () => {
  const registry = createDefaultRegistry();
  assert.throws(
    () => registry.resolve("markdown", { text: gwtText }),
    /Unknown requirements format "markdown"\. Registered formats: gwt, ears, spec-kit\./,
  );
});

test("gwt adapter tags sourceFormat and sourceFile metadata", () => {
  const withoutFile = gwtParser.parse({ text: gwtText });
  assert.equal(withoutFile.length, 1);
  assert.equal(withoutFile[0].sourceFormat, "gwt");
  assert.equal(withoutFile[0].sourceFile, undefined);

  const withFile = gwtParser.parse({ text: gwtText, filePath: "mock/criteria.md" });
  assert.equal(withFile[0].sourceFormat, "gwt");
  assert.equal(withFile[0].sourceFile, "mock/criteria.md");
});

test("parseCriteria remains the backwards-compatible entrypoint and tags gwt metadata", () => {
  const criteria = parseCriteria(gwtText);
  assert.equal(criteria.length, 1);
  assert.equal(criteria[0].sourceFormat, "gwt");
  assert.deepEqual(criteria[0].given, ["the page loads"]);
  assert.deepEqual(criteria[0].then, ['the text "Hello" is visible']);
});

test("gwt adapter still preserves unsupported steps so overallVerdict stays unmapped", () => {
  const [criterion] = gwtParser.parse({
    text: `Given the page loads
Then the text "Hello" is visible
## Testing steps
1. Export transactions`,
  });
  assert.equal(criterion.steps.at(-1).clause, "unsupported");
  const steps = criterion.steps.map((s) => ({ ...s, status: "pass" }));
  assert.equal(overallVerdict([{ criterion, steps, verdict: "pass" }]), "unmapped");
});
