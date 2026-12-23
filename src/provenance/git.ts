import { execFileSync } from "node:child_process";
import type { GitProvenance } from "../types.js";

/**
 * Read commit, branch, and dirty state from `cwd` (default: process cwd).
 * Returns `undefined` when `git` is missing or the directory is not a repo.
 * Never throws for non-git directories.
 */
export function readGitProvenance(cwd?: string): GitProvenance | undefined {
  const dir = cwd ?? process.cwd();
  const commitSha = gitOutput(["rev-parse", "HEAD"], dir);
  if (!commitSha) return undefined;

  const abbrev = gitOutput(["rev-parse", "--abbrev-ref", "HEAD"], dir);
  const branch = abbrev && abbrev !== "HEAD" ? abbrev : undefined;

  const porcelain = gitOutput(["status", "--porcelain"], dir, { trim: false });
  if (porcelain === undefined) return undefined;

  return {
    commitSha,
    ...(branch ? { branch } : {}),
    dirty: porcelain.length > 0,
  };
}

function gitOutput(
  args: string[],
  cwd: string,
  opts: { trim?: boolean } = {},
): string | undefined {
  try {
    const stdout = execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 10_000,
    });
    return opts.trim === false ? stdout : stdout.trim();
  } catch {
    return undefined;
  }
}
