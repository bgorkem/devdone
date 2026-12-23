import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { parseCriteria } from "../dist/parse-criteria.js";
import {
  specKitParser,
  parseSpecKit,
  gwtParser,
  earsParser,
  createDefaultRegistry,
} from "../dist/parsers/index.js";
import { overallVerdict } from "../dist/types.js";

const fixturePath = "test/fixtures/spec-kit/001-expenses/spec.md";
const gwtText = 'Given the page loads, then the text "Hello" is visible.';
const earsText = `### Requirement 1
#### Acceptance Criteria
1. WHEN the page loads, THE system SHALL show the heading
2. THE system SHALL show an empty list
`;

test("parses Spec Kit user stories, functional requirements, and edge cases from a realistic spec.md", async () => {
  const text = await readFile(fixturePath, "utf8");
  const criteria = parseSpecKit({ text, filePath: fixturePath });

  assert.deepEqual(
    criteria.map((criterion) => criterion.specId),
    [
      "US1.S1",
      "US1.S2",
      "US2.S1",
      "US3.S1",
      "EC-1",
      "EC-2",
      "EC-3",
      "EC-4",
      "EC-5",
      "FR-001",
      "FR-002",
      "FR-003",
      "FR-004",
      "FR-005",
      "FR-006",
      "FR-007",
      "FR-008",
    ],
  );

  for (const criterion of criteria) {
    assert.equal(criterion.sourceFormat, "spec-kit");
    assert.equal(criterion.sourceFile, fixturePath);
  }

  assert.deepEqual(criteria[0].given, ["the form is shown"]);
  assert.deepEqual(criteria[0].when, [
    'amount 20, category Food and a date are entered and "Add expense" is clicked',
  ]);
  assert.deepEqual(criteria[0].then, ["a confirmation appears and the form clears"]);
  assert.equal(criteria[0].steps[0].clause, "given");
  assert.equal(criteria[0].steps.at(-1).clause, "then");
  assert.ok(criteria[0].steps.some((step) => step.clause === "when"));

  assert.deepEqual(criteria[3].then, ["the list is empty and the total reads £0.00"]);

  assert.equal(criteria[4].specId, "EC-1");
  assert.equal(criteria[4].steps[0].clause, "unsupported");
  assert.equal(criteria[5].steps[0].clause, "unsupported");
  assert.deepEqual(criteria[6].given, ["the list is empty"]);
  assert.deepEqual(criteria[6].when, ['"Clear all" is clicked']);
  assert.deepEqual(criteria[6].then, ["the confirm dialog stays hidden"]);
  assert.deepEqual(criteria[7].when, ["the stored data is corrupt"]);
  assert.deepEqual(criteria[7].then, ["start with an empty list"]);
  assert.deepEqual(criteria[8].then, ["keep the previous total if a save fails"]);

  assert.deepEqual(criteria[9].then, ["persist expenses in the browser"]);
  assert.deepEqual(criteria[11].then, ["be able to clear every saved expense"]);
  assert.deepEqual(criteria[12].when, ["the amount is empty or zero"]);
  assert.deepEqual(criteria[12].then, ["reject the expense"]);
  assert.deepEqual(criteria[13].when, ["the date is missing"]);
  assert.deepEqual(criteria[13].then, ["keep the form open"]);
  assert.deepEqual(criteria[14].given, ["the confirm dialog is open"]);
  assert.deepEqual(criteria[15].given, ["monthly totals are shown"]);
  assert.equal(criteria[16].specId, "FR-008");
  assert.equal(criteria[16].steps[0].clause, "unsupported");

  const steps = criteria[4].steps.map((step) => ({ ...step, status: "pass" }));
  assert.equal(overallVerdict([{ criterion: criteria[4], steps, verdict: "pass" }]), "unmapped");
});

test("reuses GWT clause splitting for acceptance scenarios and tags US story/scenario ids", () => {
  const criteria = parseSpecKit({
    text: `### User Story 1 - Sign in
**Acceptance Scenarios**:
1. **Given** the login form is shown, **When** valid credentials are submitted, **Then** the dashboard is visible
2. **Given** the password is wrong, **Then** an error is shown

## User Story 2 - Sign out
### Acceptance Scenarios
1. Given the user is signed in, When Sign out is clicked, Then the login form is shown
`,
  });
  assert.deepEqual(criteria.map((criterion) => criterion.specId), ["US1.S1", "US1.S2", "US2.S1"]);
  assert.deepEqual(criteria[0].given, ["the login form is shown"]);
  assert.deepEqual(criteria[0].when, ["valid credentials are submitted"]);
  assert.deepEqual(criteria[0].then, ["the dashboard is visible"]);
  assert.deepEqual(criteria[1].when, []);
  assert.deepEqual(criteria[2].then, ["the login form is shown"]);
});

test("parses Functional Requirements with and without a leading MUST subject", () => {
  const criteria = parseSpecKit({
    text: `### Functional Requirements
- **FR-001**: System MUST persist expenses
FR-002: When the user submits the form, the system MUST save the record
- FR-003: The listed requirement is intentionally vague
`,
  });
  assert.deepEqual(criteria.map((criterion) => criterion.specId), ["FR-001", "FR-002", "FR-003"]);
  assert.deepEqual(criteria[0].then, ["persist expenses"]);
  assert.deepEqual(criteria[1].when, ["the user submits the form"]);
  assert.deepEqual(criteria[1].then, ["save the record"]);
  assert.equal(criteria[2].steps[0].clause, "unsupported");

  const structured = parseSpecKit({
    text: `### Functional Requirements
- **FR-010**: WHEN the form is submitted, THE system SHALL save it
- **FR-011**: WHEN saving fails, the system MUST keep the draft
`,
  });
  assert.deepEqual(structured[0].when, ["the form is submitted"]);
  assert.deepEqual(structured[0].then, ["save it"]);
  assert.deepEqual(structured[1].when, ["saving fails"]);
  assert.deepEqual(structured[1].then, ["keep the draft"]);
});

test("preserves every edge-case item and maps structured GWT, EARS, or MUST lines", () => {
  const criteria = parseSpecKit({
    text: `### Edge Cases
- What happens when the file is empty?
- Given the amount is negative, When Add is clicked, Then an error is shown
- WHILE the dialog is open, the system shall ignore extra clicks
- System MUST keep the draft if the upload fails
- WHEN saving fails, the system MUST keep the draft
- WHEN the form is submitted, THE system SHALL save it
`,
  });
  assert.equal(criteria.length, 6);
  assert.deepEqual(criteria.map((criterion) => criterion.specId), ["EC-1", "EC-2", "EC-3", "EC-4", "EC-5", "EC-6"]);
  assert.equal(criteria[0].steps[0].clause, "unsupported");
  assert.deepEqual(criteria[1].then, ["an error is shown"]);
  assert.deepEqual(criteria[2].given, ["the dialog is open"]);
  assert.deepEqual(criteria[3].then, ["keep the draft if the upload fails"]);
  assert.deepEqual(criteria[4].when, ["saving fails"]);
  assert.deepEqual(criteria[4].then, ["keep the draft"]);
  assert.deepEqual(criteria[5].when, ["the form is submitted"]);
  assert.deepEqual(criteria[5].then, ["save it"]);
});

test("ignores Spec Kit criteria inside fenced code blocks, including longer closing fences", () => {
  const text = [
    "### User Story 1 - Save",
    "**Acceptance Scenarios**:",
    "```",
    "1. **Given** fenced, **When** ignored, **Then** skipped",
    "````",
    "1. **Given** the form is shown, **When** Save is clicked, **Then** the item is stored",
    "### Functional Requirements",
    "~~~",
    "- **FR-099**: System MUST ignore this",
    "~~~~",
    "- **FR-001**: System MUST persist the item",
    "### Edge Cases",
    "```",
    "- What happens inside a fence?",
    "```",
    "- What happens when the disk is full?",
  ].join("\n");
  const criteria = parseSpecKit({ text });
  assert.deepEqual(criteria.map((criterion) => criterion.specId), ["US1.S1", "FR-001", "EC-1"]);
  assert.equal(specKitParser.detect({ text }), 1);
  assert.equal(
    specKitParser.detect({
      text: "```\n### User Story 1 - Save\n1. **Given** x, **When** y, **Then** z\n```",
    }),
    0,
  );
});

test("spec-kit detect scores only criteria parseSpecKit actually recognizes", () => {
  const prose = "The notes mention User Story 1, Functional Requirements, FR-001, and Edge Cases in passing.";
  const fenced = "```\n### Functional Requirements\n- **FR-001**: System MUST persist expenses\n```";
  assert.equal(parseSpecKit({ text: prose }).length, 0);
  assert.equal(parseSpecKit({ text: fenced }).length, 0);
  assert.equal(specKitParser.detect({ text: prose }), 0);
  assert.equal(specKitParser.detect({ text: fenced }), 0);
  assert.equal(specKitParser.detect({ text: gwtText }), 0);
  assert.equal(specKitParser.detect({ text: earsText }), 0);
  assert.equal(gwtParser.detect({ text: gwtText }), 1);
  assert.equal(earsParser.detect({ text: earsText }), 1);
});

test("ParserRegistry auto-detection chooses spec-kit, gwt, or ears without stealing", async () => {
  const registry = createDefaultRegistry();
  const specText = await readFile(fixturePath, "utf8");
  assert.equal(registry.resolve("auto", { text: specText }).id, "spec-kit");
  assert.equal(registry.resolve("auto", { text: gwtText }).id, "gwt");
  assert.equal(registry.resolve("auto", { text: earsText }).id, "ears");
  assert.equal(registry.resolve("spec-kit", { text: specText }).id, "spec-kit");

  const parsed = parseCriteria(specText, fixturePath);
  assert.equal(parsed[0].sourceFormat, "spec-kit");
  assert.equal(parsed[0].specId, "US1.S1");
  assert.equal(parsed[0].sourceFile, fixturePath);

  const gwtParsed = parseCriteria(gwtText);
  assert.equal(gwtParsed[0].sourceFormat, "gwt");
  const earsParsed = parseCriteria(earsText);
  assert.equal(earsParsed[0].sourceFormat, "ears");
});

test("explicit spec-kit metadata is omitted when no file path is provided", () => {
  const [criterion] = specKitParser.parse({
    text: `### Functional Requirements
- **FR-001**: System MUST persist expenses
`,
  });
  assert.equal(criterion.sourceFormat, "spec-kit");
  assert.equal(criterion.sourceFile, undefined);
  assert.equal(criterion.specId, "FR-001");
});
