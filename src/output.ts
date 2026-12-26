import { lstat, mkdir, mkdtemp, readdir, realpath, rename, rm, unlink, writeFile } from "node:fs/promises";
import path from "node:path";

async function inspect(file: string) {
  try {
    return await lstat(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return undefined;
  }
}

// Resolve the existing prefix even when the report or its parent is yet to
// be created. A dangling link could become valid when the bundle is published.
async function canonicalPath(file: string): Promise<string> {
  const absolute = path.resolve(file);
  let prefix = absolute;
  while (true) {
    try {
      return path.join(await realpath(prefix), path.relative(prefix, absolute));
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== "ENOENT" && code !== "ENOTDIR") throw error;
      if (code === "ENOENT" && (await inspect(prefix))?.isSymbolicLink()) {
        throw new Error(`Cannot safely resolve dangling symlink: ${prefix}`);
      }
      const parent = path.dirname(prefix);
      if (prefix === parent) throw error;
      prefix = parent;
    }
  }
}

export async function checkAuxiliaryPaths(out: string, ...files: (string | undefined)[]) {
  if (!files.some(Boolean)) return;
  const destination = await canonicalPath(out);
  for (const file of files) {
    if (!file) continue;
    const relative = path.relative(destination, await canonicalPath(file));
    if (!path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(".." + path.sep)) {
      throw new Error("Metrics and GitHub summaries must be outside the --out directory.");
    }
  }
}

async function checkDestination(destination: string) {
  const entry = await inspect(destination);
  if (!entry) return;
  if (entry.isSymbolicLink()) throw new Error(`Symlink in --out path: ${destination}`);
  if (!entry.isDirectory() || (await readdir(destination)).length) {
    throw new Error(`Output already exists: ${destination}. Choose a fresh or empty --out directory.`);
  }
}

async function prepareParent(destination: string) {
  const root = path.parse(destination).root;
  if (destination === root || destination === process.cwd()) {
    throw new Error("Unsafe --out directory. Choose a fresh path below a trusted parent.");
  }
  const parent = path.dirname(destination);
  await checkDirectoryPath(parent);
  await mkdir(parent, { recursive: true, mode: 0o700 });
  return parent;
}

/** Check existing directory components without creating anything during offline replay. */
export async function checkDirectoryPath(parent: string) {
  const root = path.parse(parent).root;
  let current = root;
  for (const part of path.relative(root, parent).split(path.sep)) {
    current = path.join(current, part);
    // macOS exposes its system temporary directories through these fixed aliases.
    if (process.platform === "darwin" && (current === "/var" || current === "/tmp")) continue;
    const entry = await inspect(current);
    if (!entry) break;
    if (entry.isSymbolicLink()) throw new Error(`Symlink in directory path: ${current}`);
    if (!entry.isDirectory()) throw new Error(`Expected a directory at ${current}`);
  }
}

/** Cooperative exclusion only. The parent must be private to trusted writers. */
export async function withProofOutput<T>(out: string, write: (stage: string) => Promise<T>): Promise<T> {
  const destination = path.resolve(out);
  const parent = await prepareParent(destination);
  await checkDestination(destination);
  const prefix = path.join(parent, `.${path.basename(destination)}.devdone-`);
  const lock = prefix + "lock";
  try {
    await writeFile(lock, "", { flag: "wx", mode: 0o600 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    throw new Error(`Output locked: ${destination}. Choose a fresh --out directory.`);
  }
  try {
    await checkDestination(destination);
    const stage = await mkdtemp(prefix);
    try {
      const result = await write(stage);
      await checkDestination(destination);
      await rename(stage, destination);
      return result;
    } catch (error) {
      await rm(stage, { recursive: true, force: true });
      throw error;
    }
  } finally {
    await unlink(lock);
  }
}

/**
 * Allocate a private run directory under a trusted exploration parent.
 * Validate every ancestor before creating folders. Repeated runs are siblings.
 */
export async function allocateExploration(out: string) {
  const parent = path.resolve(out);
  if (!out.trim() || parent === path.parse(parent).root || parent === process.cwd()) {
    throw new Error("Unsafe --out directory. Choose a dedicated exploration parent.");
  }
  await prepareParent(path.join(parent, "run"));
  return mkdtemp(path.join(await realpath(parent), "run-"));
}
