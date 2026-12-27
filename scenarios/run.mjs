import { render } from "./report.mjs";
import { execFile } from "node:child_process";
import { promisify, parseArgs } from "node:util";
import { demo, variants } from "./fx/build.mjs";
import { stub } from "./stub.mjs";

const { values: { fx, live, json, comparison } } = parseArgs({ options: { fx: { type: "string" }, live: { type: "boolean" }, json: { type: "boolean" }, comparison: { type: "boolean" } } });
const local = live ? undefined : await stub();
const results = [];
const count = fx ? 9 : 2;
const env = { ...process.env, ...local?.env };
if (live) {
  const cents = Number(env.DEVDONE_EXPLORE_MAX_CENTS);
  if (!Number.isSafeInteger(cents) || cents < count || cents > 100000) throw new Error("Set a whole-suite budget in cents");
  env.DEVDONE_EXPLORE_MAX_CENTS = String(Math.floor(cents / count));
}

/** Call the public CLI with only the source and build. Keep expected outcomes in the parent process. */
async function trial(label, spec, app, expected) {
  if (!json || comparison) console.error("Checking " + label + "…");
  const { stdout } = await promisify(execFile)(process.execPath, ["dist/cli.js", "verify", "--spec", spec,
    "--app-dir", app, "--json"], { env, maxBuffer: 1024 * 1024 }).catch(error => error);
  const report = JSON.parse(stdout);
  if (report.error) {
    results.push({ label, error: report.error, dir: report.dir, telemetry: report.telemetry, limits: report.limits });
    // Each comparison case has an independent allocation. Keep partial results for local model failures.
    if (comparison && /^(Budget exhausted|Request limit reached|Invalid findings|Incomplete model response|Time limit reached)/.test(report.error)) {
      process.exitCode = 2;
      return;
    }
    throw new Error(label + " stopped. " + report.error + " " + (report.dir ?? ""));
  }
  const actual = expected.map((_, i) => {
    const values = new Set(report.findings.filter(f => f.line === i+1).map(f => f.verdict));
    return values.size === 1 ? [...values][0] : "unclear";
  });
  const matches = actual.every((v,i) => v === expected[i]);
  results.push({ label, expected, actual, matches, dir: report.dir, telemetry: report.telemetry });

  if (!matches) process.exitCode = 2;
}

try {
  await trial("cards", "scenarios/books.md", "scenarios/cards", ["pass"]);
  await trial("finance", "scenarios/finance.md", "scenarios/finance-tracker/dist", ["pass","pass"]);
  if (fx) {
    const { build } = await demo(fx);
    for (const variant of variants) {
      const search = ["ignoreQuery","statusOnly","wrongSymbol"].includes(variant);
      const clear = variant === "noopClear";
      const add = ["wrongGroup","ghostCount"].includes(variant);
      await build(variant, dir => trial(variant, "scenarios/fx/requirements.md", dir,
        [search ? "fail" : "pass", search ? "unclear" : clear ? "fail" : "pass", add ? "fail" : clear ? "unclear" : "pass"]));
    }
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  local?.server.close();
  const summary = { model: env.DEVDONE_MODEL, live: !!live, count, results };
  console.log(json ? JSON.stringify(summary, null, 2) :
    render(summary, process.stdout.isTTY && !process.env.NO_COLOR && process.env.TERM !== "dumb"));
}
