import { execFile } from "node:child_process";
import { lstat, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { Stop } from "./model.js";

const maxBytes = 64 * 1024;
const issuePattern = /^(?:#([1-9]\d{0,9})|https:\/\/github\.com\/([A-Za-z0-9-]+\/[A-Za-z0-9_.-]+)\/issues\/([1-9]\d{0,9}))$/;
const invalid = "Use one same-repository public GitHub issue or a Markdown file under specs/.";

/** Preserve the original bytes for hashing. No Markdown, HTML or shell evaluation occurs here. */
function specification(bytes: Buffer, origin: string) {
  if (bytes.length > maxBytes) throw new Stop("Specification exceeds 64 KiB");
  let spec;
  try { spec = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes); }
  catch { throw new Stop("Expected a UTF-8 specification"); }
  if (!spec.trim() || spec.includes("\0")) throw new Stop("Empty or invalid specification");
  return { spec, bytes, origin };
}

/** A PR may select only ordinary Markdown files below specs/. Check every path component. */
async function local(file: string, fromPR = false) {
  try {
    if (fromPR) {
      if (!/^specs\/(?:[\w-]+\/)*[\w-][\w.-]*\.md$/.test(file)) throw new Stop(invalid);
      let parent = "";
      for (const part of file.split("/").slice(0, -1)) {
        parent += (parent ? "/" : "") + part;
        if (!(await lstat(parent)).isDirectory()) throw new Stop("Unsafe specification directory");
      }
    }
    const info = await lstat(file);
    if (!info.isFile() || info.size > maxBytes || (fromPR && info.nlink !== 1))
      throw new Stop("Expected a regular specification file up to 64 KiB");
    return specification(await readFile(file), file);
  } catch (error) {
    if (error instanceof Stop) throw error;
    throw new Stop("Cannot read specification. Supply --spec, a PR requirement or requirements.md.");
  }
}

/** Collect only deliberate declarations. Ignore examples in fenced code and unrelated PR prose. */
function references(body: string) {
  const refs: string[] = [], closes: string[] = [], criteria: string[] = [];
  let section = "", fence = "", inline = false;
  for (const line of body.split(/\r?\n/)) {
    const text = line.trim();
    if (fence) {
      if (section === "acceptance criteria") criteria.push(line);
      if (text.startsWith(fence) && [...text].every(c => c === fence[0])) fence = "";
      continue;
    }
    const marker = text.match(/^`{3,}|^~{3,}/)?.[0];
    if (marker) {
      if (section === "acceptance criteria") criteria.push(line);
      fence = marker;
      continue;
    }
    const heading = text.match(/^#{1,6}\s+(.+)$/);
    if (heading) {
      section = heading[1]!.toLowerCase();
      if (section === "requirements") refs.push("");
      if (section === "acceptance criteria") inline = true;
      continue;
    }
    if (section === "requirements") {
      if (text) {
        if (refs.at(-1)) throw new Stop("Specify exactly one reference in the Requirements section.");
        refs[refs.length - 1] = text;
      }
    } else if (section === "acceptance criteria") criteria.push(line);
    else {
      const declaration = text.match(/^requirements:\s*(.*)$/i);
      const closing = text.match(/^(?:close[sd]?|fix(?:es|ed)?|resolve[sd]?)\s+(.+)$/i);
      if (declaration) refs.push(declaration[1]!);
      else if (closing && /^(?:#|https?:|[\w.-]+\/)/i.test(closing[1]!)) closes.push(closing[1]!);
    }
  }
  const selected = refs.length ? refs : closes;
  if (selected.length > 1) throw new Stop("Ambiguous PR requirements. Specify one Requirements reference.");
  return { reference: selected[0], inline: inline ? criteria.join("\n") : undefined };
}

/** Only validated identifiers cross into the network process. Never inherit CI environment variables. */
async function readIssue(repo: string, number: string) {
  const script = fileURLToPath(new URL("./issue-reader.js", import.meta.url));
  const { stdout } = await promisify(execFile)(process.execPath, [script, repo, number],
    { env: {}, timeout: 15000, maxBuffer: 512 * 1024 }).catch(() => {
      throw new Stop("Public GitHub issue lookup failed. Check access or supply --spec.");
    });
  return specification(Buffer.from(stdout), "https://github.com/" + repo + "/issues/" + number);
}

/**
 * Select one source before browser or model activity. In a PR, prefer a Requirements
 * reference, then a closing issue reference, then inline acceptance criteria.
 * Only an absent source permits the working-directory requirements.md fallback.
 *
 * @param file Trusted --spec path. If provided, skip GitHub detection entirely.
 * @param env Actions event name, repository and event-file path. No credentials
 *   are passed to the public issue reader.
 * @returns UTF-8 spec text, its original bytes for hashing, and a displayable
 *   origin identifying the file, public issue URL or inline PR section.
 * @throws Stop for invalid PR context, ambiguous or unsafe references, failed
 *   reads, or empty, malformed or oversized text. Never retry another source.
 */
export async function resolveRequirements(file: string | undefined, env: NodeJS.ProcessEnv) {
  if (file !== undefined) return local(file);
  if (env.GITHUB_EVENT_NAME !== "pull_request") return local("requirements.md");
  const repo = env.GITHUB_REPOSITORY;
  if (!repo || !/^[A-Za-z0-9-]+\/[A-Za-z0-9_-][A-Za-z0-9_.-]*$/.test(repo) || !env.GITHUB_EVENT_PATH)
    throw new Stop("Missing GitHub pull request context");
  let pr;
  try { pr = JSON.parse(await readFile(env.GITHUB_EVENT_PATH, "utf8")).pull_request; }
  catch { throw new Stop("Cannot read GitHub pull request event"); }
  if (pr?.base?.repo?.full_name !== repo || pr?.head?.repo?.full_name !== repo ||
      !Number.isSafeInteger(pr.number) || (pr.body !== null && typeof pr.body !== "string"))
    throw new Stop("Expected a same-repository pull request");
  const { reference, inline } = references(pr.body ?? "");
  if (reference !== undefined) {
    const target = reference.match(/^\[[^\]\n]+\]\(([^()\s]+)\)$/)?.[1] ?? reference;
    if (target.startsWith("specs/")) return local(target, true);
    const issue = target.match(issuePattern);
    if (!issue || (issue[2] && issue[2].toLowerCase() !== repo.toLowerCase())) throw new Stop(invalid);
    return readIssue(repo, issue[1] ?? issue[3]!);
  }
  if (inline !== undefined) return specification(Buffer.from(inline), repo + "#" + pr.number + " acceptance criteria");
  return local("requirements.md");
}
