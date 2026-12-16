#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { parseCriteria } from "./parse-criteria.js";
import { readIssueBody, linkedIssueForPr } from "./github.js";
import { stubMapper } from "./mapper.js";
import { startProofSession } from "./capture.js";
import { formatComment } from "./report.js";
import { commentOnPr } from "./comment.js";
import type { CriterionResult, RunResult } from "./types.js";
import { overallVerdict } from "./types.js";

const HELP = `devdone — prove a PR meets its acceptance criteria

Usage:
  devdone parse (--file <criteria.md> | --issue <n>) [--repo owner/name]
      Print the Given/When/Then criteria found in a file or GitHub issue.

  devdone verify (--file <criteria.md> | --issue <n> | --pr <n>) --url <app-url>
                 [--repo owner/name] [--video] [--out .devdone/proof] [--post]
      Open the app in headless Chromium, run each criterion, save screenshots
      (and a video with --video), and print the PR comment.
      Commenting is a DRY RUN unless --post is given, and needs --pr.

  devdone --help

Nothing is ever posted to GitHub unless you pass --post.
`;

async function main(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      file: { type: "string" },
      issue: { type: "string" },
      pr: { type: "string" },
      repo: { type: "string" },
      url: { type: "string" },
      out: { type: "string", default: ".devdone/proof" },
      video: { type: "boolean", default: false },
      post: { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
  });

  const command = positionals[0];
  if (values.help || !command) {
    console.log(HELP);
    return values.help ? 0 : 1;
  }

  const pr = values.pr ? Number(values.pr) : undefined;
  let issue = values.issue ? Number(values.issue) : undefined;

  async function loadCriteriaText(): Promise<string> {
    if (values.file) return readFile(values.file, "utf8");
    if (issue === undefined && pr !== undefined) {
      issue = await linkedIssueForPr(pr, values.repo);
      if (issue === undefined) throw new Error(`Could not find an issue linked from PR #${pr}; pass --issue.`);
    }
    if (issue === undefined) throw new Error("Pass --file, --issue or --pr.");
    return readIssueBody(issue, values.repo);
  }

  if (command === "parse") {
    const criteria = parseCriteria(await loadCriteriaText());
    console.log(JSON.stringify(criteria, null, 2));
    return criteria.length ? 0 : 2;
  }

  if (command === "verify") {
    if (!values.url) throw new Error("verify needs --url <app-url> (the running app to check).");
    if (values.post && pr === undefined) throw new Error("--post needs --pr <n>.");
    const criteria = parseCriteria(await loadCriteriaText());
    if (criteria.length === 0) throw new Error("No Given/When/Then criteria found.");

    const startedAt = new Date().toISOString();
    const session = await startProofSession({ outDir: values.out!, video: values.video! });
    const results: CriterionResult[] = [];
    try {
      await session.page.goto(values.url, { waitUntil: "load" });
      for (const c of criteria) {
        let result: CriterionResult;
        try {
          result = await stubMapper.run(session.page, c);
        } catch (err) {
          result = { criterion: c, verdict: "error", detail: (err as Error).message };
        }
        result.screenshot = await session.screenshot(`criterion-${c.index}`);
        results.push(result);
      }
    } finally {
      var closed = await session.close();
    }

    const runResult: RunResult = {
      url: values.url,
      issue,
      pr,
      results,
      video: closed.video,
      startedAt,
      finishedAt: new Date().toISOString(),
    };
    const body = formatComment(runResult);
    console.log(body);

    if (pr !== undefined) {
      const outcome = await commentOnPr({ pr, repo: values.repo, body, post: values.post });
      console.log(
        outcome.posted
          ? `\nPosted comment on PR #${pr}${outcome.url ? `: ${outcome.url}` : ""}`
          : `\n[dry run] Nothing was posted to PR #${pr}. Re-run with --post to comment.`,
      );
    }

    const verdict = overallVerdict(results);
    return verdict === "pass" ? 0 : 3;
  }

  console.error(`Unknown command: ${command}\n`);
  console.log(HELP);
  return 1;
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (err: Error) => {
    console.error(`devdone: ${err.message}`);
    process.exit(1);
  },
);
