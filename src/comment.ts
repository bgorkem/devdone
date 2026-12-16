import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);

export interface CommentOptions {
  pr: number;
  repo?: string;
  body: string;
  /** Posting only happens when this is true. Default: dry run. */
  post?: boolean;
}

export interface CommentOutcome {
  posted: boolean;
  body: string;
  url?: string;
}

/**
 * Comment on a pull request. DRY RUN BY DEFAULT: unless `post` is true, this
 * only returns the comment body and never calls GitHub.
 */
export async function commentOnPr(opts: CommentOptions): Promise<CommentOutcome> {
  if (!opts.post) {
    return { posted: false, body: opts.body };
  }
  const args = ["pr", "comment", String(opts.pr), "--body", opts.body];
  if (opts.repo) args.push("--repo", opts.repo);
  const { stdout } = await run("gh", args);
  return { posted: true, body: opts.body, url: stdout.trim() || undefined };
}
