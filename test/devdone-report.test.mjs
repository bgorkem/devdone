import { test } from "node:test";
import { hasRule } from "../dist/mapper.js";
import assert from "node:assert/strict";
import { artifactMarkdown, artifactName, commentBody, criteriaMode, priorVersions } from "../.github/scripts/devdone-report.mjs";

const doc = {
  verdict: "pass",
  url: "http://127.0.0.1:4173",
  results: [
    {
      criterion: { index: 1, raw: 'Given the page loads, then the heading "Finance Tracker" is visible.' },
      verdict: "pass",
      screenshot: ".devdone/proof/01-criterion-1-pass.png",
    },
    {
      criterion: { index: 2, raw: "Given a note | with a pipe" },
      verdict: "fail",
      detail: "heading is not visible",
      screenshot: ".devdone/proof/02-criterion-2-fail.png",
    },
  ],
};

test("criteria come from the pull request only when it closes an issue", () => {
  assert.equal(criteriaMode({ body: "Add the workflow.", closingIssuesReferences: [] }), "file");
  assert.equal(criteriaMode({ body: "Closes #4", closingIssuesReferences: [] }), "pr");
  assert.equal(criteriaMode({ body: "", closingIssuesReferences: [{ number: 2 }] }), "pr");
  assert.equal(criteriaMode({ body: "We closed the gap in the docs." }), "file");
});

test("artifact table puts the screenshot before the verdict", () => {
  const { markdown, attachments } = artifactMarkdown(doc);
  assert.match(markdown, /^## DevDone proven/m);
  assert.match(markdown, /\| # \| Criterion \| Evidence \| Verdict \|/);
  assert.match(markdown, /\| 1 \| Given the page loads, then the heading "Finance Tracker" is visible\. \| !\[Criterion 1 pass\]\(\.devdone\/proof\/01-criterion-1-pass\.png\) \| ✅ pass \|/);
  assert.match(markdown, /\| 2 \| Given a note \\| with a pipe \| !\[Criterion 2 fail\]\(\.devdone\/proof\/02-criterion-2-fail\.png\) \| ❌ fail — heading is not visible \|/);
  assert.deepEqual(attachments, [
    ".devdone/proof/01-criterion-1-pass.png",
    ".devdone/proof/02-criterion-2-fail.png",
  ]);
});

test("runs share one artifact name and replay older reports only once", () => {
  assert.equal(artifactName(), "DevDone");
  const older = [
    { name: "DevDone pass 41669a0", commit_oid: "41669a0", created_at: "2026-12-18T10:26:00Z", body: "## DevDone proven" },
    { name: "DevDone fail 71b8969", commit_oid: "71b8969", created_at: "2026-12-18T10:24:00Z", body: "## DevDone not proven" },
    { name: "DevDone not proven", commit_oid: null, created_at: "2026-12-18T10:30:00Z", body: "## DevDone not proven" },
  ];
  assert.deepEqual(
    priorVersions(older).map((art) => art.name),
    ["DevDone fail 71b8969", "DevDone pass 41669a0"],
  );
  assert.deepEqual(priorVersions([...older, { name: "DevDone", commit_oid: "d8c2b47", body: "## DevDone proven" }]), []);
});

test("domain phrases are not rules, and a Then click is not an action", () => {
  assert.equal(hasRule("given", "£20 Food was added"), false);
  assert.equal(hasRule("when", "£20 Food is added"), false);
  assert.equal(hasRule("then", "£20 Food is added"), false);
  assert.equal(hasRule("given", "the list is empty"), false);
  assert.equal(hasRule("then", "the list shows 0 rows"), false);
  assert.equal(hasRule("when", "the page is reloaded"), true);
  assert.equal(hasRule("when", '"Clear all" is clicked'), true);
  assert.equal(hasRule("then", '"Clear all" is clicked'), false);
});

test("comment keeps the verdict and a stable marker", () => {
  const body = commentBody("## DevDone proven\n\n2/2\n");
  assert.match(body, /<!-- devdone-result -->/);
  assert.match(body, /Artifacts tab/);
  assert.match(body, /## DevDone proven/);
});
