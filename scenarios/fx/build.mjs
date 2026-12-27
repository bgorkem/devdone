import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";


/** Reviewed short-spec demo revision. Read its tracked files directly from Git. */
export const revision = "82039723011836446a4f7236de4281beca7181d8";

/** Exact bytes used for the reviewed line mappings. */
export const specDigest = "b0c66b755ef54eee38ca5e5801feb93450dff2391b52cb3f54f3aa3f73c611c2";

const edits = new Map([
  ["ignoreQuery", ["return groupOk && queryOk;", "return groupOk;"]],
  ["noopClear", ['setQuery("");', ""]],
  ["statusOnly", ["visiblePairs.map((pair)", "pairs.map((pair)"]],
  ["wrongSymbol", ["pair.symbol.includes(needle)", 'pair.symbol === "GBP/USD"']],
  ["wrongGroup", ["createAddedPair(symbol, groupInput)", 'createAddedPair(symbol, "Cross")']],
  ["ghostCount", ["visiblePairs.map((pair)", "visiblePairs.slice(0, 5).map((pair)"]],
]);

/** Build the baseline first so a bad control prevents scoring any mutated application. */
export const variants = Object.freeze(["healthy", ...edits.keys()]);

/** Apply exactly one reviewed source substitution. Fail closed on drift or a duplicate anchor. */
export function mutate(source, variant) {
  if (variant === "healthy") return source;
  const edit = edits.get(variant);
  if (!edit || source.split(edit[0]).length !== 2) throw new Error("Expected exactly one mutation site");
  return source.replace(...edit);
}

/**
 * Load the pinned source and a build function for a trusted checkout with npm ci complete.
 * Each Vite invocation gets a new temporary tree and the same installed dependencies.
 * The callback consumes the build before the directory is removed.
 */
export async function demo(directory) {
  const cwd = path.resolve(directory);
  /** Read bytes from the reviewed commit, ignoring uncommitted app edits. */
  const blob = file => execFileSync("git", ["show", revision + ":" + file], { cwd, env: { PATH: process.env.PATH } });
  for (const name of ["package.json", "package-lock.json"]) {
    if (!(await readFile(path.join(cwd, name))).equals(blob(name))) throw new Error("Demo dependency pin mismatch");
  }
  const source = blob("specs/001-fx-watchlist/spec.md");
  if (createHash("sha256").update(source).digest("hex") !== specDigest) {
    throw new Error("Unexpected demo spec");
  }
  const files = ["index.html", "package.json", "vite.config.ts", "src/main.tsx", "src/App.css",
    "src/index.css", "src/data/pairs.ts", "src/types.ts"];
  const inputs = files.map(name => [name, blob(name)]);
  const app = blob("src/App.tsx").toString("utf8");
  return {
    source,
    /** Build one anonymous variant without modifying the checkout or passing provider credentials. */
    async build(variant, use) {
      const root = await mkdtemp(path.join(tmpdir(), "devdone-build-"));
      try {
        await mkdir(path.join(root, "src/data"), { recursive: true });
        for (const [name, bytes] of inputs) await writeFile(path.join(root, name), bytes);
        await writeFile(path.join(root, "src/App.tsx"), mutate(app, variant));
        await symlink(path.join(cwd, "node_modules"), path.join(root, "node_modules"), "dir");
        execFileSync(process.execPath, ["node_modules/vite/bin/vite.js", "build", "--logLevel", "error"],
          { cwd: root, env: { PATH: process.env.PATH, NODE_ENV: "production" } });
        return await use(path.join(root, "dist"));
      } finally {
        await rm(root, { recursive: true, force: true });
      }
    },
  };
}
