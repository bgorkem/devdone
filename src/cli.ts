#!/usr/bin/env node
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { parseCriteria } from "./parse-criteria.js";
import { readIssueBody, linkedIssueForPr } from "./github.js";
import { agentMapper } from "./agent.js";
import { loadCache } from "./cache.js";
import { budgetFromEnv, modelFromEnv, Budget } from "./model.js";
import { startProofSession } from "./capture.js";
import { hideOverlay } from "./overlay.js";
import { formatComment } from "./report.js";
import { commentOnPr } from "./comment.js";
import type { CriterionResult, RunResult } from "./types.js";
import { overallVerdict } from "./types.js";

const VERSION = "0.1.0";

const HELP = `devdone ${VERSION} — prove a PR meets its acceptance criteria

Usage:
  devdone parse  --file <criteria.md> | --issue <n> [--repo <owner/name>]
  devdone verify (--file <criteria.md> | --issue <n> | --pr <n>) --url <app>
                 [--out <dir>] [--video] [--headed] [--delay <ms>] [--cache <file>]
                 [--repo <owner/name>] [--pr <n>] [--post]
  devdone --help | --version

Commands:
  parse     Print the Given/When/Then criteria found in the source, as JSON.
  verify    Open the app in Chromium, check each criterion, save a screenshot
            per criterion (and a video with --video), write verdict.md and
            verdict.json to the output dir, and print the PR comment.

Criteria source (pick one):
  -f, --file <path>    Markdown/text file with Given/When/Then lines.
      --issue <n>      GitHub issue number; its body is read with the gh CLI.
      --pr <n>         Pull request number. For the criteria, the issue the PR
                       closes is used (unless --file or --issue is given).
                       Also the PR that the comment goes to.

Target:
  -u, --url <app>      URL of the running app, or a path to a local .html file.

Output:
  -o, --out <dir>      Where proof is saved. Default: .devdone/proof
      --video          Also record a video of the run (run.webm).
      --headed         Show the browser window (default: headless).
      --delay <ms>     Pause this many milliseconds between steps and criteria,
                       so a headed or recorded run is easy to follow. Default: 0.
      --cache <file>   Control and scenario cache. Default: .devdone/cache.json.
                       A scenario hit replays the saved action and does not call
                       the model. Control hints are revalidated on the live page.
                       Then is always checked from the source clause.

Model (optional; the key is never printed):
  DEVDONE_MODEL_API_KEY        Secret for an OpenAI-compatible chat API.
  DEVDONE_MODEL_BASE_URL       Default https://api.openai.com/v1.
  DEVDONE_MODEL                Default gpt-4o-mini.
  DEVDONE_MODEL_BUDGET_TOKENS  Default 8000. Further steps fall back to rules.

GitHub:
      --repo <owner/name>  Repository for --issue/--pr. Default: current repo.
      --post           Actually post the comment to --pr. Without it, commenting
                       is a DRY RUN: the comment is printed and saved only.

Exit codes:
  0  every criterion passed ("DevDone proven")
  1  usage or runtime error
  2  no Given/When/Then criteria found
  3  not proven (a criterion failed, errored, or could not be mapped)
`;

class UsageError extends Error {}

async function main(argv: string[]): Promise<number> {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        file: { type: "string", short: "f" },
        issue: { type: "string" },
        pr: { type: "string" },
        repo: { type: "string" },
        url: { type: "string", short: "u" },
        out: { type: "string", short: "o", default: ".devdone/proof" },
        video: { type: "boolean", default: false },
        headed: { type: "boolean", default: false },
        delay: { type: "string", default: "0" },
        cache: { type: "string" },
        post: { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
        version: { type: "boolean", short: "v", default: false },
      },
    });
  } catch (err) {
    throw new UsageError((err as Error).message);
  }
  const { values, positionals } = parsed;

  if (values.version) {
    console.log(VERSION);
    return 0;
  }
  const command = positionals[0];
  if (values.help || !command) {
    console.log(HELP);
    return values.help ? 0 : 1;
  }
  if (positionals.length > 1) throw new UsageError(`Unexpected argument: ${positionals[1]}`);
  if (command !== "parse" && command !== "verify") throw new UsageError(`Unknown command: ${command}`);

  const pr = numberOpt(values.pr, "--pr");
  let issue = numberOpt(values.issue, "--issue");
  if (values.file && values.issue) throw new UsageError("Use either --file or --issue, not both.");

  async function loadCriteriaText(): Promise<{ text: string; source: string }> {
    if (values.file) return { text: await readFile(values.file, "utf8"), source: values.file };
    if (issue === undefined && pr !== undefined) {
      issue = await linkedIssueForPr(pr, values.repo);
      if (issue === undefined) throw new UsageError(`Could not find an issue linked from PR #${pr}; pass --issue or --file.`);
    }
    if (issue === undefined) throw new UsageError("Pass a criteria source: --file <path>, --issue <n> or --pr <n>.");
    return { text: await readIssueBody(issue, values.repo), source: `issue #${issue}` };
  }

  if (command === "parse") {
    const { text } = await loadCriteriaText();
    const criteria = parseCriteria(text);
    console.log(JSON.stringify(criteria, null, 2));
    return criteria.length ? 0 : 2;
  }

  // verify
  if (!values.url) throw new UsageError("verify needs --url <app> (a URL, or a path to a local .html file).");
  if (values.post && pr === undefined) throw new UsageError("--post needs --pr <n>.");
  const url = toAppUrl(values.url);
  const { text, source } = await loadCriteriaText();
  const criteria = parseCriteria(text);
  if (criteria.length === 0) {
    console.error(`devdone: no Given/When/Then criteria found in ${source}.`);
    return 2;
  }

  const delayMs = delayOpt(values.delay);
  const outDir = path.resolve(values.out!);
  const cachePath = path.resolve(values.cache ?? ".devdone/cache.json");
  const cache = await loadCache(cachePath);
  const model = modelFromEnv();
  const budget = new Budget(budgetFromEnv());
  const startedAt = new Date().toISOString();
  const session = await startProofSession({ outDir, video: values.video!, headed: values.headed! });
  const results: CriterionResult[] = [];
  let video: string | undefined;
  let modelCalls = 0;
  try {
    for (const c of criteria) {
      const opened = await session.openPage();
      let result: CriterionResult;
      try {
        result = await agentMapper.run(opened.page, { url, delayMs, model, budget, cache, cachePath }, c);
      } catch (err) {
        result = { criterion: c, steps:c.steps.map(s => ({...s, status:"blocked"})),
          verdict: "error", detail: (err as Error).message.split("\n")[0] };
      }
      modelCalls += result.modelCalls ?? 0;
      result.screenshot = path.relative(process.cwd(), await session.screenshot(opened.page, `criterion-${c.index}-${result.verdict}`));
      results.push(result);
      if (delayMs > 0) await opened.page.waitForTimeout(delayMs);
      const mark = { pass: "✅ pass", fail: "❌ fail", unmapped: "⚪️ unmapped", error: "⚠️ error" }[result.verdict];
      console.error(`${mark.padEnd(8)} ${c.index}. ${c.raw}${result.detail ? `\n         -> ${result.detail}` : ""}`);
      await hideOverlay(opened.page);
      const closed = await opened.close();
      if (closed.video && !video) video = path.relative(process.cwd(), closed.video);
    }
  } finally {
    await session.close();
  }

  const run: RunResult = { url, issue, pr, results, video, modelCalls, startedAt, finishedAt: new Date().toISOString() };
  const overall = overallVerdict(results);
  const body = formatComment(run);
  await mkdir(outDir, { recursive: true });
  await writeFile(path.join(outDir, "verdict.md"), body + "\n");
  await writeFile(
    path.join(outDir, "verdict.json"),
    JSON.stringify({ verdict: overall, proven: overall === "pass", source, ...run }, null, 2) + "\n",
  );
  try {
    await copyFile(cachePath, path.join(outDir, "cache.json"));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
  }

  const passed = results.filter((r) => r.verdict === "pass").length;
  console.log(`\n${overall === "pass" ? "DevDone proven" : "DevDone not proven"}: ${passed}/${results.length} criteria passed (${overall}).`);
  console.log(`Model calls: ${modelCalls}`);
  console.log(`Proof: ${path.relative(process.cwd(), outDir) || "."}/ (verdict.md, verdict.json, screenshots${video ? ", video" : ""})`);

  if (pr !== undefined) {
    const outcome = await commentOnPr({ pr, repo: values.repo, body, post: values.post });
    console.log(
      outcome.posted
        ? `Posted comment on PR #${pr}${outcome.url ? `: ${outcome.url}` : ""}`
        : `[dry run] Nothing was posted to PR #${pr}. Pass --post to comment.\n\n${body}`,
    );
  }

  return overall === "pass" ? 0 : 3;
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
    if (err instanceof UsageError) console.error("Run \"devdone --help\" for usage.");
    process.exit(1);
  },
);
