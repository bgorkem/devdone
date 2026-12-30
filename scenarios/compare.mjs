import { writeFileSync } from "node:fs";
import { render } from "./report.mjs";
import { selection, withApps } from "./setup.mjs";
import { runSuite } from "./run.mjs";

/** Run the selected paid comparison on the same prepared apps, saving a summary after each suite. */
async function compare() {
  const options = selection(process.argv.slice(2));
  if (options.help) return console.log("Paid comparison: npm run compare -- [--models name[,name...]] [--cards] [--finance-tracker] [--fx] [--json]");
  const { models } = options;
  const cents = Number(process.env.DEVDONE_EXPLORE_MAX_CENTS);
  if (!process.env.DEVDONE_MODEL_API_KEY?.trim() || !Number.isSafeInteger(cents) || cents < options.count || cents > 100000)
    throw new Error("Paid comparison requires DEVDONE_MODEL_API_KEY and DEVDONE_EXPLORE_MAX_CENTS (per model).");
  console.error("Paid comparison · " + options.count + " scenarios per model · " + cents + " cents per model · " +
    models.length * cents + " cents total limit · " + models.map(([id]) => id).join(", "));
  const file = "devdone-comparison-" + Date.now() + ".json";
  const suites = [];
  await withApps(options, async fx => {
    for (const [model, input, cached, output] of models) {
      console.error("Running " + model);
      const settings = { DEVDONE_MODEL: model, DEVDONE_MODEL_INPUT_USD_PER_MILLION: input,
        DEVDONE_MODEL_CACHED_INPUT_USD_PER_MILLION: cached, DEVDONE_MODEL_OUTPUT_USD_PER_MILLION: output,
        DEVDONE_EXPLORE_MAX_CENTS: String(Math.floor(cents / options.count)) };
      const suite = await runSuite(options, fx, settings);
      if (!options.json) console.log(render(suite, process.stdout.isTTY && !process.env.NO_COLOR && process.env.TERM !== "dumb"));
      for (const result of suite.results) delete result.dir;
      suites.push({ ...suite, rates: { input, cached, output } });
      writeFileSync(file, JSON.stringify(suites, null, 2), { mode: 0o600, flag: suites.length === 1 ? "wx" : "w" });
      console.error("Saved " + file);
      if (process.exitCode === 1) break;
    }
  });
  if (options.json) console.log(JSON.stringify(suites));
}

compare().catch(error => { console.error(error.message); process.exitCode = 1; });
