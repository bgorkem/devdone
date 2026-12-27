#!/usr/bin/env node
import { access, writeFile } from "node:fs/promises";
import { readLocalSource, SourceError } from "./source.js";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { defaultRegistry } from "./parsers/index.js";
import { readIssueBody, linkedIssueForPr } from "./github.js";
import {
  formatTriageSummary,
  gateTriageWithIsolation,
  gateTriageWithVerification,
  runTriage,
  runTriageForVerify,
  PolicyError,
  DiffError,
} from "./triage/index.js";
import { agent } from "./agent.js";
import { budgetFromEnv, builderModelFromEnv, modelFromEnv, modelNameFromEnv, Budget } from "./model.js";
import { checkAuxiliaryPaths, withProofOutput } from "./output.js";
import { startProofSession } from "./capture.js";
import { hideOverlay } from "./overlay.js";
import { formatComment } from "./report.js";
import { commentOnPr } from "./comment.js";
import {
  appendGitHubStepSummary,
  buildSensorFeedback,
  buildVerifyJsonSummary,
  durationMsBetween,
  formatGateSummary,
  isolationStatusLabel,
  ModeUsageError,
  parseVerifyMode,
} from "./mode.js";
import {
  areModelsIndependent,
  buildEvidenceManifest,
  BundleUsageError,
  collectProofArtifacts,
  formatEvidenceSummary,
  isSha256Hex,
  verifyEvidenceBundle,
  writeEvidenceManifest,
} from "./provenance/index.js";
import {
  aggregateMetrics,
  appendMetricsRecord,
  buildMetricsRecord,
  formatMetricsReport,
  loadMetricsRecords,
  MetricsUsageError,
  parseMetricsMode,
  parseSince,
} from "./metrics/index.js";
import type {
  Criterion,
  CriterionResult,
  ProvenanceSummary,
  RunResult,
  SpecProvenance,
  TriageResult,
  VerifyMode,
} from "./types.js";
import { overallVerdict } from "./types.js";

const VERSION = "0.1.0";

const HELP = `devdone ${VERSION} — prove a PR meets its acceptance criteria

Usage:
  devdone explore (--file <path> | --spec <file-or-dir>) --plan <reviewed.json>
                  (--app-dir <build> | --url <loopback-url>) [--build-digest <sha256>]
                  [--out <parent>] [--json]
  devdone explore (--file <path> | --spec <file-or-dir>) --live --policy <reviewed.json>
                  --app-dir <build> [--build-digest <sha256>] [--out <parent>] [--json]
  devdone check-exploration <run-dir> [--file <path> | --spec <file-or-dir>]
                  [--commit <sha>] [--digest <sha256>] [--build-digest <sha256>] [--json]
  devdone parse  (--file <criteria.md> | --spec <file-or-dir> | --issue <n> | --pr <n>)
                 [--format <auto|gwt|ears|spec-kit>] [--repo <owner/name>]
  devdone verify (--file <criteria.md> | --spec <file-or-dir> | --issue <n> | --pr <n>) --url <app>
                 [--format <auto|gwt|ears|spec-kit>]
                 [--out <dir>] [--video] [--headed] [--delay <ms>]
                 [--repo <owner/name>] [--pr <n>] [--post]
                 [--triage] [--base <ref>] [--policy <path>]
                 [--builder-model <model>] [--strict-isolation]
                 [--mode <sensor|gate>] [--fail-fast] [--json]
                 [--metrics <path>]
  devdone triage (--pr <n> | --base <ref>) [--policy <path>] [--spec <path>]
                 [--repo <owner/name>] [--json]
  devdone verify-bundle <dir> [--commit <sha>] [--spec <path>] [--digest <sha>] [--json]
  devdone metrics <jsonl-or-dir> [--since <7d|30d|YYYY-MM-DD>]
                  [--mode <sensor|gate|default>] [--json]
  devdone --help | --version

Commands:
  explore   Run a reviewed plan on a trusted static build or self-contained HTML.
            Use --live with a reviewed policy for AI planning on static builds.
            Advisory only. Creates a private run under .devdone/exploration.
  check-exploration
            Recompute advisory findings offline. Use --digest for external trust.
  parse     Parse a criteria source and print each contract, including specId
            and sourceFormat. Does not open a browser or call the model.
  verify    Open the app in Chromium, check each criterion, save a screenshot
            per criterion (and a video with --video), write verdict.md,
            verdict.json, and evidence.json to the output dir, and print the
            PR comment. With --triage, also classify the pull-request or local
            git diff. --mode sensor writes sensor-feedback.json for repair
            loops and rejects --post. --mode gate enables triage, strict
            isolation when a builder model is set, and GITHUB_STEP_SUMMARY.
  triage    Classify a pull-request or local git diff as auto-approvable,
            human-review-required, or blocked. Does not run verify.
  verify-bundle
            Recompute hashes for an evidence bundle directory and check
            evidence.json. Does not run verify or write a new bundle.
  metrics   Aggregate factory KPIs from a JSONL ledger or from archived
            proof directories that contain evidence.json and verdict.json.

Criteria source (pick one):
  -f, --file <path>    Markdown/text file with Given/When/Then lines.
      --spec <path>    Spec file, or a Spec Kit directory that contains spec.md.
      --issue <n>      GitHub issue number; its body is read with the gh CLI.
      --pr <n>         Pull request number. For the criteria, the issue the PR
                       closes is used (unless --file, --spec, or --issue is given).
                       Also the PR that the comment goes to.

Format:
      --format <name>  Parser to use: auto, gwt, ears, or spec-kit. Default: auto.

Target:
  -u, --url <app>      URL of the running app, or a path to a local .html file.

Output:
  -o, --out <dir>      Fresh or empty proof directory. Default: .devdone/proof
      --video          Also record a video of the run (run.webm).
      --headed         Show the browser window (default: headless).
      --delay <ms>     Pause this many milliseconds between steps and criteria,
                       so a headed or recorded run is easy to follow. Default: 0.

Model (required; set these in the environment, not as CLI arguments):
  DEVDONE_MODEL_API_KEY        Required secret for an OpenAI-compatible chat API.
                               The key is never printed. Missing key exits 1.
  DEVDONE_MODEL_BASE_URL       Default https://api.openai.com/v1.
  DEVDONE_MODEL                Default gpt-4o-mini.
  DEVDONE_MODEL_BUDGET_TOKENS  Default 32000. Further steps stay unmapped.

GitHub:
      --repo <owner/name>  Repository for --issue/--pr. Default: current repo.
      --post           Actually post the comment to --pr. Without it, commenting
                       is a DRY RUN: the comment is printed and saved only.

Triage:
      --triage         On verify, also classify the diff and attach the result
                       to verdict.json and the PR comment.
      --base <ref>     Local git base ref. Diff is git diff <base>...HEAD.
                       On verify --triage, used when --pr is absent or when
                       --base is set explicitly. Default: main.
      --policy <path>  Policy JSON override. Default: .devdone/policy.json if present.
      --json           Print the TriageResult as JSON. On verify, print the
                       verification summary as JSON.

Context isolation:
      --builder-model <model>
                       Builder model name recorded in evidence.json. Falls back
                       to DEVDONE_BUILDER_MODEL when the flag is omitted.
      --strict-isolation
                       Exit 3 when the verifier model matches the builder model
                       (the same model grading its own work). Combined with
                       --triage, this also prevents auto-approvable.

Verify modes:
      --mode <sensor|gate>
                       sensor: Loop 4 local/agent repair. Writes
                       sensor-feedback.json and rejects --post.
                       gate: Loop 5 CI. Enables --triage, turns on
                       --strict-isolation when a builder model is set, and
                       appends a DevDone Gate Summary to GITHUB_STEP_SUMMARY
                       when that path is set.
      --fail-fast      Stop after the first criterion whose verdict is not
                       pass. Records stoppedEarly and skippedCount. Exit 3.
      --json           Print a JSON summary on stdout. Progress stays on
                       stderr. With --mode sensor, the object matches
                       sensor-feedback.json and also includes triage and
                       provenance.

Evidence bundle:
      --commit <sha>   On verify-bundle, require git.commitSha to match this
                       full SHA or a prefix of at least 7 hex characters.
      --spec <path>    On verify-bundle, hash this file and require it to match
                       spec.sha256 in the manifest.
      --digest <sha>   On verify-bundle, require manifestSha256 to match this
                       64-character hex digest (case-insensitive).
      --json           Print the verify-bundle result as JSON.

Factory metrics:
      --metrics <path> On verify, append one JSONL metrics record after
                       evidence.json is written. Falls back to
                       DEVDONE_METRICS_FILE when the flag is omitted.
      --since <when>   On metrics, keep records at or after this cutoff.
                       Accepts 7d, 30d, 24h, or an ISO date like 2026-12-01.
      --mode <name>    On metrics, keep records whose mode is sensor, gate,
                       or default.
      --json           On metrics, print the aggregated summary as JSON.
                       Copy templates/devdone-gate.yml for a drop-in Loop 5
                       GitHub Actions gate that records --metrics and then
                       runs verify-bundle with --commit and --digest.

Live exploration sends source and accessibility snapshots to the configured provider.
  Set DEVDONE_MODEL_API_KEY, DEVDONE_MODEL, DEVDONE_EXPLORE_USD_PER_MILLION
  and DEVDONE_EXPLORE_MAX_CENTS. See docs/EXPLORATION.md for limits.

Advisory exit codes:
  explore exits 0 for completed reports including contradictions, 1 on errors,
  and 2 for empty input. check-exploration exits 0 for consistent replay,
  1 on usage or missing inputs, and 3 for invalid evidence or mismatched pins.

Exit codes:
  0  every criterion passed ("DevDone proven"), parse succeeded, triage is
     auto-approvable / human-review-required, the evidence bundle is intact,
     or metrics printed a report (including an empty filtered report)
  1  usage or runtime error, verify-bundle is missing the directory or
     manifest, or metrics is missing the path or cannot parse the ledger
  2  no criteria found
  3  not proven (a criterion failed, errored, or could not be mapped),
     triage verdict is blocked, --strict-isolation found a matching model,
     or verify-bundle found tampering or a --commit / --spec / --digest mismatch
`;

class UsageError extends Error {}

async function main(argv: string[]): Promise<number> {
  if (argv[0] === "explore" || argv[0] === "check-exploration") {
    if (argv.includes("--help") || argv.includes("-h")) {
      console.log(HELP);
      return 0;
    }
    const { explorationCommand } = await import("./explore/cli.js");
    return explorationCommand(argv[0], argv.slice(1));
  }
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      tokens: true,
      options: {
        file: { type: "string", short: "f" },
        spec: { type: "string" },
        format: { type: "string", default: "auto" },
        issue: { type: "string" },
        pr: { type: "string" },
        repo: { type: "string" },
        url: { type: "string", short: "u" },
        out: { type: "string", short: "o", default: ".devdone/proof" },
        video: { type: "boolean", default: false },
        headed: { type: "boolean", default: false },
        delay: { type: "string", default: "0" },
        post: { type: "boolean", default: false },
        triage: { type: "boolean", default: false },
        base: { type: "string" },
        policy: { type: "string" },
        json: { type: "boolean", default: false },
        commit: { type: "string" },
        digest: { type: "string" },
        "builder-model": { type: "string" },
        "strict-isolation": { type: "boolean", default: false },
        mode: { type: "string" },
        "fail-fast": { type: "boolean", default: false },
        metrics: { type: "string" },
        since: { type: "string" },
        help: { type: "boolean", short: "h", default: false },
        version: { type: "boolean", short: "v", default: false },
      },
    });
  } catch (err) {
    throw new UsageError((err as Error).message);
  }
  const { values, positionals, tokens } = parsed;

  if (values.version) {
    console.log(VERSION);
    return 0;
  }
  const command = positionals[0];
  if (values.help || !command) {
    console.log(HELP);
    return values.help ? 0 : 1;
  }
  if (command !== "verify" && command !== "metrics") {
    if (values.mode !== undefined) throw new UsageError("--mode is only valid with verify.");
  }
  if (command !== "verify") {
    if (values["fail-fast"]) throw new UsageError("--fail-fast is only valid with verify.");
    if (values.metrics !== undefined) throw new UsageError("--metrics is only valid with verify.");
  }
  if (command !== "metrics" && values.since !== undefined) {
    throw new UsageError("--since is only valid with metrics.");
  }
  if (command === "verify-bundle") {
    return runVerifyBundleCommand({
      dir: positionals[1],
      extra: positionals[2],
      commit: values.commit,
      specPath: values.spec,
      digest: values.digest,
      json: values.json === true,
    });
  }
  if (command === "metrics") {
    return runMetricsCommand({
      target: positionals[1],
      extra: positionals[2],
      since: values.since,
      mode: values.mode,
      json: values.json === true,
      unsupported: unsupportedMetricsFlags(tokens ?? []),
    });
  }
  if (positionals.length > 1) throw new UsageError(`Unexpected argument: ${positionals[1]}`);
  if (command !== "verify" && command !== "parse" && command !== "triage") {
    throw new UsageError(`Unknown command: ${command}`);
  }

  const format = values.format ?? "auto";
  const pr = numberOpt(values.pr, "--pr");
  let issue = numberOpt(values.issue, "--issue");

  if (command === "triage") {
    return runTriageCommand({
      pr,
      base: values.base,
      repo: values.repo,
      policyPath: values.policy,
      specPath: values.spec,
      filePath: values.file,
      json: values.json === true,
    });
  }

  if (values.file && values.issue) throw new UsageError("Use either --file or --issue, not both.");
  if (values.spec && values.file) throw new UsageError("Use either --spec or --file, not both.");
  if (values.spec && values.issue) throw new UsageError("Use either --spec or --issue, not both.");

  async function loadCriteriaText(): Promise<{ text: string; source: string; filePath?: string }> {
    const local = values.spec || values.file;
    if (local) {
      try {
        const { filePath, bytes } = await readLocalSource(local, Boolean(values.spec));
        return { text: bytes.toString("utf8"), source: filePath, filePath };
      } catch (error) {
        if (error instanceof SourceError) throw new UsageError(error.message);
        throw error;
      }
    }
    if (issue === undefined && pr !== undefined) {
      issue = await linkedIssueForPr(pr, values.repo);
      if (issue === undefined) throw new UsageError(`Could not find an issue linked from PR #${pr}; pass --issue, --file, or --spec.`);
    }
    if (issue === undefined) {
      throw new UsageError("Pass a criteria source: --file <path>, --spec <file-or-dir>, --issue <n> or --pr <n>.");
    }
    return { text: await readIssueBody(issue, values.repo), source: `issue #${issue}` };
  }

  let verifyMode: VerifyMode | undefined;
  if (command === "verify") {
    if (!values.url) throw new UsageError("verify needs --url <app> (a URL, or a path to a local .html file).");
    try {
      verifyMode = parseVerifyMode(values.mode);
    } catch (err) {
      if (err instanceof ModeUsageError) throw new UsageError(err.message);
      throw err;
    }
    if (verifyMode === "sensor" && values.post) {
      throw new UsageError("--mode sensor cannot be combined with --post.");
    }
    if (values.post && pr === undefined) throw new UsageError("--post needs --pr <n>.");
    if (values.triage || verifyMode === "gate") validateVerifyTriageFlags(values.base, values.policy);
    if (values["builder-model"] !== undefined && !values["builder-model"].trim()) {
      throw new UsageError("--builder-model needs a model name.");
    }
    if (values.metrics !== undefined && !values.metrics.trim()) {
      throw new UsageError("--metrics needs a path.");
    }
  }

  const { text, source, filePath } = await loadCriteriaText();
  const criteria = parseWithFormat(text, format, filePath);
  if (criteria.length === 0) {
    console.error(`devdone: no criteria found in ${source}.`);
    return 2;
  }

  if (command === "parse") {
    printParsedCriteria(criteria, source, format === "auto" ? criteria[0]?.sourceFormat ?? "auto" : format);
    return 0;
  }

  const url = toAppUrl(values.url!);
  const delayMs = delayOpt(values.delay);
  const outDir = path.resolve(values.out!);
  const metricsPath = metricsFileFrom(values.metrics);
  const summaryPath = verifyMode === "gate" ? process.env.GITHUB_STEP_SUMMARY?.trim() : undefined;
  await checkAuxiliaryPaths(outDir, metricsPath, summaryPath);
  const jsonOut = values.json === true;
  const failFast = values["fail-fast"] === true;
  const model = modelFromEnv();
  if (!model) throw new UsageError("verify needs DEVDONE_MODEL_API_KEY.");
  const enableTriage = values.triage === true || verifyMode === "gate";
  let triage: TriageResult | undefined;
  if (enableTriage) {
    try {
      triage = await runTriageForVerify({
        pr,
        base: values.base,
        baseExplicit: values.base !== undefined,
        repo: values.repo,
        policyPath: values.policy,
        specPath: values.spec ? repoRelativePath(filePath) : undefined,
        filePath: values.file ? repoRelativePath(filePath) : undefined,
      });
    } catch (err) {
      if (err instanceof PolicyError || err instanceof DiffError) {
        throw new UsageError((err as Error).message);
      }
      throw err;
    }
  }
  const budget = new Budget(budgetFromEnv());
  const startedAt = new Date().toISOString();
  const reportPath = (file: string) => path.relative(process.cwd(), path.join(outDir, path.basename(file)));
  const verifierModel = modelNameFromEnv();
  const builderModel = values["builder-model"]?.trim() || builderModelFromEnv();
  const independentModel = areModelsIndependent(verifierModel, builderModel);
  const strictIsolation =
    values["strict-isolation"] === true || (verifyMode === "gate" && Boolean(builderModel));
  const isolationViolation = strictIsolation && !independentModel;
  const specFormat = format === "auto" ? criteria[0]?.sourceFormat : format;

  const { run, body, counts, durationMs, manifestSha256, git, overall, modelCalls } = await withProofOutput(outDir, async (stage) => {
    const session = await startProofSession({ outDir: stage, video: values.video!, headed: values.headed! });
    const results: CriterionResult[] = [];
    let video: string | undefined;
    let modelCalls = 0;
    let stoppedEarly = false;
    try {
      for (const c of criteria) {
        const opened = await session.openPage();
        let result: CriterionResult;
        try {
          try {
            result = await agent.prove(opened.page, { url, delayMs, model, budget }, c);
          } catch (err) {
            result = {
              criterion: c,
              steps: c.steps.map(s => ({ ...s, status: "blocked" })),
              verdict: "error",
              detail: (err as Error).message.split("\n")[0],
            };
          }
          modelCalls += result.modelCalls ?? 0;
          result.screenshot = reportPath(await session.screenshot(opened.page, `criterion-${c.index}-${result.verdict}`));
          results.push(result);
          if (delayMs > 0) await opened.page.waitForTimeout(delayMs);
          const mark = { pass: "✅ pass", fail: "❌ fail", unmapped: "⚪️ unmapped", error: "⚠️ error" }[result.verdict];
          console.error(`${mark.padEnd(8)} ${c.index}. ${c.raw}${result.detail ? `\n         -> ${result.detail}` : ""}`);
          await hideOverlay(opened.page);
        } finally {
          const closed = await opened.close();
          if (closed.video && !video) video = reportPath(closed.video);
        }
        if (failFast && result.verdict !== "pass") {
          stoppedEarly = results.length < criteria.length;
          break;
        }
      }
    } finally {
      await session.close();
    }

    const skippedCount = criteria.length - results.length;
    const overall = overallVerdict(results);
    if (triage) triage = gateTriageWithVerification(triage, overall);
    if (triage) triage = gateTriageWithIsolation(triage, independentModel, strictIsolation);

    const finishedAt = new Date().toISOString();
    const run: RunResult = {
      url,
      issue,
      pr,
      results,
      video,
      modelCalls,
      startedAt,
      finishedAt,
      ...(triage ? { triage } : {}),
      ...(verifyMode ? { mode: verifyMode } : {}),
      ...(failFast ? { stoppedEarly, skippedCount } : {}),
    };

    const specIds = criteria.map((criterion) => criterion.specId).filter((id): id is string => Boolean(id));
    const evidenceInput = {
      outDir: stage,
      specText: text,
      spec: {
        source: specSourceKind({
          specFlag: values.spec,
          fileFlag: values.file,
          format: specFormat,
        }),
        specIds,
        ...(filePath ? { file: repoRelativePath(filePath) ?? filePath } : {}),
        ...(specFormat ? { format: specFormat } : {}),
      },
      contextIsolation: {
        verifierModel,
        ...(builderModel ? { builderModel } : {}),
        inputsExposed: ["url", "criteria", "page"],
        excluded: ["builder-transcript", "builder-notes", "implementation-plan"],
      },
      verdict: {
        overall,
        criteriaCount: results.length,
        passedCount: results.filter((result) => result.verdict === "pass").length,
        ...(triage ? { triage: triage.verdict } : {}),
      },
    };

    // Hash the final verdict.json. It omits manifestSha256 so the digest is not
    // circular. verdict.md displays that digest, so it is written last and is
    // not listed as a hashed artifact.
    await writeVerdictJson(stage, { verdict: overall, proven: overall === "pass", source, run });
    const preliminary = await buildEvidenceManifest({
      ...evidenceInput,
      artifacts: await collectProofArtifacts(stage, results),
    });
    run.provenance = withIsolationFlags(preliminary.summary, strictIsolation, isolationViolation);
    await writeVerdictJson(stage, {
      verdict: overall,
      proven: overall === "pass",
      source,
      run,
      omitManifestDigest: true,
    });
    const rebuilt = await buildEvidenceManifest({
      ...evidenceInput,
      artifacts: await collectProofArtifacts(stage, results),
      generatedAt: preliminary.manifest.generatedAt,
    });
    run.provenance = withIsolationFlags(rebuilt.summary, strictIsolation, isolationViolation);
    await writeEvidenceManifest(stage, rebuilt.manifest);

    const body = formatComment(run);
    await writeFile(path.join(stage, "verdict.md"), body + "\n");

    const passed = results.filter((r) => r.verdict === "pass").length;
    const counts = {
      passedCount: passed,
      criteriaCount: criteria.length,
      stoppedEarly,
      skippedCount,
    };
    const durationMs = durationMsBetween(startedAt, finishedAt);
    const manifestSha256 = rebuilt.summary.manifestSha256;
    if (verifyMode === "sensor") {
      const feedback = buildSensorFeedback({
        overall,
        counts,
        modelCalls,
        durationMs,
        manifestSha256,
        results,
      });
      await writeFile(path.join(stage, "sensor-feedback.json"), JSON.stringify(feedback, null, 2) + "\n");
    }

    return { run, body, counts, durationMs, manifestSha256, git: rebuilt.manifest.git, overall, modelCalls };
  });

  // Recheck now that the destination and its files exist on disk.
  await checkAuxiliaryPaths(outDir, metricsPath, summaryPath);
  const { results, video, finishedAt } = run;
  const { passedCount: passed, stoppedEarly, skippedCount } = counts;
  if (metricsPath) {
    const failedCount = results.filter((result) => result.verdict !== "pass").length;
    try {
      await appendMetricsRecord(
        metricsPath,
        buildMetricsRecord({
          timestamp: finishedAt,
          mode: verifyMode,
          commitSha: git?.commitSha ?? run.provenance?.commitSha,
          branch: git?.branch,
          pr,
          specFormat,
          criteriaCount: criteria.length,
          passedCount: passed,
          failedCount,
          overall,
          stoppedEarly: failFast ? stoppedEarly : undefined,
          triage,
          independentModel,
          isolationViolation,
          modelCalls,
          durationMs,
          manifestSha256,
        }),
      );
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      throw new UsageError(`Could not append metrics record to "${metricsPath}": ${detail}`);
    }
  }

  if (verifyMode === "gate") {
    await appendGitHubStepSummary(
      formatGateSummary({
        overall,
        passedCount: passed,
        criteriaCount: criteria.length,
        triageVerdict: triage?.verdict,
        manifestSha256,
        isolationStatus: isolationStatusLabel({
          builderModel,
          independentModel,
          strictIsolation,
          isolationViolation,
        }),
        stoppedEarly,
        skippedCount,
      }),
      { GITHUB_STEP_SUMMARY: summaryPath && path.resolve(summaryPath) },
    );
  }

  if (jsonOut) {
    const summary = buildVerifyJsonSummary({
      mode: verifyMode,
      overall,
      counts,
      modelCalls,
      durationMs,
      triage,
      provenance: run.provenance,
      manifestSha256,
      results,
    });
    console.log(JSON.stringify(summary, null, 2));
  } else {
    console.log(`\n${overall === "pass" ? "DevDone proven" : "DevDone not proven"}: ${passed}/${results.length} criteria passed (${overall}).`);
    console.log(`Model calls: ${modelCalls}`);
    if (triage) console.log(`Triage: ${triage.verdict}`);
    if (isolationViolation) {
      console.log(
        `Isolation: verifier model "${verifierModel}" matches builder model "${builderModel}"; --strict-isolation prevents auto-approval.`,
      );
    }
    if (stoppedEarly) {
      console.log(`Stopped early: ${skippedCount} criteri${skippedCount === 1 ? "on" : "a"} skipped.`);
    }
    const extra = verifyMode === "sensor" ? ", sensor-feedback.json" : "";
    console.log(
      `Proof: ${path.relative(process.cwd(), outDir) || "."}/ (verdict.md, verdict.json, evidence.json${extra}, screenshots${video ? ", video" : ""})`,
    );
    console.log(`Bundle digest: ${manifestSha256}`);
  }

  if (pr !== undefined) {
    const outcome = await commentOnPr({ pr, repo: values.repo, body, post: values.post });
    if (!jsonOut) {
      console.log(
        outcome.posted
          ? `Posted comment on PR #${pr}${outcome.url ? `: ${outcome.url}` : ""}`
          : `[dry run] Nothing was posted to PR #${pr}. Pass --post to comment.\n\n${body}`,
      );
    }
  }

  if (isolationViolation) return 3;
  if (triage?.verdict === "blocked") return 3;
  return overall === "pass" ? 0 : 3;
}

function withIsolationFlags(
  summary: ProvenanceSummary,
  strictIsolation: boolean,
  isolationViolation: boolean,
): ProvenanceSummary {
  return {
    ...summary,
    ...(strictIsolation ? { strictIsolation: true } : {}),
    ...(isolationViolation ? { isolationViolation: true } : {}),
  };
}

async function writeVerdictJson(
  outDir: string,
  opts: {
    verdict: string;
    proven: boolean;
    source: string;
    run: RunResult;
    omitManifestDigest?: boolean;
  },
): Promise<void> {
  const run = opts.run.provenance && opts.omitManifestDigest
    ? {
        ...opts.run,
        provenance: (({ manifestSha256: _digest, ...rest }) => rest)(opts.run.provenance),
      }
    : opts.run;
  await writeFile(
    path.join(outDir, "verdict.json"),
    JSON.stringify({ verdict: opts.verdict, proven: opts.proven, source: opts.source, ...run }, null, 2) + "\n",
  );
}

function specSourceKind(opts: {
  specFlag?: string;
  fileFlag?: string;
  format?: string;
}): SpecProvenance["source"] {
  if (opts.specFlag && opts.format === "spec-kit") return "spec-kit";
  if (opts.specFlag || opts.fileFlag) return "file";
  return "issue";
}

async function runVerifyBundleCommand(opts: {
  dir?: string;
  extra?: string;
  commit?: string;
  specPath?: string;
  digest?: string;
  json: boolean;
}): Promise<number> {
  if (!opts.dir) throw new UsageError("verify-bundle needs a directory: devdone verify-bundle <dir>.");
  if (opts.extra) throw new UsageError(`Unexpected argument: ${opts.extra}`);
  if (opts.commit !== undefined) {
    const commit = opts.commit.trim();
    if (commit.length < 7 || !/^[0-9a-f]+$/i.test(commit)) {
      throw new UsageError(`--commit must be a hex SHA or prefix of at least 7 characters, got "${opts.commit}".`);
    }
  }
  if (opts.specPath !== undefined && !opts.specPath) {
    throw new UsageError("--spec needs a path.");
  }
  if (opts.digest !== undefined) {
    const digest = opts.digest.trim();
    if (!isSha256Hex(digest.toLowerCase())) {
      throw new UsageError(`--digest must be a 64-character hex SHA-256 string, got "${opts.digest}".`);
    }
  }
  if (opts.specPath) {
    try {
      await access(opts.specPath);
    } catch {
      throw new UsageError(`Could not read --spec path "${opts.specPath}".`);
    }
  }
  try {
    const result = await verifyEvidenceBundle(opts.dir, {
      expectedCommit: opts.commit,
      expectedSpecPath: opts.specPath,
      expectedDigest: opts.digest,
    });
    if (opts.json) console.log(JSON.stringify(result, null, 2));
    else console.log(formatEvidenceSummary(result, opts.dir));
    return result.ok ? 0 : 3;
  } catch (err) {
    if (err instanceof BundleUsageError) throw new UsageError(err.message);
    throw err;
  }
}

async function runMetricsCommand(opts: {
  target?: string;
  extra?: string;
  since?: string;
  mode?: string;
  json: boolean;
  unsupported: string[];
}): Promise<number> {
  if (!opts.target) {
    throw new UsageError("metrics needs a JSONL file or proof directory: devdone metrics <jsonl-or-dir>.");
  }
  if (opts.extra) throw new UsageError(`Unexpected argument: ${opts.extra}`);
  if (opts.unsupported.length > 0) {
    throw new UsageError(`${opts.unsupported[0]} is not valid with metrics.`);
  }
  try {
    const since = opts.since;
    parseSince(since);
    const mode = parseMetricsMode(opts.mode);
    const records = await loadMetricsRecords(opts.target);
    const summary = aggregateMetrics(records, { since, mode });
    if (opts.json) console.log(JSON.stringify(summary, null, 2));
    else process.stdout.write(formatMetricsReport(summary));
    return 0;
  } catch (err) {
    if (err instanceof MetricsUsageError) throw new UsageError(err.message);
    throw err;
  }
}

function metricsFileFrom(flag: string | undefined): string | undefined {
  const fromFlag = flag?.trim();
  if (fromFlag) return fromFlag;
  const fromEnv = process.env.DEVDONE_METRICS_FILE?.trim();
  return fromEnv || undefined;
}

const METRICS_ALLOWED_OPTIONS = new Set(["since", "mode", "json", "help", "version"]);

function unsupportedMetricsFlags(
  tokens: { kind: string; name?: string; rawName?: string }[],
): string[] {
  const unsupported: string[] = [];
  for (const token of tokens) {
    if (token.kind !== "option" || !token.name) continue;
    if (METRICS_ALLOWED_OPTIONS.has(token.name)) continue;
    unsupported.push(token.rawName ?? `--${token.name}`);
  }
  return unsupported;
}

async function runTriageCommand(opts: {
  pr?: number;
  base?: string;
  repo?: string;
  policyPath?: string;
  specPath?: string;
  filePath?: string;
  json: boolean;
}): Promise<number> {
  if (opts.pr !== undefined && opts.base) {
    throw new UsageError("Use either --pr or --base, not both.");
  }
  if (opts.pr === undefined && !opts.base) {
    throw new UsageError("triage needs --pr <n> or --base <ref>.");
  }
  if (opts.repo && opts.pr === undefined) {
    throw new UsageError("--repo is only valid with --pr.");
  }
  try {
    const result = await runTriage({
      pr: opts.pr,
      base: opts.base,
      repo: opts.repo,
      policyPath: opts.policyPath,
      specPath: opts.specPath,
      filePath: opts.filePath,
    });
    if (opts.json) console.log(JSON.stringify(result, null, 2));
    else console.log(formatTriageSummary(result));
    return result.verdict === "blocked" ? 3 : 0;
  } catch (err) {
    if (err instanceof PolicyError || err instanceof DiffError) {
      throw new UsageError((err as Error).message);
    }
    throw err;
  }
}

function parseWithFormat(text: string, format: string, filePath?: string): Criterion[] {
  try {
    return defaultRegistry.parse({ text, filePath }, format);
  } catch (err) {
    throw new UsageError((err as Error).message);
  }
}

function printParsedCriteria(criteria: Criterion[], source: string, format: string) {
  console.log(`Parsed ${criteria.length} ${criteria.length === 1 ? "criterion" : "criteria"} from ${source} (format: ${format})`);
  for (const criterion of criteria) {
    const spec = criterion.specId ? ` ${criterion.specId}` : "";
    const sourceFormat = criterion.sourceFormat ?? format;
    console.log(`\n${criterion.index}.${spec} [${sourceFormat}]`);
    if (criterion.specId) console.log(`  specId: ${criterion.specId}`);
    console.log(`  sourceFormat: ${sourceFormat}`);
    if (criterion.sourceFile) console.log(`  sourceFile: ${criterion.sourceFile}`);
    for (const step of criterion.steps) {
      console.log(`  ${step.clause}: ${step.text}`);
    }
  }
}

function validateVerifyTriageFlags(base: string | undefined, policy: string | undefined): void {
  if (base !== undefined && (!base || base.startsWith("-"))) {
    throw new UsageError(`Invalid --base ref "${base}".`);
  }
  if (policy !== undefined && !policy) {
    throw new UsageError("--policy needs a path.");
  }
}

/** Prefer a repo-relative path so spec-tampering globs match the git diff. */
function repoRelativePath(filePath: string | undefined): string | undefined {
  if (!filePath) return undefined;
  const resolved = path.resolve(filePath);
  const relative = path.relative(process.cwd(), resolved);
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) return filePath;
  return relative.split(path.sep).join("/");
}

function delayOpt(value: string | undefined): number {
  const n = Number(value ?? "0");
  if (!Number.isInteger(n) || n < 0) throw new UsageError(`--delay must be a whole number of milliseconds, got "${value}".`);
  return n;
}

function numberOpt(v: string | undefined, name: string): number | undefined {
  if (v === undefined) return undefined;
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) throw new UsageError(`${name} must be a positive whole number, got "${v}".`);
  return n;
}

/** Accept http(s)/file URLs as-is; treat anything else as a local file path. */
function toAppUrl(u: string): string {
  if (/^(https?|file):\/\//i.test(u)) return u;
  return pathToFileURL(path.resolve(u)).href;
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (err: Error) => {
    console.error(`devdone: ${err.message}`);
    if (err instanceof UsageError) console.error('Run "devdone --help" for usage.');
    process.exit(1);
  },
);
