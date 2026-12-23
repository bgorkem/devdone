import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  appendGitHubStepSummary,
  buildSensorFeedback,
  buildVerifyJsonSummary,
  collectFailures,
  firstFailingStep,
  formatGateSummary,
  isolationStatusLabel,
  parseVerifyMode,
} from "../dist/mode.js";

const failingResult = {
  criterion: {
    index: 2,
    raw: 'Given the page loads, then the heading "Missing" is visible.',
    specId: "US1.S2",
    steps: [
      { id: "2.1", line: 2, clause: "given", text: "the page loads" },
      { id: "2.2", line: 2, clause: "then", text: 'the heading "Missing" is visible.' },
    ],
    given: ["the page loads"],
    when: [],
    then: ['the heading "Missing" is visible.'],
  },
  verdict: "fail",
  detail: 'heading "Missing" is not visible',
  screenshot: "proof/02-criterion-2-fail.png",
  steps: [
    { id: "2.1", line: 2, clause: "given", text: "the page loads", status: "pass" },
    {
      id: "2.2",
      line: 2,
      clause: "then",
      text: 'the heading "Missing" is visible.',
      status: "fail",
      detail: 'heading "Missing" is not visible',
    },
  ],
};

const passingResult = {
  criterion: {
    index: 1,
    raw: 'Given the page loads, then the heading "Hello" is visible.',
    steps: [
      { id: "1.1", line: 1, clause: "given", text: "the page loads" },
      { id: "1.2", line: 1, clause: "then", text: 'the heading "Hello" is visible.' },
    ],
    given: ["the page loads"],
    when: [],
    then: ['the heading "Hello" is visible.'],
  },
  verdict: "pass",
  steps: [
    { id: "1.1", line: 1, clause: "given", text: "the page loads", status: "pass" },
    { id: "1.2", line: 1, clause: "then", text: 'the heading "Hello" is visible.', status: "pass" },
  ],
};

test("parseVerifyMode accepts sensor and gate and rejects unknown values", () => {
  assert.equal(parseVerifyMode(undefined), undefined);
  assert.equal(parseVerifyMode("sensor"), "sensor");
  assert.equal(parseVerifyMode(" gate "), "gate");
  assert.throws(() => parseVerifyMode("repair"), /--mode must be "sensor" or "gate"/);
  assert.throws(() => parseVerifyMode(""), /--mode must be "sensor" or "gate"/);
  assert.throws(() => parseVerifyMode("SENSOR"), /got "SENSOR"/);
});

test("firstFailingStep returns the first fail, unmapped, or error step", () => {
  assert.deepEqual(firstFailingStep(failingResult), {
    id: "2.2",
    clause: "then",
    text: 'the heading "Missing" is visible.',
    status: "fail",
    detail: 'heading "Missing" is not visible',
  });
  assert.equal(firstFailingStep(passingResult), undefined);
  const unmapped = {
    ...failingResult,
    verdict: "unmapped",
    steps: [
      { id: "2.1", line: 2, clause: "given", text: "the page loads", status: "unmapped", detail: "no element" },
      { id: "2.2", line: 2, clause: "then", text: 'the heading "Missing" is visible.', status: "blocked" },
    ],
  };
  assert.equal(firstFailingStep(unmapped)?.id, "2.1");
  assert.equal(firstFailingStep(unmapped)?.status, "unmapped");
});

test("collectFailures skips passing criteria and keeps specId and screenshot", () => {
  const failures = collectFailures([passingResult, failingResult]);
  assert.equal(failures.length, 1);
  assert.equal(failures[0].criterionIndex, 2);
  assert.equal(failures[0].specId, "US1.S2");
  assert.equal(failures[0].verdict, "fail");
  assert.equal(failures[0].raw, failingResult.criterion.raw);
  assert.equal(failures[0].failingStep.id, "2.2");
  assert.equal(failures[0].detail, failingResult.detail);
  assert.equal(failures[0].screenshot, failingResult.screenshot);
});

test("buildSensorFeedback and verify JSON stay aligned in sensor mode", () => {
  const counts = { passedCount: 1, criteriaCount: 3, stoppedEarly: true, skippedCount: 1 };
  const feedback = buildSensorFeedback({
    overall: "fail",
    counts,
    modelCalls: 4,
    durationMs: 1200,
    manifestSha256: "a".repeat(64),
    results: [passingResult, failingResult],
  });
  assert.equal(feedback.schemaVersion, "1");
  assert.equal(feedback.mode, "sensor");
  assert.equal(feedback.overall, "fail");
  assert.equal(feedback.proven, false);
  assert.equal(feedback.stoppedEarly, true);
  assert.equal(feedback.skippedCount, 1);
  assert.equal(feedback.failures.length, 1);

  const summary = buildVerifyJsonSummary({
    mode: "sensor",
    overall: "fail",
    counts,
    modelCalls: 4,
    durationMs: 1200,
    manifestSha256: "a".repeat(64),
    results: [passingResult, failingResult],
  });
  assert.equal(summary.schemaVersion, "1");
  assert.equal(summary.overall, "fail");
  assert.equal(summary.verdict, "fail");
  assert.equal(summary.mode, "sensor");
  assert.deepEqual(summary.failures, feedback.failures);
  assert.equal(summary.manifestSha256, feedback.manifestSha256);
});

test("formatGateSummary includes verdict, counts, triage, digest, and isolation", () => {
  const md = formatGateSummary({
    overall: "pass",
    passedCount: 2,
    criteriaCount: 2,
    triageVerdict: "auto-approvable",
    manifestSha256: "b".repeat(64),
    isolationStatus: "strict isolation passed",
  });
  assert.match(md, /^## DevDone Gate Summary/m);
  assert.match(md, /Overall: pass/);
  assert.match(md, /Criteria: 2\/2 passed/);
  assert.match(md, /Triage: auto-approvable/);
  assert.match(md, new RegExp(`Bundle digest: \`${"b".repeat(64)}\``));
  assert.match(md, /Isolation: strict isolation passed/);
});

test("isolationStatusLabel covers unset, independent, and violation states", () => {
  assert.equal(
    isolationStatusLabel({ independentModel: true, strictIsolation: false, isolationViolation: false }),
    "builder model unset",
  );
  assert.equal(
    isolationStatusLabel({
      builderModel: "gpt-4o",
      independentModel: true,
      strictIsolation: true,
      isolationViolation: false,
    }),
    "strict isolation passed",
  );
  assert.equal(
    isolationStatusLabel({
      builderModel: "mock",
      independentModel: false,
      strictIsolation: true,
      isolationViolation: true,
    }),
    "strict isolation violation",
  );
});

test("appendGitHubStepSummary writes when the path is set and warns when it is not writable", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "devdone-step-summary-"));
  const file = path.join(dir, "summary.md");
  const warnings = [];
  const original = console.error;
  console.error = (message) => warnings.push(String(message));
  try {
    await appendGitHubStepSummary("## DevDone Gate Summary\n", { GITHUB_STEP_SUMMARY: file });
    assert.equal(await readFile(file, "utf8"), "## DevDone Gate Summary\n");
    await appendGitHubStepSummary("second\n", { GITHUB_STEP_SUMMARY: file });
    assert.equal(await readFile(file, "utf8"), "## DevDone Gate Summary\nsecond\n");

    await appendGitHubStepSummary("ignored\n", {});
    await appendGitHubStepSummary("ignored\n", { GITHUB_STEP_SUMMARY: "   " });

    await writeFile(path.join(dir, "blocked"), "not-a-dir\n");
    await appendGitHubStepSummary("nope\n", { GITHUB_STEP_SUMMARY: path.join(dir, "blocked", "summary.md") });
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /could not write GITHUB_STEP_SUMMARY/);
  } finally {
    console.error = original;
    await rm(dir, { recursive: true, force: true });
  }
});
