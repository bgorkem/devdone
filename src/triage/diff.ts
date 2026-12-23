import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { normalizeRepoPath } from "./policy.js";

const run = promisify(execFile);

export type FileChangeKind = "added" | "deleted" | "modified" | "renamed" | "copied";

export interface FileDiff {
  path: string;
  oldPath?: string;
  kind: FileChangeKind;
  binary: boolean;
  addedLines: string[];
  removedLines: string[];
}

export class DiffError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DiffError";
  }
}

/** Parse a unified git diff into per-file paths and added/removed lines. */
export function parseUnifiedDiff(diff: string): FileDiff[] {
  const files: FileDiff[] = [];
  let current: FileDiff | undefined;
  let inHunk = false;

  const flush = () => {
    if (!current) return;
    current.path = normalizeRepoPath(current.path || current.oldPath || "");
    if (current.oldPath) current.oldPath = normalizeRepoPath(current.oldPath);
    if (current.path) files.push(current);
    current = undefined;
    inHunk = false;
  };

  for (const rawLine of diff.split(/\r?\n/)) {
    if (rawLine.startsWith("diff --git ")) {
      flush();
      const paths = parseDiffGitLine(rawLine);
      current = {
        path: paths.newPath || paths.oldPath,
        oldPath: paths.oldPath && paths.oldPath !== paths.newPath ? paths.oldPath : undefined,
        kind: "modified",
        binary: false,
        addedLines: [],
        removedLines: [],
      };
      continue;
    }
    if (!current) continue;

    if (rawLine.startsWith("@@")) {
      inHunk = true;
      continue;
    }
    if (rawLine.startsWith("rename from ")) {
      current.oldPath = unquoteGitPath(rawLine.slice("rename from ".length));
      current.kind = "renamed";
      continue;
    }
    if (rawLine.startsWith("rename to ")) {
      current.path = unquoteGitPath(rawLine.slice("rename to ".length));
      current.kind = "renamed";
      continue;
    }
    if (rawLine.startsWith("copy from ")) {
      current.oldPath = unquoteGitPath(rawLine.slice("copy from ".length));
      current.kind = "copied";
      continue;
    }
    if (rawLine.startsWith("copy to ")) {
      current.path = unquoteGitPath(rawLine.slice("copy to ".length));
      current.kind = "copied";
      continue;
    }
    if (rawLine.startsWith("deleted file mode")) {
      current.kind = "deleted";
      continue;
    }
    if (rawLine.startsWith("new file mode")) {
      current.kind = "added";
      continue;
    }
    if (rawLine.startsWith("Binary files ") || rawLine.startsWith("GIT binary patch")) {
      current.binary = true;
      inHunk = false;
      continue;
    }
    if (rawLine.startsWith("--- ")) {
      const oldPath = parseSidePath(rawLine.slice(4));
      if (oldPath === "/dev/null") current.kind = "added";
      else if (oldPath) current.oldPath = current.oldPath ?? oldPath;
      continue;
    }
    if (rawLine.startsWith("+++ ")) {
      const newPath = parseSidePath(rawLine.slice(4));
      if (newPath === "/dev/null") {
        current.kind = "deleted";
        if (current.oldPath) current.path = current.oldPath;
      } else if (newPath) {
        current.path = newPath;
      }
      continue;
    }
    if (!inHunk) continue;
    if (rawLine.startsWith("+")) current.addedLines.push(rawLine.slice(1));
    else if (rawLine.startsWith("-")) current.removedLines.push(rawLine.slice(1));
  }
  flush();
  return files;
}

/** Paths that should be matched against policy, including rename sources. */
export function changedPaths(files: FileDiff[]): string[] {
  const paths: string[] = [];
  for (const file of files) {
    if (file.oldPath && file.oldPath !== file.path) paths.push(file.oldPath);
    if (file.path) paths.push(file.path);
  }
  return [...new Set(paths)];
}

/** Read `git diff <base>...HEAD` without a shell. */
export async function readLocalDiff(base: string, cwd = process.cwd()): Promise<string> {
  if (!base || base.startsWith("-")) {
    throw new DiffError(`Invalid --base ref "${base}".`);
  }
  try {
    const { stdout } = await run("git", ["diff", `${base}...HEAD`], {
      cwd,
      maxBuffer: 20 * 1024 * 1024,
    });
    return stdout;
  } catch (err) {
    const detail = err instanceof Error ? err.message.split("\n")[0] : String(err);
    throw new DiffError(`Could not read git diff ${base}...HEAD: ${detail}`);
  }
}

function parseDiffGitLine(line: string): { oldPath: string; newPath: string } {
  const rest = line.slice("diff --git ".length).trim();
  const tokens = tokenizeGitPaths(rest);
  const oldPath = stripDiffPrefix(tokens[0] ?? "");
  const newPath = stripDiffPrefix(tokens[1] ?? tokens[0] ?? "");
  return { oldPath, newPath };
}

function tokenizeGitPaths(input: string): string[] {
  const tokens: string[] = [];
  let i = 0;
  while (i < input.length) {
    while (input[i] === " ") i++;
    if (i >= input.length) break;
    if (input[i] === '"') {
      let j = i + 1;
      while (j < input.length) {
        if (input[j] === "\\") {
          j += 2;
          continue;
        }
        if (input[j] === '"') break;
        j++;
      }
      tokens.push(unquoteGitPath(input.slice(i, Math.min(j + 1, input.length))));
      i = j + 1;
      continue;
    }
    let j = i;
    while (j < input.length && input[j] !== " ") j++;
    tokens.push(input.slice(i, j));
    i = j;
  }
  return tokens;
}

function parseSidePath(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed === "/dev/null") return "/dev/null";
  const unquoted = unquoteGitPath(trimmed.split("\t")[0] ?? trimmed);
  return stripDiffPrefix(unquoted);
}

function unquoteGitPath(raw: string): string {
  const value = raw.trim();
  if (!(value.startsWith('"') && value.endsWith('"'))) return value;
  return decodeGitQuoted(value.slice(1, -1));
}

/** Decode Git's C-style quoted paths, including octal UTF-8 bytes. */
function decodeGitQuoted(inner: string): string {
  const bytes: number[] = [];
  for (let i = 0; i < inner.length; i++) {
    const c = inner[i]!;
    if (c !== "\\") {
      bytes.push(...Buffer.from(c, "utf8"));
      continue;
    }
    const next = inner[i + 1];
    if (next === undefined) {
      bytes.push(0x5c);
      break;
    }
    if (next >= "0" && next <= "7") {
      let octal = next;
      let consumed = 1;
      while (consumed < 3) {
        const digit = inner[i + 1 + consumed];
        if (digit === undefined || digit < "0" || digit > "7") break;
        octal += digit;
        consumed++;
      }
      bytes.push(Number.parseInt(octal, 8));
      i += consumed;
      continue;
    }
    const escaped: Record<string, number> = {
      a: 0x07,
      b: 0x08,
      t: 0x09,
      n: 0x0a,
      v: 0x0b,
      f: 0x0c,
      r: 0x0d,
      '"': 0x22,
      "\\": 0x5c,
    };
    bytes.push(escaped[next] ?? next.charCodeAt(0));
    i++;
  }
  return Buffer.from(bytes).toString("utf8");
}

function stripDiffPrefix(filePath: string): string {
  if (filePath === "/dev/null") return filePath;
  if (filePath.startsWith("a/") || filePath.startsWith("b/")) return filePath.slice(2);
  return filePath;
}
