import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);

/**
 * Read a GitHub issue body with the `gh` CLI (uses the user's existing gh login).
 * `repo` is "owner/name"; when omitted, gh uses the repo of the current directory.
 */
export async function readIssueBody(issue: number, repo?: string): Promise<string> {
  const args = ["issue", "view", String(issue), "--json", "body", "--jq", ".body"];
  if (repo) args.push("--repo", repo);
  const { stdout } = await run("gh", args, { maxBuffer: 10 * 1024 * 1024 });
  return stdout;
}

/**
 * Read a GitHub pull-request diff with the `gh` CLI (`gh pr diff`).
 * `repo` is "owner/name"; when omitted, gh uses the repo of the current directory.
 */
export async function readPrDiff(pr: number, repo?: string): Promise<string> {
  const args = ["pr", "diff", String(pr)];
  if (repo) args.push("--repo", repo);
  const { stdout } = await run("gh", args, { maxBuffer: 20 * 1024 * 1024 });
  return stdout;
}

/** Find the issue a PR closes, from the PR body ("Closes #3") — best effort. */
export async function linkedIssueForPr(pr: number, repo?: string): Promise<number | undefined> {
  const args = ["pr", "view", String(pr), "--json", "body,closingIssuesReferences"];
  if (repo) args.push("--repo", repo);
  const { stdout } = await run("gh", args, { maxBuffer: 10 * 1024 * 1024 });
  const data = JSON.parse(stdout) as {
    body?: string;
    closingIssuesReferences?: { number: number }[];
  };
  const linked = data.closingIssuesReferences?.[0]?.number;
  if (linked) return linked;
  const m = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s+#(\d+)/i.exec(data.body ?? "");
  return m ? Number(m[1]) : undefined;
}
