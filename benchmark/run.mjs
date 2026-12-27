import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { allocateExploration } from "../dist/output.js";
import { launchExplorationBrowser } from "../dist/explore/app.js";
import { toolDigest } from "../dist/explore/bundle.js";
import { demo, revision, variants } from "./build.mjs";
import { score } from "./replay.mjs";
import { compare } from "./compare.mjs";
import { control, labels } from "./control.mjs";

/** Run the complete offline matrix. Retain partial results on error and never score an incomplete run. */
async function run(directory) {
  const { source, build } = await demo(directory);
  const output = await allocateExploration(".devdone/benchmark");
  const toolSha256 = await toolDigest();
  const browser = await launchExplorationBrowser();
  const records = [];
  const digests = new Set();
  const report = { revision, source: source.text, sourceSha256: source.sha256, toolSha256,
    browser: browser.version(), provider: "offline-stubs", records };
  try {
    for (const variant of variants) {
      const app = await build(variant);
      assert.ok(!digests.has(app.digest), "Equivalent build");
      digests.add(app.digest);
      for (const journey of ["search", "add"]) {
        const trace = await control(browser, app, journey);
        const expected = labels(variant, journey, trace);
        const pair = await compare(browser, app, source, journey);
        records.push({ variant, journey, buildSha256: app.digest, trace, expected, ...pair });
      }
    }
    report.summary = score(report);
  } finally {
    await browser.close();
    const file = path.join(output, "comparison.json");
    await writeFile(file, JSON.stringify(report) + "\n", { flag: "wx", mode: 0o600 });
    console.error(file);
  }
  show(report.records, report.summary);
}

/** Keep the complete matrix available for diagnosis even when a committed check regresses. */
function show(records, summary) {
  console.log(JSON.stringify(summary, null, 2));
  for (const { variant, journey, dispositions, expected } of records) {
    assert.deepEqual(dispositions, expected, variant + "/" + journey);
  }
}

if (process.argv.length === 4 && process.argv[2] === "--replay") {
  const report = JSON.parse(await readFile(process.argv[3], "utf8"));
  const summary = score(report);
  assert.deepEqual(report.summary, summary);
  show(report.records, summary);
} else if (process.argv.length === 3 && process.argv[2] !== "--replay") {
  await run(process.argv[2]);
} else {
  throw new Error("Usage: node benchmark/run.mjs <trusted-demo-checkout> | --replay <comparison.json>");
}
