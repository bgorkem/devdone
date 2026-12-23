import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import type { TriageVerdict } from "../types.js";

export interface TriagePolicy {
  specPaths: string[];
  testPaths: string[];
  highRiskPaths: string[];
  autoApprovePaths: string[];
  blockPaths: string[];
  defaultVerdict: TriageVerdict;
}

export const DEFAULT_POLICY_PATH = ".devdone/policy.json";

export const DEFAULT_POLICY: TriagePolicy = {
  specPaths: ["**/spec.md", "**/requirements.md", "**/criteria*.md", "specs/**"],
  testPaths: ["test/**", "tests/**", "**/__tests__/**", "**/*.test.*", "**/*.spec.*"],
  highRiskPaths: [
    "**/auth/**",
    "**/security/**",
    "**/billing/**",
    "**/payment*",
    "**/migrations/**",
    "**/*.sql",
    ".github/workflows/**",
    "**/package.json",
  ],
  autoApprovePaths: ["docs/**", "**/*.md", "LICENSE", ".gitignore"],
  blockPaths: [],
  defaultVerdict: "human-review-required",
};

const VERDICTS: readonly TriageVerdict[] = ["auto-approvable", "human-review-required", "blocked"];
const PATH_KEYS = ["specPaths", "testPaths", "highRiskPaths", "autoApprovePaths", "blockPaths"] as const;

export class PolicyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PolicyError";
  }
}

export interface LoadPolicyOptions {
  /** Explicit `--policy` path. Missing or invalid files are errors. */
  policyPath?: string;
  /** Working directory used to resolve the default `.devdone/policy.json`. */
  cwd?: string;
  /** Extra spec/criteria paths from `--spec` or `--file`. */
  extraSpecPaths?: string[];
}

/** Load built-in defaults, then an optional policy file, then extra spec paths. */
export async function loadPolicy(opts: LoadPolicyOptions = {}): Promise<TriagePolicy> {
  const cwd = opts.cwd ?? process.cwd();
  let policy = clonePolicy(DEFAULT_POLICY);

  if (opts.policyPath) {
    policy = mergePolicy(policy, await readPolicyFile(opts.policyPath, true));
  } else {
    const autoPath = path.resolve(cwd, DEFAULT_POLICY_PATH);
    if (await fileExists(autoPath)) {
      policy = mergePolicy(policy, await readPolicyFile(autoPath, false));
    }
  }

  if (opts.extraSpecPaths?.length) {
    policy = {
      ...policy,
      specPaths: unique([...policy.specPaths, ...opts.extraSpecPaths.flatMap(expandSpecPath)]),
    };
  }
  return policy;
}

export function mergePolicy(base: TriagePolicy, override: Partial<TriagePolicy>): TriagePolicy {
  return {
    specPaths: override.specPaths ?? base.specPaths,
    testPaths: override.testPaths ?? base.testPaths,
    highRiskPaths: override.highRiskPaths ?? base.highRiskPaths,
    autoApprovePaths: override.autoApprovePaths ?? base.autoApprovePaths,
    blockPaths: override.blockPaths ?? base.blockPaths,
    defaultVerdict: override.defaultVerdict ?? base.defaultVerdict,
  };
}

export function parsePolicyJson(raw: string, source: string): Partial<TriagePolicy> {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch (err) {
    throw new PolicyError(`Policy file "${source}" is not valid JSON: ${(err as Error).message}`);
  }
  return validatePolicy(data, source);
}

export function validatePolicy(data: unknown, source: string): Partial<TriagePolicy> {
  if (data === null || typeof data !== "object" || Array.isArray(data)) {
    throw new PolicyError(`Policy file "${source}" must be a JSON object.`);
  }
  const obj = data as Record<string, unknown>;
  const allowed = new Set<string>([...PATH_KEYS, "defaultVerdict"]);
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) {
      throw new PolicyError(`Policy file "${source}" has unknown field "${key}".`);
    }
  }
  const out: Partial<TriagePolicy> = {};
  for (const key of PATH_KEYS) {
    if (obj[key] === undefined) continue;
    if (!Array.isArray(obj[key]) || obj[key].some((item) => typeof item !== "string" || item.length === 0)) {
      throw new PolicyError(`Policy file "${source}" field "${key}" must be an array of non-empty strings.`);
    }
    out[key] = obj[key] as string[];
  }
  if (obj.defaultVerdict !== undefined) {
    if (typeof obj.defaultVerdict !== "string" || !VERDICTS.includes(obj.defaultVerdict as TriageVerdict)) {
      throw new PolicyError(
        `Policy file "${source}" field "defaultVerdict" must be one of: ${VERDICTS.join(", ")}.`,
      );
    }
    out.defaultVerdict = obj.defaultVerdict as TriageVerdict;
  }
  return out;
}

/** True when `filePath` matches any glob in `patterns`. */
export function matchesAny(filePath: string, patterns: string[]): boolean {
  const normalized = normalizeRepoPath(filePath);
  return patterns.some((pattern) => matchGlob(normalized, pattern));
}

export function matchGlob(filePath: string, pattern: string): boolean {
  const file = normalizeRepoPath(filePath);
  const glob = normalizeRepoPath(pattern);
  if (!file || !glob) return false;
  return globToRegExp(glob).test(file);
}

export function normalizeRepoPath(filePath: string): string {
  return filePath.replace(/\\/g, "/").replace(/^\.\//, "").replace(/^\/+/, "");
}

export function expandSpecPath(specPath: string): string[] {
  const normalized = normalizeRepoPath(specPath);
  if (!normalized) return [];
  const out = [normalized];
  if (!/[*?]/.test(normalized) && !normalized.endsWith("/**")) {
    out.push(`${normalized}/**`);
  }
  return out;
}

function globToRegExp(glob: string): RegExp {
  let re = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]!;
    if (c === "*") {
      if (glob[i + 1] === "*") {
        i++;
        if (glob[i + 1] === "/") {
          i++;
          re += "(?:.*/)?";
        } else if (i === glob.length - 1) {
          re += ".*";
        } else {
          re += ".*";
        }
      } else {
        re += "[^/]*";
      }
    } else if (c === "?") {
      re += "[^/]";
    } else if ("+.^${}()|[]\\".includes(c)) {
      re += `\\${c}`;
    } else {
      re += c;
    }
  }
  return new RegExp(`^${re}$`);
}

async function readPolicyFile(filePath: string, explicit: boolean): Promise<Partial<TriagePolicy>> {
  let raw: string;
  try {
    raw = await readFile(filePath, "utf8");
  } catch {
    if (explicit) throw new PolicyError(`Policy file "${filePath}" does not exist.`);
    throw new PolicyError(`Could not read policy file "${filePath}".`);
  }
  return parsePolicyJson(raw, filePath);
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    const info = await stat(filePath);
    return info.isFile();
  } catch {
    return false;
  }
}

function clonePolicy(policy: TriagePolicy): TriagePolicy {
  return {
    specPaths: [...policy.specPaths],
    testPaths: [...policy.testPaths],
    highRiskPaths: [...policy.highRiskPaths],
    autoApprovePaths: [...policy.autoApprovePaths],
    blockPaths: [...policy.blockPaths],
    defaultVerdict: policy.defaultVerdict,
  };
}

function unique(values: string[]): string[] {
  return [...new Set(values)];
}
