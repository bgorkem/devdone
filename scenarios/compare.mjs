import { spawnSync } from "node:child_process";
import { parseArgs } from "node:util";
import { writeFileSync } from "node:fs";
import { render } from "./report.mjs";

const { values: { fx, live } } = parseArgs({ options: { fx: { type: "string" }, live: { type: "boolean" } } });
if (!fx) throw new Error("Provide --fx <pinned demo checkout>");
if (live && (!process.env.DEVDONE_MODEL_API_KEY || !process.env.DEVDONE_EXPLORE_MAX_CENTS))
  throw new Error("Set the provider key and per-model cents limit before running live");

// Standard input, cached input and output USD per million. Each suite has its own spending limit.
const models = [["gpt-5.4", "2.50", "0.25", "15"], ["gpt-5.5", "5", "0.50", "30"]];
const file = "devdone-comparison-" + Date.now() + ".json";
const suites = [];
for (const [model, input, cached, output] of models) {
  console.log(live ? "Running " + model : "Testing offline comparison plumbing");
  const env = { ...process.env, DEVDONE_MODEL: model, DEVDONE_MODEL_INPUT_USD_PER_MILLION: input,
    DEVDONE_MODEL_CACHED_INPUT_USD_PER_MILLION: cached, DEVDONE_MODEL_OUTPUT_USD_PER_MILLION: output };
  const child = spawnSync(process.execPath, ["scenarios/run.mjs", "--comparison", "--json", "--fx", fx, ...(live ? ["--live"] : [])],
    { env, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
  if (!child.stdout) throw new Error("Benchmark stopped before producing a summary");
  const suite = JSON.parse(child.stdout);
  // Exclude local paths and screenshots from the shareable comparison.
  for (const result of suite.results) delete result.dir;
  suites.push({ ...suite, rates: { input, cached, output } });
  writeFileSync(file, JSON.stringify(suites, null, 2), { mode: 0o600, flag: suites.length === 1 ? "wx" : "w" });
  console.log(render(suite, process.stdout.isTTY && !process.env.NO_COLOR && process.env.TERM !== "dumb"));
  console.log("Saved " + file);
  if (child.status !== 0 && child.status !== 2) {
    process.exitCode = 1;
    break;
  }
  if (child.status === 2) process.exitCode = 2;
}
