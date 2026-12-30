import { scenarioName } from "./report.mjs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { variants } from "./fx/build.mjs";

/**
 * Add credentials only at the CLI boundary. Keep unrelated CI secrets and
 * runtime injection settings out of the child and out of the suite report.
 */
export function verifierEnvironment(settings, source = process.env) {
  const env = { ...settings };
  for (const key of ["PATH", "HOME", "USERPROFILE", "SystemRoot", "TEMP", "TMP", "TMPDIR",
    "PLAYWRIGHT_BROWSERS_PATH", "XDG_CACHE_HOME", "DEVDONE_EXPLORATION_BROWSER",
    "DEVDONE_MODEL_API_KEY", "DEVDONE_MODEL_BASE_URL", "DEVDONE_MODEL_BUDGET_TOKENS"]) {
    if (source[key] !== undefined) env[key] = source[key];
  }
  return env;
}

/** Run selected builds with public model and pricing settings. Preserve partial results on failure. */
export async function runSuite(options, fx, settings) {
  const results = [];
  const { count } = options;

  /** Call the public CLI with only the source and build. Keep expected outcomes in the parent process. */
  async function trial(label, spec, app, expected) {
    if (!options.json) console.error("Checking " + scenarioName(label) + "…");
    const { stdout } = await promisify(execFile)(process.execPath, ["dist/cli.js", "verify", "--spec", spec,
      "--app-dir", app, "--json"], { env: verifierEnvironment(settings), maxBuffer: 1024 * 1024 }).catch(error => error);
    const report = JSON.parse(stdout);
    if (report.error) {
      results.push({ label, error: report.error, dir: report.dir, telemetry: report.telemetry, limits: report.limits });
      // Each comparison case has an independent allocation. Keep partial results for local model failures.
      if (/^(Budget exhausted|Request limit reached|Invalid findings|Incomplete model response|Time limit reached)/.test(report.error)) {
        process.exitCode = 2;
        return;
      }
      throw new Error(scenarioName(label) + " stopped. " + report.error + " " + (report.dir ?? ""));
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
    if (options.cards) await trial("cards", "scenarios/books.md", "scenarios/cards", ["pass"]);
    if (options.finance) await trial("finance", "scenarios/finance.md", "scenarios/finance-tracker/dist", ["pass","pass"]);
    if (fx) {
      const { build } = fx;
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
  }
  return { model: settings.DEVDONE_MODEL, count, results };
}
