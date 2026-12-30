import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { demo, revision, variants } from "./fx/build.mjs";

const repository = "https://github.com/bgorkem/devdone-speckit-demo.git";
const tag = "benchmark-v1";

// Standard short-context USD per million input, cached input and output tokens.
const rates = new Map([
  ["gpt-5.4-mini", ["0.75", "0.075", "4.50"]],
  ["gpt-5.4", ["2.50", "0.25", "15"]],
  ["gpt-5.5", ["5", "0.50", "30"]],
  ["gpt-6.3-astra", ["8", "0.40", "40"]],
]);

/**
 * Resolve one comma-separated list in caller order before any billable work.
 * Reject duplicates, empty entries and unpriced models to avoid surprise charges.
 */
function selectedModels(input = "gpt-5.4,gpt-5.5") {
  const names = input.split(",").map(name => name.trim());
  if (new Set(names).size !== names.length) throw new Error("Duplicate model in --models");
  return names.map(name => {
    const price = rates.get(name);
    if (!price) throw new Error("Choose --models from " + [...rates.keys()].join(", "));
    return [name, ...price];
  });
}

/** With no filters run all apps. Multiple filters select their union, keeping the benchmark order. */
export function selection(args) {
  const { values } = parseArgs({ args, options: {
    cards: { type: "boolean" }, "finance-tracker": { type: "boolean" }, fx: { type: "boolean" },
    models: { type: "string", multiple: true }, json: { type: "boolean" }, help: { type: "boolean" },
  } });
  if (values.models?.length > 1) throw new Error("Pass --models once with comma-separated names");
  const all = !values.cards && !values["finance-tracker"] && !values.fx;
  const cards = all || !!values.cards;
  const finance = all || !!values["finance-tracker"];
  const fx = all || !!values.fx;
  return { cards, finance, fx, count: Number(cards) + Number(finance) + (fx ? variants.length : 0),
    models: selectedModels(values.models?.[0]), json: values.json, help: values.help };
}

/** Run setup without provider credentials and keep progress off the JSON output stream. */
function setup(command, args, cwd) {
  execFileSync(command, args, { cwd, stdio: ["ignore", 2, 2],
    env: { PATH: process.env.PATH, HOME: process.env.HOME, GIT_TERMINAL_PROMPT: "0" } });
}

/** Prepare selected apps once per command. Check the published tag against the recorded commit before installing dependencies. */
export async function withApps(options, run) {
  const npm = (args, cwd) => process.env.npm_execpath
    ? setup(process.execPath, [process.env.npm_execpath, ...args], cwd)
    : setup("npm", args, cwd);
  const install = ["ci", "--ignore-scripts", "--no-audit", "--no-fund"];
  if (options.finance) {
    const dir = "scenarios/finance-tracker";
    if (!existsSync(path.join(dir, "node_modules/vite/bin/vite.js"))) npm(install, dir);
    npm(["run", "build"], dir);
  }
  if (!options.fx) return run();
  const root = await mkdtemp(path.join(tmpdir(), "devdone-fx-"));
  try {
    console.error("Preparing FX Watchlist from " + tag + " at " + revision.slice(0, 7));
    setup("git", ["init", "--quiet"], root);
    setup("git", ["fetch", "--depth=1", "--no-tags", repository, "tag", tag], root);
    const tagged = execFileSync("git", ["rev-parse", "--verify", "refs/tags/" + tag + "^{commit}"],
      { cwd: root, encoding: "utf8", env: { PATH: process.env.PATH } }).trim();
    if (tagged !== revision) throw new Error("FX tag " + tag + " must point to " + revision + ", got " + tagged);
    setup("git", ["checkout", "--detach", revision], root);
    npm(install, root);
    return await run(await demo(root));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
