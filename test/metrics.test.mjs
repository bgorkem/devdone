import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createServer } from "node:http";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import {
  aggregateMetrics,
  appendMetricsRecord,
  buildMetricsRecord,
  formatMetricsReport,
  loadMetricsRecords,
  parseSince,
  percentile,
} from "../dist/metrics/index.js";

const run = promisify(execFile);
const repoRoot = path.resolve(".");
const cliPath = path.join(repoRoot, "dist/cli.js");
const helloHtml = path.join(repoRoot, "test/fixtures/hello.html");

test("appendMetricsRecord creates parent directories and writes newline-terminated JSONL", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "devdone-metrics-append-"));
  try {
    const file = path.join(dir, "nested", "metrics.jsonl");
    const first = sampleRecord({ timestamp: "2026-12-01T00:00:00.000Z", overall: "pass" });
    const second = sampleRecord({ timestamp: "2026-12-02T00:00:00.000Z", overall: "fail", mode: "sensor" });
    await appendMetricsRecord(file, first);
    await appendMetricsRecord(file, second);
    const text = await readFile(file, "utf8");
    assert.equal(text.endsWith("\n"), true);
    const lines = text.trim().split("\n");
    assert.equal(lines.length, 2);
    assert.deepEqual(JSON.parse(lines[0]), first);
    assert.deepEqual(JSON.parse(lines[1]), second);
    const loaded = await loadMetricsRecords(file);
    assert.equal(loaded.length, 2);
    assert.equal(loaded[0].schemaVersion, "1");
    assert.equal(loaded[1].mode, "sensor");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("loadMetricsRecords ignores blank JSONL lines and fails cleanly on invalid JSON or a missing file", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "devdone-metrics-jsonl-"));
  try {
    const file = path.join(dir, "metrics.jsonl");
    await writeFile(
      file,
      `\n${JSON.stringify(sampleRecord({ timestamp: "2026-12-03T00:00:00.000Z" }))}\n\n`,
    );
    const loaded = await loadMetricsRecords(file);
    assert.equal(loaded.length, 1);

    await writeFile(file, "{not-json\n");
    await assert.rejects(() => loadMetricsRecords(file), /Invalid JSON on line 1/);

    await assert.rejects(
      () => loadMetricsRecords(path.join(dir, "missing.jsonl")),
      /Could not read metrics path/,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("loadMetricsRecords synthesizes records from nested proof directories", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "devdone-metrics-proof-"));
  try {
    await writeProofBundle(path.join(dir, "archive", "run-a"), {
      generatedAt: "2026-12-10T12:00:00.000Z",
      overall: "pass",
      mode: "gate",
      commitSha: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      branch: "main",
      pr: 12,
      format: "gwt",
      independentModel: true,
      isolationViolation: false,
      triage: {
        verdict: "auto-approvable",
        findings: [{ rule: "docs-only", category: "low-risk-only", severity: "info", reason: "docs" }],
        changedFiles: ["docs/guide.md"],
        specFilesModified: [],
        testFilesModified: [],
      },
    });
    await writeProofBundle(path.join(dir, "run-b"), {
      generatedAt: "2026-12-11T12:00:00.000Z",
      overall: "fail",
      mode: "sensor",
      commitSha: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
      independentModel: false,
      isolationViolation: true,
    });
    await mkdir(path.join(dir, "incomplete"), { recursive: true });
    await writeFile(path.join(dir, "incomplete", "evidence.json"), "{}\n");

    const loaded = await loadMetricsRecords(dir);
    assert.equal(loaded.length, 2);
    assert.equal(loaded[0].mode, "gate");
    assert.equal(loaded[0].commitSha, "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
    assert.equal(loaded[0].pr, 12);
    assert.equal(loaded[0].specFormat, "gwt");
    assert.equal(loaded[0].triageVerdict, "auto-approvable");
    assert.deepEqual(loaded[0].triageRules ?? [], []);
    assert.equal(loaded[0].independentModel, true);
    assert.equal(loaded[1].mode, "sensor");
    assert.equal(loaded[1].overall, "fail");
    assert.equal(loaded[1].isolationViolation, true);
    assert.equal(typeof loaded[0].durationMs, "number");
    assert.equal(loaded[0].manifestSha256, "a".repeat(64));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("aggregateMetrics filters by relative and ISO --since and by --mode", () => {
  const now = new Date("2026-12-23T00:00:00.000Z");
  const records = [
    sampleRecord({ timestamp: "2026-11-01T00:00:00.000Z", mode: "sensor", overall: "fail" }),
    sampleRecord({ timestamp: "2026-12-20T00:00:00.000Z", mode: "gate", overall: "pass" }),
    sampleRecord({ timestamp: "2026-12-22T12:00:00.000Z", mode: "default", overall: "pass" }),
  ];

  const lastWeek = aggregateMetrics(records, { since: "7d", now });
  assert.equal(lastWeek.totalRuns, 2);

  const lastDay = aggregateMetrics(records, { since: "24h", now });
  assert.equal(lastDay.totalRuns, 1);
  assert.equal(lastDay.filters.since, "24h");

  const iso = aggregateMetrics(records, { since: "2026-12-01" });
  assert.equal(iso.totalRuns, 2);

  const gateOnly = aggregateMetrics(records, { mode: "gate" });
  assert.equal(gateOnly.totalRuns, 1);
  assert.equal(gateOnly.passRate, 100);

  assert.equal(parseSince("30d", now).toISOString(), "2026-11-23T00:00:00.000Z");
  assert.throws(() => parseSince("yesterday", now), /--since must be a relative duration/);
  assert.throws(() => parseSince("2026-02-30", now), /--since must be a real calendar date/);
  assert.throws(() => parseSince("2026-02-30T00:00:00.000Z", now), /--since must be a real calendar date/);
});

test("firstPassProofRate uses the first recorded run per commit or PR and falls back without metadata", () => {
  const records = [
    sampleRecord({
      timestamp: "2026-12-01T00:00:00.000Z",
      commitSha: "aaa",
      overall: "fail",
    }),
    sampleRecord({
      timestamp: "2026-12-02T00:00:00.000Z",
      commitSha: "aaa",
      overall: "pass",
    }),
    sampleRecord({
      timestamp: "2026-12-03T00:00:00.000Z",
      commitSha: "bbb",
      overall: "pass",
    }),
    sampleRecord({
      timestamp: "2026-12-04T00:00:00.000Z",
      pr: 9,
      overall: "fail",
    }),
  ];
  const summary = aggregateMetrics(records);
  assert.equal(summary.totalRuns, 4);
  assert.equal(summary.passRate, 50);
  // aaa first failed, bbb first passed, pr 9 first failed => 1/3
  assert.equal(summary.firstPassProofRate, (1 / 3) * 100);

  const noMeta = aggregateMetrics([
    sampleRecord({ timestamp: "2026-12-01T00:00:00.000Z", overall: "pass" }),
    sampleRecord({ timestamp: "2026-12-02T00:00:00.000Z", overall: "fail" }),
  ]);
  assert.equal(noMeta.firstPassProofRate, 50);
});

test("avgSensorRetriesBeforeGatePass averages sensor runs before a gate pass", () => {
  const sequenced = aggregateMetrics([
    sampleRecord({ timestamp: "2026-12-01T00:00:00.000Z", commitSha: "aaa", mode: "sensor", overall: "fail" }),
    sampleRecord({ timestamp: "2026-12-01T01:00:00.000Z", commitSha: "aaa", mode: "sensor", overall: "fail" }),
    sampleRecord({ timestamp: "2026-12-01T02:00:00.000Z", commitSha: "aaa", mode: "gate", overall: "pass" }),
    sampleRecord({ timestamp: "2026-12-02T00:00:00.000Z", commitSha: "bbb", mode: "sensor", overall: "fail" }),
    sampleRecord({ timestamp: "2026-12-02T01:00:00.000Z", commitSha: "bbb", mode: "gate", overall: "pass" }),
    sampleRecord({ timestamp: "2026-12-03T00:00:00.000Z", commitSha: "ccc", mode: "gate", overall: "pass" }),
  ]);
  assert.equal(sequenced.avgSensorRetriesBeforeGatePass, 1.5);

  const none = aggregateMetrics([
    sampleRecord({ timestamp: "2026-12-03T00:00:00.000Z", commitSha: "ccc", mode: "gate", overall: "pass" }),
  ]);
  assert.equal(none.avgSensorRetriesBeforeGatePass, null);
});

test("triage breakdown reports verdict shares and top triggered rules", () => {
  const summary = aggregateMetrics([
    sampleRecord({
      triageVerdict: "auto-approvable",
      triageRules: ["docs-only"],
    }),
    sampleRecord({
      timestamp: "2026-12-02T00:00:00.000Z",
      triageVerdict: "human-review-required",
      triageRules: ["high-risk-path", "spec-modified"],
    }),
    sampleRecord({
      timestamp: "2026-12-03T00:00:00.000Z",
      triageVerdict: "blocked",
      triageRules: ["high-risk-path"],
    }),
    sampleRecord({
      timestamp: "2026-12-04T00:00:00.000Z",
      overall: "fail",
    }),
  ]);
  assert.equal(summary.triageBreakdown["auto-approvable"].count, 1);
  assert.equal(summary.triageBreakdown["human-review-required"].count, 1);
  assert.equal(summary.triageBreakdown.blocked.count, 1);
  assert.equal(summary.triageBreakdown.blocked.percentage, (1 / 3) * 100);
  assert.deepEqual(summary.triageBreakdown.topRulesTriggered, [
    { rule: "high-risk-path", count: 2 },
    { rule: "docs-only", count: 1 },
    { rule: "spec-modified", count: 1 },
  ]);
});

test("latency and modelCalls report median, p95, and totals", () => {
  assert.equal(percentile([10, 20, 30], 50), 20);
  assert.equal(percentile([10, 20, 30, 40], 50), 25);
  assert.equal(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20], 95), 19);
  assert.equal(percentile([], 50), null);

  const summary = aggregateMetrics([
    sampleRecord({ durationMs: 100, modelCalls: 2 }),
    sampleRecord({ timestamp: "2026-12-02T00:00:00.000Z", durationMs: 300, modelCalls: 4 }),
    sampleRecord({ timestamp: "2026-12-03T00:00:00.000Z", durationMs: 200, modelCalls: 6 }),
  ]);
  assert.equal(summary.latencyMs.median, 200);
  assert.equal(summary.latencyMs.p95, 300);
  assert.equal(summary.modelCalls.median, 4);
  assert.equal(summary.modelCalls.p95, 6);
  assert.equal(summary.modelCalls.total, 12);
});

test("isolation compliance counts gate runs and runs with isolation metadata", () => {
  const summary = aggregateMetrics([
    sampleRecord({
      mode: "gate",
      independentModel: true,
      isolationViolation: false,
    }),
    sampleRecord({
      timestamp: "2026-12-02T00:00:00.000Z",
      mode: "gate",
      independentModel: false,
      isolationViolation: true,
    }),
    sampleRecord({
      timestamp: "2026-12-03T00:00:00.000Z",
      mode: "sensor",
      independentModel: true,
    }),
    sampleRecord({
      timestamp: "2026-12-04T00:00:00.000Z",
      mode: "default",
    }),
  ]);
  assert.equal(summary.isolationCompliance.gateRuns.eligible, 2);
  assert.equal(summary.isolationCompliance.gateRuns.compliant, 1);
  assert.equal(summary.isolationCompliance.gateRuns.percentage, 50);
  assert.equal(summary.isolationCompliance.runsWithIsolationMetadata.eligible, 3);
  assert.equal(summary.isolationCompliance.runsWithIsolationMetadata.compliant, 2);
});

test("formatMetricsReport prints a clear empty report and KPI labels", () => {
  const empty = formatMetricsReport(aggregateMetrics([]));
  assert.match(empty, /No metrics records matched the given filters/);
  assert.match(empty, /Runs: 0/);
  assert.match(empty, /Avg sensor retries before gate pass: n\/a/);

  const report = formatMetricsReport(
    aggregateMetrics([
      sampleRecord({
        mode: "gate",
        overall: "pass",
        triageVerdict: "blocked",
        triageRules: ["block-path"],
        independentModel: true,
        durationMs: 150,
        modelCalls: 3,
      }),
    ]),
  );
  assert.match(report, /Pass rate: 100%/);
  assert.match(report, /First-pass proof rate: 100%/);
  assert.match(report, /blocked: 1/);
  assert.match(report, /block-path: 1/);
  assert.match(report, /Latency ms: median 150, p95 150/);
  assert.match(report, /gate runs: 1\/1/);
});

test("help text documents --metrics, DEVDONE_METRICS_FILE, metrics, and the gate template", async () => {
  const cli = await runCli(["--help"]);
  assert.equal(cli.code, 0);
  assert.match(cli.stdout, /--metrics <path>/);
  assert.match(cli.stdout, /DEVDONE_METRICS_FILE/);
  assert.match(cli.stdout, /devdone metrics <jsonl-or-dir>/);
  assert.match(cli.stdout, /--since <7d\|30d\|YYYY-MM-DD>/);
  assert.match(cli.stdout, /templates\/devdone-gate\.yml/);
});

test("devdone metrics prints JSON and human-readable reports, including empty filters", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "devdone-metrics-cli-"));
  try {
    const file = path.join(dir, "metrics.jsonl");
    await appendMetricsRecord(file, sampleRecord({ timestamp: "2026-12-20T00:00:00.000Z", mode: "gate" }));
    await appendMetricsRecord(
      file,
      sampleRecord({ timestamp: "2026-11-01T00:00:00.000Z", mode: "sensor", overall: "fail" }),
    );

    const human = await runCli(["metrics", file, "--since", "2026-12-01", "--mode", "gate"]);
    assert.equal(human.code, 0, human.stderr + human.stdout);
    assert.match(human.stdout, /DevDone factory metrics/);
    assert.match(human.stdout, /Runs: 1/);
    assert.match(human.stdout, /mode gate/);

    const json = await runCli(["metrics", file, "--json"]);
    assert.equal(json.code, 0, json.stderr + json.stdout);
    const summary = JSON.parse(json.stdout);
    assert.equal(summary.totalRuns, 2);
    assert.equal(typeof summary.passRate, "number");
    assert.equal(typeof summary.latencyMs.median, "number");

    const empty = await runCli(["metrics", file, "--mode", "default"]);
    assert.equal(empty.code, 0, empty.stderr + empty.stdout);
    assert.match(empty.stdout, /No metrics records matched the given filters/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("devdone metrics exits 1 on usage, missing path, parse, and unsupported flags", async () => {
  const missing = await runCli(["metrics"]);
  assert.equal(missing.code, 1, missing.stderr + missing.stdout);
  assert.match(missing.stderr, /metrics needs a JSONL file or proof directory/);

  const absent = await runCli(["metrics", "no-such-metrics.jsonl"]);
  assert.equal(absent.code, 1, absent.stderr + absent.stdout);
  assert.match(absent.stderr, /Could not read metrics path/);

  const badSince = await runCli(["metrics", "README.md", "--since", "soon"]);
  assert.equal(badSince.code, 1, badSince.stderr + badSince.stdout);
  assert.match(badSince.stderr, /--since must be a relative duration/);

  const badMode = await runCli(["metrics", "README.md", "--mode", "repair"]);
  assert.equal(badMode.code, 1, badMode.stderr + badMode.stdout);
  assert.match(badMode.stderr, /--mode must be "sensor", "gate", "default"/);

  const urlFlag = await runCli(["metrics", "README.md", "--url", "mock/index.html"]);
  assert.equal(urlFlag.code, 1, urlFlag.stderr + urlFlag.stdout);
  assert.match(urlFlag.stderr, /--url is not valid with metrics/);

  const outFlag = await runCli(["metrics", "README.md", "--out", "elsewhere"]);
  assert.equal(outFlag.code, 1, outFlag.stderr + outFlag.stdout);
  assert.match(outFlag.stderr, /--out is not valid with metrics/);

  const delayFlag = await runCli(["metrics", "README.md", "--delay", "0"]);
  assert.equal(delayFlag.code, 1, delayFlag.stderr + delayFlag.stdout);
  assert.match(delayFlag.stderr, /--delay is not valid with metrics/);

  const formatFlag = await runCli(["metrics", "README.md", "--format", "auto"]);
  assert.equal(formatFlag.code, 1, formatFlag.stderr + formatFlag.stdout);
  assert.match(formatFlag.stderr, /--format is not valid with metrics/);

  const badDate = await runCli(["metrics", "README.md", "--since", "2026-02-30"]);
  assert.equal(badDate.code, 1, badDate.stderr + badDate.stdout);
  assert.match(badDate.stderr, /--since must be a real calendar date/);

  const parseMetrics = await runCli(["parse", "--file", "mock/criteria.md", "--metrics", "out.jsonl"]);
  assert.equal(parseMetrics.code, 1, parseMetrics.stderr + parseMetrics.stdout);
  assert.match(parseMetrics.stderr, /--metrics is only valid with verify/);

  const triageSince = await runCli(["triage", "--base", "main", "--since", "7d"]);
  assert.equal(triageSince.code, 1, triageSince.stderr + triageSince.stdout);
  assert.match(triageSince.stderr, /--since is only valid with metrics/);

  const verifySince = await runCli([
    "verify",
    "--file",
    "mock/criteria.md",
    "--url",
    "mock/index.html",
    "--since",
    "7d",
  ]);
  assert.equal(verifySince.code, 1, verifySince.stderr + verifySince.stdout);
  assert.match(verifySince.stderr, /--since is only valid with metrics/);
});

test("verify --metrics and DEVDONE_METRICS_FILE append a ledger record after evidence.json", { timeout: 120000 }, async () => {
  const fixture = await makeVerifyRepo();
  const model = await startMockModel();
  try {
    const metricsFile = path.join(fixture.dir, "ledger", "metrics.jsonl");
    const flagged = await runVerify(fixture, model, ["--metrics", metricsFile, "--mode", "sensor"]);
    assert.equal(flagged.code, 0, flagged.stderr + flagged.stdout);
    const evidence = JSON.parse(await readFile(path.join(fixture.outDir, "evidence.json"), "utf8"));
    const flaggedRecords = await loadMetricsRecords(metricsFile);
    assert.equal(flaggedRecords.length, 1);
    assert.equal(flaggedRecords[0].schemaVersion, "1");
    assert.equal(flaggedRecords[0].mode, "sensor");
    assert.equal(flaggedRecords[0].overall, "pass");
    assert.equal(flaggedRecords[0].criteriaCount, 1);
    assert.equal(flaggedRecords[0].passedCount, 1);
    assert.equal(flaggedRecords[0].failedCount, 0);
    assert.equal(flaggedRecords[0].manifestSha256, evidence.manifestSha256);
    assert.equal(flaggedRecords[0].commitSha, evidence.git.commitSha);
    assert.equal(typeof flaggedRecords[0].modelCalls, "number");
    assert.equal(typeof flaggedRecords[0].durationMs, "number");
    assert.equal(flaggedRecords[0].independentModel, true);

    const envFile = path.join(fixture.dir, "from-env.jsonl");
    fixture.outDir = path.join(fixture.dir, "proof-2");
    const fromEnv = await runVerify(fixture, model, [], { DEVDONE_METRICS_FILE: envFile });
    assert.equal(fromEnv.code, 0, fromEnv.stderr + fromEnv.stdout);
    const envRecords = await loadMetricsRecords(envFile);
    assert.equal(envRecords.length, 1);
    assert.equal(envRecords[0].mode, "default");

    const flagWins = path.join(fixture.dir, "flag-wins.jsonl");
    const ignoredEnv = path.join(fixture.dir, "ignored-env.jsonl");
    fixture.outDir = path.join(fixture.dir, "proof-3");
    const override = await runVerify(fixture, model, ["--metrics", flagWins], {
      DEVDONE_METRICS_FILE: ignoredEnv,
    });
    assert.equal(override.code, 0, override.stderr + override.stdout);
    assert.equal((await loadMetricsRecords(flagWins)).length, 1);
    await assert.rejects(() => readFile(ignoredEnv, "utf8"));

    const fromProof = await runCli(["metrics", fixture.outDir, "--json"], fixture.dir);
    assert.equal(fromProof.code, 0, fromProof.stderr + fromProof.stdout);
    const proofSummary = JSON.parse(fromProof.stdout);
    assert.equal(proofSummary.totalRuns, 1);
    assert.equal(proofSummary.passRate, 100);
  } finally {
    await model.close();
    await rm(fixture.dir, { recursive: true, force: true });
  }
});

test("buildMetricsRecord records non-info triage rules and omits empty optional fields", () => {
  const record = buildMetricsRecord({
    timestamp: "2026-12-23T00:00:00.000Z",
    mode: "gate",
    criteriaCount: 2,
    passedCount: 1,
    failedCount: 1,
    overall: "fail",
    modelCalls: 4,
    durationMs: 50,
    triage: {
      verdict: "blocked",
      findings: [
        { rule: "docs-only", category: "low-risk-only", severity: "info", reason: "docs" },
        { rule: "spec-modified", category: "spec-tampering", severity: "warn", reason: "spec" },
        { rule: "spec-modified", category: "spec-tampering", severity: "warn", reason: "spec again" },
      ],
      changedFiles: ["spec.md"],
      specFilesModified: ["spec.md"],
      testFilesModified: [],
    },
  });
  assert.deepEqual(record.triageRules, ["spec-modified"]);
  assert.equal(record.triageFindingsCount, 3);
  assert.equal("commitSha" in record, false);
});

function sampleRecord(overrides = {}) {
  return {
    schemaVersion: "1",
    timestamp: "2026-12-01T00:00:00.000Z",
    mode: "default",
    criteriaCount: 1,
    passedCount: 1,
    failedCount: 0,
    overall: "pass",
    modelCalls: 2,
    durationMs: 100,
    ...overrides,
  };
}

async function writeProofBundle(dir, opts) {
  await mkdir(dir, { recursive: true });
  const evidence = {
    schemaVersion: "1",
    generatedAt: opts.generatedAt,
    tool: { name: "devdone", version: "0.1.0" },
    git: {
      commitSha: opts.commitSha,
      ...(opts.branch ? { branch: opts.branch } : {}),
      dirty: false,
    },
    spec: {
      source: "file",
      format: opts.format ?? "gwt",
      sha256: "b".repeat(64),
      specIds: [],
    },
    artifacts: [],
    contextIsolation: {
      mode: "isolated-verifier",
      independentModel: opts.independentModel,
      inputsExposed: ["url", "criteria", "page"],
      excluded: ["builder-transcript"],
    },
    verdict: {
      overall: opts.overall,
      criteriaCount: 1,
      passedCount: opts.overall === "pass" ? 1 : 0,
    },
    manifestSha256: "a".repeat(64),
  };
  const verdict = {
    verdict: opts.overall,
    proven: opts.overall === "pass",
    source: "criteria.md",
    url: "http://x",
    ...(opts.pr !== undefined ? { pr: opts.pr } : {}),
    mode: opts.mode,
    results: [
      {
        criterion: { index: 1, raw: "Given x, then y.", steps: [], given: [], when: [], then: [] },
        verdict: opts.overall,
        steps: [],
      },
    ],
    modelCalls: 2,
    startedAt: opts.generatedAt,
    finishedAt: opts.generatedAt,
    ...(opts.triage ? { triage: opts.triage } : {}),
    provenance: {
      manifestFile: "evidence.json",
      manifestSha256: "a".repeat(64),
      specSha256: "b".repeat(64),
      specIds: [],
      artifactCount: 0,
      independentModel: opts.independentModel,
      ...(opts.isolationViolation ? { isolationViolation: true } : {}),
    },
  };
  await writeFile(path.join(dir, "evidence.json"), JSON.stringify(evidence, null, 2) + "\n");
  await writeFile(path.join(dir, "verdict.json"), JSON.stringify(verdict, null, 2) + "\n");
}

async function makeVerifyRepo() {
  const dir = await mkdtemp(path.join(tmpdir(), "devdone-metrics-verify-"));
  await git(dir, ["init", "-b", "main"]);
  await git(dir, ["config", "user.email", "devdone@example.com"]);
  await git(dir, ["config", "user.name", "DevDone Test"]);
  await writeFile(path.join(dir, "README.md"), "init\n");
  await writeFile(
    path.join(dir, "criteria.md"),
    '- Given the page loads, then the heading "Hello" is visible.\n',
  );
  await git(dir, ["add", "."]);
  await git(dir, ["commit", "-m", "init"]);
  return { dir, outDir: path.join(dir, "proof"), criteria: path.join(dir, "criteria.md") };
}

async function startMockModel() {
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const json = { op: "check", target: { role: "heading", name: "Hello" }, expect: "visible" };
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        choices: [{ message: { content: JSON.stringify(json) } }],
        usage: { total_tokens: 3 },
      }),
    );
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  return {
    baseUrl: `http://127.0.0.1:${port}/v1`,
    close: () => new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve()))),
  };
}

async function runVerify(fixture, model, extraArgs, extraEnv = {}) {
  return runCli(
    ["verify", "--file", "criteria.md", "--url", helloHtml, "--out", fixture.outDir, ...extraArgs],
    fixture.dir,
    {
      DEVDONE_MODEL_API_KEY: "test-key",
      DEVDONE_MODEL_BASE_URL: model.baseUrl,
      DEVDONE_MODEL: "mock",
      ...extraEnv,
    },
  );
}

async function git(cwd, args) {
  await run("git", args, { cwd });
}

function runCli(args, cwd = repoRoot, extraEnv = {}) {
  const env = {
    ...process.env,
    DEVDONE_MODEL_API_KEY: "",
    DEVDONE_BUILDER_MODEL: "",
    DEVDONE_METRICS_FILE: "",
    GITHUB_STEP_SUMMARY: "",
    ...extraEnv,
  };
  return new Promise((resolve) => {
    execFile("node", [cliPath, ...args], { cwd, env }, (err, stdout, stderr) => {
      resolve({ code: err && typeof err.code === "number" ? err.code : err ? 1 : 0, stdout, stderr });
    });
  });
}
