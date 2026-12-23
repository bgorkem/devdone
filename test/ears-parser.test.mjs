import { test } from "node:test";
import assert from "node:assert/strict";
import { parseCriteria } from "../dist/parse-criteria.js";
import { earsParser, gwtParser, createDefaultRegistry, parseEars } from "../dist/parsers/index.js";
import { overallVerdict } from "../dist/types.js";

const gwtText = 'Given the page loads, then the text "Hello" is visible.';

function clauses(criterion) {
  return criterion.steps.map((step) => step.clause);
}

test("parses the five canonical EARS patterns into given/when/then", () => {
  const ubiquitous = parseEars({ text: "The payment service shall store receipts." });
  assert.equal(ubiquitous.length, 1);
  assert.deepEqual(ubiquitous[0].given, []);
  assert.deepEqual(ubiquitous[0].when, []);
  assert.deepEqual(ubiquitous[0].then, ["store receipts"]);
  assert.deepEqual(clauses(ubiquitous[0]), ["then"]);

  const event = parseEars({ text: "WHEN the user submits the form, the system shall save the record." });
  assert.deepEqual(event[0].when, ["the user submits the form"]);
  assert.deepEqual(event[0].then, ["save the record"]);
  assert.deepEqual(clauses(event[0]), ["when", "then"]);

  const state = parseEars({ text: "WHILE the user is authenticated, the system shall show the dashboard." });
  assert.deepEqual(state[0].given, ["the user is authenticated"]);
  assert.deepEqual(state[0].then, ["show the dashboard"]);
  assert.deepEqual(clauses(state[0]), ["given", "then"]);

  const unwanted = parseEars({ text: "IF the password is invalid, THEN the system shall display an error." });
  assert.deepEqual(unwanted[0].when, ["the password is invalid"]);
  assert.deepEqual(unwanted[0].then, ["display an error"]);
  assert.deepEqual(clauses(unwanted[0]), ["when", "then"]);

  const optional = parseEars({ text: "WHERE premium billing is enabled, the system shall show invoices." });
  assert.deepEqual(optional[0].given, ["premium billing is enabled"]);
  assert.deepEqual(optional[0].then, ["show invoices"]);
  assert.deepEqual(clauses(optional[0]), ["given", "then"]);
});

test("parses complex EARS combinations and Kiro lines without a comma", () => {
  const [complex] = parseEars({
    text: "WHERE the export feature is included, WHILE a report is open, WHEN the user clicks Export, the system shall download a CSV.",
  });
  assert.deepEqual(complex.given, ["the export feature is included", "a report is open"]);
  assert.deepEqual(complex.when, ["the user clicks Export"]);
  assert.deepEqual(complex.then, ["download a CSV"]);
  assert.deepEqual(clauses(complex), ["given", "given", "when", "then"]);

  const [kiro] = parseEars({
    text: "WHEN a user submits valid registration data THE SYSTEM SHALL create a new user account",
  });
  assert.deepEqual(kiro.when, ["a user submits valid registration data"]);
  assert.deepEqual(kiro.then, ["create a new user account"]);
});

test("accepts case-insensitive keywords and optional list, checkbox, numbering, bold, and backtick formatting", () => {
  const criteria = parseEars({
    text: [
      "- [ ] **when** the page loads, `the` app **shall** show the title",
      "2. While the cart is empty, the shop shall hide checkout",
      "* IF the token expires, THEN the API shall reject the request",
    ].join("\n"),
  });
  assert.equal(criteria.length, 3);
  assert.deepEqual(criteria[0].when, ["the page loads"]);
  assert.deepEqual(criteria[0].then, ["show the title"]);
  assert.deepEqual(criteria[1].given, ["the cart is empty"]);
  assert.deepEqual(criteria[2].when, ["the token expires"]);
});

test("parses AWS Kiro requirements.md layout with headings and numbered acceptance criteria", () => {
  const text = `# Feature requirements

## Introduction
This document describes login.

### Requirement 1: User Authentication

**User Story:** As a platform administrator, I want users to authenticate, so that only authorized personnel can view customer data.

#### Acceptance Criteria

1. THE Authentication_Service SHALL authenticate users using email and password credentials
2. WHEN authentication succeeds, THE Authentication_Service SHALL issue a JWT_Token valid for the session
3. WHEN authentication fails, THE Authentication_Service SHALL return an error message indicating invalid credentials
4. IF the password is too short, THEN THE Authentication_Service SHALL reject the registration

### Requirement 2

#### Acceptance Criteria

1. WHILE a session is active, THE Authentication_Service SHALL refresh the token
2. WHERE remember-me is selected, THE Authentication_Service SHALL persist the session
`;
  const criteria = parseEars({ text, filePath: "specs/login/requirements.md" });
  assert.equal(criteria.length, 6);
  assert.deepEqual(criteria.map((c) => c.specId), [
    "REQ-1.1",
    "REQ-1.2",
    "REQ-1.3",
    "REQ-1.4",
    "REQ-2.1",
    "REQ-2.2",
  ]);
  assert.equal(criteria[0].sourceFormat, "ears");
  assert.equal(criteria[0].sourceFile, "specs/login/requirements.md");
  assert.deepEqual(criteria[0].then, ["authenticate users using email and password credentials"]);
  assert.deepEqual(criteria[1].when, ["authentication succeeds"]);
  assert.deepEqual(criteria[3].when, ["the password is too short"]);
  assert.deepEqual(criteria[4].given, ["a session is active"]);
  assert.deepEqual(criteria[5].given, ["remember-me is selected"]);
  assert.equal(criteria[0].steps[0].line, 12);
  assert.equal(criteria[1].steps[0].id, "2.1");
  assert.equal(criteria[1].steps[1].id, "2.2");
});

test("extracts explicit spec IDs and derives EARS-n when unheaded", () => {
  const explicit = parseEars({
    text: [
      "REQ-1.2 WHEN the user logs out, the system shall clear the session",
      "[EARS-3] THE system SHALL keep an audit log",
      "AC-2: IF the file is missing, THEN the system shall show a not-found message",
    ].join("\n"),
  });
  assert.deepEqual(explicit.map((c) => c.specId), ["REQ-1.2", "EARS-3", "AC-2"]);

  const unheaded = parseEars({
    text: "THE system SHALL start\nWHEN the user clicks Help, the system shall open the guide",
  });
  assert.deepEqual(unheaded.map((c) => c.specId), ["EARS-1", "EARS-2"]);
  assert.equal(unheaded[0].sourceFile, undefined);

  const mixed = parseEars({
    text: `### Requirement 1
#### Acceptance Criteria
1. REQ-1.2 WHEN the user logs out, the system shall clear the session
2. THE system SHALL keep an audit log
`,
  });
  assert.deepEqual(mixed.map((c) => c.specId), ["REQ-1.2", "REQ-1.3"]);
});

test("preserves unparsed requirement lines as unsupported so overallVerdict stays unmapped", () => {
  const [criterion] = parseEars({
    text: `### Requirement 1
#### Acceptance Criteria
1. THE system SHALL show the title
2. Make sure the layout looks polished
`,
  }).slice(-1);
  assert.equal(criterion.specId, "REQ-1.2");
  assert.equal(criterion.steps[0].clause, "unsupported");
  assert.equal(criterion.steps[0].line, 4);
  const steps = criterion.steps.map((s) => ({ ...s, status: "pass" }));
  assert.equal(overallVerdict([{ criterion, steps, verdict: "pass" }]), "unmapped");

  const mixed = parseEars({
    text: `1. THE system SHALL show the title
2. Export the report manually
`,
  });
  assert.equal(mixed.length, 2);
  assert.equal(mixed[1].steps[0].clause, "unsupported");
  assert.equal(mixed[0].steps.at(-1).clause, "then");
});

test("ignores EARS statements inside fenced code blocks", () => {
  const text = [
    "Intro paragraph.",
    "```",
    "WHEN the user clicks Save, the system shall persist the draft",
    "THE system SHALL not be parsed from a fence",
    "```",
    "~~~",
    "WHILE debugging, the system shall log everything",
    "~~~",
    "THE system SHALL render the home page",
  ].join("\n");
  const criteria = parseEars({ text });
  assert.equal(criteria.length, 1);
  assert.deepEqual(criteria[0].then, ["render the home page"]);
  assert.equal(earsParser.detect({ text }), 1);
  assert.equal(earsParser.detect({ text: "```\nWHEN x, the system shall y\n```" }), 0);

  const longerClose = [
    "```",
    "WHEN the user clicks Save, the system shall persist the draft",
    "````",
    "THE system SHALL render the home page",
  ].join("\n");
  const afterLongerClose = parseEars({ text: longerClose });
  assert.equal(afterLongerClose.length, 1);
  assert.deepEqual(afterLongerClose[0].then, ["render the home page"]);
});

test("ears detect scores only statements parseEars actually recognizes", () => {
  const fenced = "```\nWHEN the user submits, the system shall save\n```";
  const prose = "The notes mention WHEN and SHALL and THE SYSTEM in passing.";
  const gwtOnly = gwtText;
  assert.equal(parseEars({ text: fenced }).length, 0);
  assert.equal(parseEars({ text: prose }).length, 0);
  assert.equal(earsParser.detect({ text: fenced }), 0);
  assert.equal(earsParser.detect({ text: prose }), 0);
  assert.equal(earsParser.detect({ text: gwtOnly }), 0);
  assert.equal(earsParser.detect({ text: "WHEN the user submits, the system shall save" }), 1);
  assert.equal(gwtParser.detect({ text: "WHEN the user submits, the system shall save" }) < 1, true);
});

test("ParserRegistry auto-detection chooses between gwt and ears without false positives", () => {
  const registry = createDefaultRegistry();
  const earsText = `### Requirement 1
#### Acceptance Criteria
1. WHEN the page loads, THE system SHALL show the heading
2. THE system SHALL show an empty list
`;
  assert.equal(registry.resolve("auto", { text: gwtText }).id, "gwt");
  assert.equal(registry.resolve("auto", { text: earsText }).id, "ears");
  assert.equal(registry.resolve("ears", { text: earsText }).id, "ears");

  const parsed = parseCriteria(earsText);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].sourceFormat, "ears");
  assert.deepEqual(parsed[0].when, ["the page loads"]);
  assert.deepEqual(parsed[1].then, ["show an empty list"]);

  const gwtParsed = parseCriteria(gwtText);
  assert.equal(gwtParsed[0].sourceFormat, "gwt");
});

test("keeps given/when/then arrays consistent with source steps", () => {
  const [criterion] = parseEars({
    text: "WHILE the cart has items, WHEN the user checks out, the system shall create an order and send a receipt",
  });
  assert.deepEqual(criterion.given, ["the cart has items"]);
  assert.deepEqual(criterion.when, ["the user checks out"]);
  assert.deepEqual(criterion.then, ["create an order and send a receipt"]);
  assert.deepEqual(
    criterion.steps.map((s) => [s.id, s.clause, s.text]),
    [
      ["1.1", "given", "the cart has items"],
      ["1.2", "when", "the user checks out"],
      ["1.3", "then", "create an order"],
      ["1.4", "then", "send a receipt"],
    ],
  );
});
