import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import {
  mkdtemp,
  mkdir,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import {
  areModelsIndependent,
  buildEvidenceManifest,
  canonicalJson,
  computeManifestDigest,
  readGitProvenance,
  sha256Bytes,
  verifyEvidenceBundle,
  writeEvidenceManifest,
} from "../dist/provenance/index.js";
import { overallVerdict } from "../dist/types.js";

const run = promisify(execFile);
const repoRoot = path.resolve(".");
const cliPath = path.join(repoRoot, "dist/cli.js");

test("overallVerdict stays unchanged when provenance types are present", () => {
  assert.equal(overallVerdict([]), "error");
});

test("canonicalJson sorts keys recursively and computeManifestDigest is stable", () => {
  const left = { b: 1, a: { d: 2, c: [3, { z: 1, y: 2 }] } };
  const right = { a: { c: [3, { y: 2, z: 1 }], d: 2 }, b: 1 };
  assert.equal(canonicalJson(left), canonicalJson(right));
  assert.equal(canonicalJson(left), '{"a":{"c":[3,{"y":2,"z":1}],"d":2},"b":1}');

  const manifest = sampleManifestWithoutDigest();
  const shuffled = {
    verdict: manifest.verdict,
    spec: manifest.spec,
    artifacts: manifest.artifacts,
    contextIsolation: manifest.contextIsolation,
    generatedAt: manifest.generatedAt,
    schemaVersion: manifest.schemaVersion,
    tool: manifest.tool,
    git: manifest.git,
  };
  assert.equal(computeManifestDigest(manifest), computeManifestDigest(shuffled));
  assert.equal(computeManifestDigest(manifest), sha256Bytes(canonicalJson(manifest)));
});

test("areModelsIndependent normalizes case, whitespace, and provider prefixes", () => {
  assert.equal(areModelsIndependent("gpt-4o", "gpt-4o"), false);
  assert.equal(areModelsIndependent("GPT-4o", "  gpt-4o  "), false);
  assert.equal(areModelsIndependent("openai/gpt-4o", "gpt-4o"), false);
  assert.equal(areModelsIndependent("openai/gpt-4o", "OpenAI/GPT-4o"), false);
  assert.equal(areModelsIndependent("gpt-4o", "gpt-4o-mini"), true);
  assert.equal(areModelsIndependent("gpt-4o", undefined), true);
  assert.equal(areModelsIndependent("gpt-4o", "   "), true);
  assert.equal(areModelsIndependent(undefined, undefined), true);
});

test("readGitProvenance reports clean, dirty, and detached HEAD, and undefined outside a repo", async () => {
  const outside = await mkdtemp(path.join(tmpdir(), "devdone-nongit-"));
  try {
    assert.equal(readGitProvenance(outside), undefined);
  } finally {
    await rm(outside, { recursive: true, force: true });
  }

  const dir = await mkdtemp(path.join(tmpdir(), "devdone-git-"));
  try {
    await git(dir, ["init", "-b", "main"]);
    await git(dir, ["config", "user.email", "devdone@example.com"]);
    await git(dir, ["config", "user.name", "DevDone Test"]);
    await writeFile(path.join(dir, "README.md"), "init\n");
    await git(dir, ["add", "."]);
    await git(dir, ["commit", "-m", "init"]);

    const clean = readGitProvenance(dir);
    assert.ok(clean);
    assert.match(clean.commitSha, /^[0-9a-f]{40}$/);
    assert.equal(clean.branch, "main");
    assert.equal(clean.dirty, false);

    await writeFile(path.join(dir, "dirty.txt"), "changed\n");
    const dirty = readGitProvenance(dir);
    assert.ok(dirty);
    assert.equal(dirty.dirty, true);
    assert.equal(dirty.commitSha, clean.commitSha);

    await git(dir, ["checkout", "--detach", "HEAD"]);
    const detached = readGitProvenance(dir);
    assert.ok(detached);
    assert.equal(detached.branch, undefined);
    assert.equal(detached.commitSha, clean.commitSha);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("build, write, and verify a bundle on the happy path", async () => {
  const fixture = await makeBundle();
  try {
    const verified = await verifyEvidenceBundle(fixture.outDir);
    assert.equal(verified.ok, true, verified.errors.join("\n"));
    assert.equal(verified.checkedArtifacts, 2);
    assert.equal(verified.manifest?.schemaVersion, "1");
    assert.equal(verified.manifest?.tool.name, "devdone");
    assert.equal(verified.manifest?.spec.sha256, sha256Bytes(fixture.specText));
    assert.equal(verified.manifest?.contextIsolation.independentModel, true);
    assert.equal(fixture.summary.artifactCount, 2);
    assert.equal(fixture.summary.manifestSha256, verified.manifest?.manifestSha256);
    const written = JSON.parse(await readFile(path.join(fixture.outDir, "evidence.json"), "utf8"));
    assert.equal(written.manifestSha256, fixture.manifest.manifestSha256);
  } finally {
    await rm(fixture.dir, { recursive: true, force: true });
  }
});

test("verifyEvidenceBundle detects modified artifact bytes", async () => {
  const fixture = await makeBundle();
  try {
    await writeFile(path.join(fixture.outDir, "shot.png"), "tampered-bytes");
    const verified = await verifyEvidenceBundle(fixture.outDir);
    assert.equal(verified.ok, false);
    assert.ok(verified.errors.some((error) => /shot\.png/.test(error) && /mismatch|byte length/.test(error)));
  } finally {
    await rm(fixture.dir, { recursive: true, force: true });
  }
});

test("verifyEvidenceBundle detects a missing artifact", async () => {
  const fixture = await makeBundle();
  try {
    await rm(path.join(fixture.outDir, "shot.png"));
    const verified = await verifyEvidenceBundle(fixture.outDir);
    assert.equal(verified.ok, false);
    assert.ok(verified.errors.some((error) => /Missing artifact "shot.png"/.test(error)));
  } finally {
    await rm(fixture.dir, { recursive: true, force: true });
  }
});

test("verifyEvidenceBundle detects an edited manifest field via digest mismatch", async () => {
  const fixture = await makeBundle();
  try {
    const manifestPath = path.join(fixture.outDir, "evidence.json");
    const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
    manifest.generatedAt = "1999-01-01T00:00:00.000Z";
    await writeFile(manifestPath, JSON.stringify(manifest, null, 2) + "\n");
    const verified = await verifyEvidenceBundle(fixture.outDir);
    assert.equal(verified.ok, false);
    assert.ok(verified.errors.some((error) => /manifestSha256 mismatch/.test(error)));
  } finally {
    await rm(fixture.dir, { recursive: true, force: true });
  }
});

test("verifyEvidenceBundle rejects a path-traversal artifact path", async () => {
  const fixture = await makeBundle();
  try {
    await writeFile(path.join(fixture.dir, "secret.txt"), "nope\n");
    const manifestPath = path.join(fixture.outDir, "evidence.json");
    const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
    manifest.artifacts[0].path = "../secret.txt";
    const { manifestSha256: _, ...withoutDigest } = manifest;
    manifest.manifestSha256 = computeManifestDigest(withoutDigest);
    await writeFile(manifestPath, JSON.stringify(manifest, null, 2) + "\n");
    const verified = await verifyEvidenceBundle(fixture.outDir);
    assert.equal(verified.ok, false);
    assert.ok(verified.errors.some((error) => /escape|relative|traversal|\.\./.test(error)));
  } finally {
    await rm(fixture.dir, { recursive: true, force: true });
  }
});

test("verifyEvidenceBundle rejects a symlink that escapes the bundle", async () => {
  const fixture = await makeBundle();
  try {
    const outside = path.join(fixture.dir, "outside.png");
    await writeFile(outside, "outside-bytes");
    await rm(path.join(fixture.outDir, "shot.png"));
    await symlink(outside, path.join(fixture.outDir, "shot.png"));
    const verified = await verifyEvidenceBundle(fixture.outDir);
    assert.equal(verified.ok, false);
    assert.ok(verified.errors.some((error) => /symlink|escape/.test(error)));
  } finally {
    await rm(fixture.dir, { recursive: true, force: true });
  }
});

test("verifyEvidenceBundle matches and mismatches --commit and --spec", async () => {
  const fixture = await makeBundle({ git: true });
  try {
    const commit = fixture.manifest.git.commitSha;
    const match = await verifyEvidenceBundle(fixture.outDir, {
      expectedCommit: commit,
      expectedSpecPath: fixture.specPath,
    });
    assert.equal(match.ok, true, match.errors.join("\n"));

    const prefix = await verifyEvidenceBundle(fixture.outDir, {
      expectedCommit: commit.slice(0, 7).toUpperCase(),
    });
    assert.equal(prefix.ok, true, prefix.errors.join("\n"));

    const badCommit = await verifyEvidenceBundle(fixture.outDir, {
      expectedCommit: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    });
    assert.equal(badCommit.ok, false);
    assert.ok(badCommit.errors.some((error) => /Commit mismatch/.test(error)));

    await writeFile(fixture.specPath, fixture.specText + "\nchanged\n");
    const badSpec = await verifyEvidenceBundle(fixture.outDir, {
      expectedSpecPath: fixture.specPath,
    });
    assert.equal(badSpec.ok, false);
    assert.ok(badSpec.errors.some((error) => /Spec sha256 mismatch/.test(error)));
  } finally {
    await rm(fixture.dir, { recursive: true, force: true });
  }
});

test("devdone verify-bundle prints a human summary and JSON, with exit codes 0, 3, and 1", async () => {
  const help = await runCli(["--help"]);
  assert.equal(help.code, 0);
  assert.match(help.stdout, /verify-bundle <dir>/);
  assert.match(help.stdout, /--commit <sha>/);
  assert.match(help.stdout, /--digest <sha>/);

  const fixture = await makeBundle({ git: true });
  try {
    const ok = await runCli(["verify-bundle", fixture.outDir]);
    assert.equal(ok.code, 0, ok.stderr + ok.stdout);
    assert.match(ok.stdout, /Evidence bundle: intact/);
    assert.match(ok.stdout, /Artifacts checked: 2/);

    const jsonOk = await runCli(["verify-bundle", fixture.outDir, "--json"]);
    assert.equal(jsonOk.code, 0, jsonOk.stderr + jsonOk.stdout);
    const parsed = JSON.parse(jsonOk.stdout);
    assert.equal(parsed.ok, true);
    assert.equal(parsed.checkedArtifacts, 2);
    assert.equal(parsed.manifest.schemaVersion, "1");

    const commitOk = await runCli([
      "verify-bundle",
      fixture.outDir,
      "--commit",
      fixture.manifest.git.commitSha.slice(0, 8),
      "--spec",
      fixture.specPath,
    ]);
    assert.equal(commitOk.code, 0, commitOk.stderr + commitOk.stdout);

    const commitMismatch = await runCli([
      "verify-bundle",
      fixture.outDir,
      "--commit",
      "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
    ]);
    assert.equal(commitMismatch.code, 3, commitMismatch.stderr + commitMismatch.stdout);
    assert.match(commitMismatch.stdout, /Commit mismatch/);

    const specMismatchPath = path.join(fixture.dir, "other-spec.md");
    await writeFile(specMismatchPath, "different spec\n");
    const specMismatch = await runCli(["verify-bundle", fixture.outDir, "--spec", specMismatchPath]);
    assert.equal(specMismatch.code, 3, specMismatch.stderr + specMismatch.stdout);
    assert.match(specMismatch.stdout, /Spec sha256 mismatch/);

    await writeFile(path.join(fixture.outDir, "shot.png"), "tampered");
    const tampered = await runCli(["verify-bundle", fixture.outDir]);
    assert.equal(tampered.code, 3, tampered.stderr + tampered.stdout);
    assert.match(tampered.stdout, /Evidence bundle: FAILED/);

    const tamperedJson = await runCli(["verify-bundle", fixture.outDir, "--json"]);
    assert.equal(tamperedJson.code, 3, tamperedJson.stderr + tamperedJson.stdout);
    const failed = JSON.parse(tamperedJson.stdout);
    assert.equal(failed.ok, false);
    assert.ok(failed.errors.length > 0);

    const missingDir = await runCli(["verify-bundle", path.join(fixture.dir, "no-such-bundle")]);
    assert.equal(missingDir.code, 1, missingDir.stderr + missingDir.stdout);
    assert.match(missingDir.stderr, /not found|directory/i);

    const missingManifestDir = path.join(fixture.dir, "empty-bundle");
    await mkdir(missingManifestDir);
    const missingManifest = await runCli(["verify-bundle", missingManifestDir]);
    assert.equal(missingManifest.code, 1, missingManifest.stderr + missingManifest.stdout);
    assert.match(missingManifest.stderr, /manifest not found/i);

    const noDirArg = await runCli(["verify-bundle"]);
    assert.equal(noDirArg.code, 1, noDirArg.stderr + noDirArg.stdout);
    assert.match(noDirArg.stderr, /verify-bundle needs a directory/);
  } finally {
    await rm(fixture.dir, { recursive: true, force: true });
  }
});

test("buildEvidenceManifest rejects a symlinked artifact and a symlinked parent directory", async () => {
  const fixture = await makeBundle();
  try {
    const outside = path.join(fixture.dir, "outside.png");
    await writeFile(outside, "outside-bytes");
    await rm(path.join(fixture.outDir, "shot.png"));
    await symlink(outside, path.join(fixture.outDir, "shot.png"));
    await assert.rejects(
      () =>
        buildEvidenceManifest({
          outDir: fixture.outDir,
          specText: fixture.specText,
          spec: { source: "file", specIds: [] },
          artifacts: [{ kind: "screenshot", path: "shot.png" }],
          contextIsolation: { inputsExposed: [], excluded: [] },
          verdict: { overall: "pass", criteriaCount: 1, passedCount: 1 },
        }),
      /symlink|escape/,
    );

    await rm(path.join(fixture.outDir, "shot.png"));
    const outsideDir = path.join(fixture.dir, "outside-shots");
    await mkdir(outsideDir);
    await writeFile(path.join(outsideDir, "shot.png"), "outside-bytes");
    await symlink(outsideDir, path.join(fixture.outDir, "shots"));
    await assert.rejects(
      () =>
        buildEvidenceManifest({
          outDir: fixture.outDir,
          specText: fixture.specText,
          spec: { source: "file", specIds: [] },
          artifacts: [{ kind: "screenshot", path: "shots/shot.png" }],
          contextIsolation: { inputsExposed: [], excluded: [] },
          verdict: { overall: "pass", criteriaCount: 1, passedCount: 1 },
        }),
      /symlink|escape/,
    );
  } finally {
    await rm(fixture.dir, { recursive: true, force: true });
  }
});

test("verifyEvidenceBundle rejects a symlinked parent directory", async () => {
  const fixture = await makeBundle();
  try {
    const outsideDir = path.join(fixture.dir, "outside-shots");
    await mkdir(outsideDir);
    await writeFile(path.join(outsideDir, "shot.png"), "png-bytes");
    await symlink(outsideDir, path.join(fixture.outDir, "shots"));
    const manifestPath = path.join(fixture.outDir, "evidence.json");
    const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
    manifest.artifacts[0].path = "shots/shot.png";
    const { manifestSha256: _, ...withoutDigest } = manifest;
    manifest.manifestSha256 = computeManifestDigest(withoutDigest);
    await writeFile(manifestPath, JSON.stringify(manifest, null, 2) + "\n");
    const verified = await verifyEvidenceBundle(fixture.outDir);
    assert.equal(verified.ok, false);
    assert.ok(verified.errors.some((error) => /symlink|escape/.test(error)));
  } finally {
    await rm(fixture.dir, { recursive: true, force: true });
  }
});

test("buildEvidenceManifest rejects path traversal outside outDir", async () => {
  const fixture = await makeBundle();
  try {
    await assert.rejects(
      () =>
        buildEvidenceManifest({
          outDir: fixture.outDir,
          specText: fixture.specText,
          spec: { source: "file", specIds: [] },
          artifacts: [{ kind: "screenshot", path: "../secret.txt" }],
          contextIsolation: { inputsExposed: [], excluded: [] },
          verdict: { overall: "pass", criteriaCount: 1, passedCount: 1 },
        }),
      /escape|relative/,
    );
  } finally {
    await rm(fixture.dir, { recursive: true, force: true });
  }
});

function sampleManifestWithoutDigest() {
  return {
    schemaVersion: "1",
    generatedAt: "2026-12-23T00:00:00.000Z",
    tool: { name: "devdone", version: "0.1.0" },
    git: { commitSha: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", branch: "main", dirty: false },
    spec: { source: "file", sha256: "b".repeat(64), specIds: ["US1.S1"] },
    artifacts: [
      {
        kind: "screenshot",
        path: "shot.png",
        sha256: "c".repeat(64),
        bytes: 4,
      },
    ],
    contextIsolation: {
      mode: "isolated-verifier",
      independentModel: true,
      inputsExposed: ["url"],
      excluded: ["builder-notes"],
    },
    verdict: { overall: "pass", criteriaCount: 1, passedCount: 1 },
  };
}

async function makeBundle({ git: withGit = false } = {}) {
  const dir = await mkdtemp(path.join(tmpdir(), "devdone-bundle-"));
  const outDir = path.join(dir, "proof");
  await mkdir(outDir);
  const specText = '- Given the page loads, then the heading "Hello" is visible.\n';
  const specPath = path.join(dir, "criteria.md");
  await writeFile(specPath, specText);
  await writeFile(path.join(outDir, "shot.png"), "png-bytes");
  await writeFile(path.join(outDir, "verdict.json"), '{"verdict":"pass"}\n');

  let gitInfo;
  if (withGit) {
    await git(dir, ["init", "-b", "main"]);
    await git(dir, ["config", "user.email", "devdone@example.com"]);
    await git(dir, ["config", "user.name", "DevDone Test"]);
    await git(dir, ["add", "criteria.md"]);
    await git(dir, ["commit", "-m", "spec"]);
    gitInfo = readGitProvenance(dir);
  }

  const { manifest, summary } = await buildEvidenceManifest({
    outDir,
    specText,
    spec: { source: "file", file: "criteria.md", format: "gwt", specIds: ["hello"] },
    artifacts: [
      { kind: "screenshot", path: "shot.png", criterionIndex: 1 },
      { kind: "verdict-json", path: "verdict.json" },
    ],
    contextIsolation: {
      verifierModel: "openai/gpt-4o",
      builderModel: "gpt-4o-mini",
      inputsExposed: ["url", "criteria"],
      excluded: ["builder-transcript"],
    },
    verdict: { overall: "pass", criteriaCount: 1, passedCount: 1 },
    git: gitInfo,
    cwd: dir,
    generatedAt: "2026-12-23T12:00:00.000Z",
  });
  await writeEvidenceManifest(outDir, manifest);
  return { dir, outDir, specPath, specText, manifest, summary };
}

async function git(cwd, args) {
  await run("git", args, { cwd });
}

function runCli(args, cwd = repoRoot) {
  const env = { ...process.env, DEVDONE_MODEL_API_KEY: "" };
  return new Promise((resolve) => {
    execFile("node", [cliPath, ...args], { cwd, env }, (err, stdout, stderr) => {
      resolve({ code: err && typeof err.code === "number" ? err.code : err ? 1 : 0, stdout, stderr });
    });
  });
}