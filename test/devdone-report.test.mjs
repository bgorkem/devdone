import { test } from "node:test";
import { asStep } from "../dist/model.js";
import assert from "node:assert/strict";
import { artifactMarkdown, artifactName, bundleDigest, commentBody, criteriaMode, priorVersions, triageVerdict } from "../.github/scripts/devdone-report.mjs";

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

test("old phrase intents are not commands, and Then cannot click", () => {
  assert.equal(asStep({ intent: "add-item", item: { value: 20, name: "Food" } }, "given"), null);
  assert.equal(asStep({ intent: "reload" }, "when"), null);
  assert.equal(asStep({ op: "click", target: { role: "button", name: "Clear all" } }, "then"), null);
  assert.equal(asStep({ op: "click", target: { role: "button", name: "Clear all" } }, "when")?.op, "click");
});

test("comment keeps the verdict and a stable marker", () => {
  const body = commentBody("## DevDone proven\n\n2/2\n");
  assert.match(body, /<!-- devdone-result -->/);
  assert.match(body, /Artifacts tab/);
  assert.match(body, /## DevDone proven/);
});

test("artifact and comment surface the compact triage verdict and bundle digest", () => {
  const digest = "a".repeat(64);
  const gated = {
    ...doc,
    triage: { verdict: "human-review-required" },
    provenance: { artifactCount: 3 },
  };
  assert.equal(triageVerdict(gated), "human-review-required");
  assert.equal(bundleDigest(gated, { manifestSha256: digest }), digest);
  assert.equal(bundleDigest({ provenance: { manifestSha256: digest } }, null), digest);
  assert.equal(bundleDigest(doc, null), "");

  const { markdown } = artifactMarkdown(gated, { manifestSha256: digest });
  assert.match(markdown, /^## DevDone proven/m);
  assert.match(markdown, /Triage: human-review-required\./);
  assert.match(markdown, new RegExp(`Bundle digest: \`${digest}\`\\.`));
  assert.match(markdown, /\| # \| Criterion \| Evidence \| Verdict \|/);

  const comment = commentBody("## DevDone proven\n\n2/2\n", {
    triageVerdict: "human-review-required",
    manifestSha256: digest,
  });
  assert.match(comment, /<!-- devdone-result -->/);
  assert.match(comment, /Triage: human-review-required\./);
  assert.match(comment, new RegExp(`Bundle digest: \`${digest}\`\\.`));

  const already = commentBody(
    `## DevDone proven\n\n**Verdict:** human-review-required\n\nBundle digest: \`${digest}\`\n`,
    { triageVerdict: "human-review-required", manifestSha256: digest },
  );
  assert.equal((already.match(/human-review-required/g) ?? []).length, 1);
  assert.equal((already.match(new RegExp(digest, "g")) ?? []).length, 1);
});

test("artifact omits triage and digest lines when those fields are absent", () => {
  const { markdown } = artifactMarkdown(doc);
  assert.doesNotMatch(markdown, /^Triage:/m);
  assert.doesNotMatch(markdown, /^Bundle digest:/m);
});
