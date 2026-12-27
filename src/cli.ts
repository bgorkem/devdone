#!/usr/bin/env node
import { readFile, mkdir, mkdtemp, writeFile, lstat } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { createHash } from "node:crypto";
import { launchBrowser, openFixture, snapshotApp } from "./app.js";
import { investigate, type Trace } from "./agent.js";
import { createModel, Stop } from "./model.js";

const help = "devdone verify --spec <file> --app-dir <static-build> [--out <parent>] [--json]";

/** Require an explicit specification and local build. Reject duplicates before any side effects. */
function options(args: string[]) {
  if (args[0] !== "verify") throw new Stop(help);
  const { values } = parseArgs({ args: args.slice(1), options: {
    spec: { type: "string", multiple: true }, "app-dir": { type: "string", multiple: true },
    out: { type: "string", multiple: true }, json: { type: "boolean" },
  } });
  const { spec, "app-dir": app, out = [".devdone/runs"] } = values;
  if (spec?.length !== 1 || app?.length !== 1 || out.length !== 1 || !out[0]?.trim()) throw new Stop(help);
  return { spec: spec[0]!, app: app[0]!, out: path.resolve(out[0]), json: values.json };
}

/** Walk from the filesystem root so a linked ancestor cannot redirect private evidence.
 * Create each missing directory only after checking its parent. Use a trusted, stable workspace.
 */
async function evidenceDirectory(parent: string) {
  const root = path.parse(parent).root;
  let current = root;
  for (const part of path.relative(root, parent).split(path.sep)) {
    current = path.join(current, part);
    try {
      await mkdir(current, { mode: 0o700 });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
    if (!(await lstat(current)).isDirectory()) throw new Stop("Unsafe output directory");
  }
  return mkdtemp(path.join(parent, "run-"));
}

/** Own browser lifetime and persist partial observations even if verification fails. */
async function main() {
  if (process.argv.includes("--help")) return console.log(help);
  const optionsForRun = options(process.argv.slice(2));
  const model = createModel(process.env);
  const file = await lstat(optionsForRun.spec);
  if (!file.isFile() || file.size > 65536) throw new Stop("Expected a UTF-8 specification up to 64 KiB");
  const bytes = await readFile(optionsForRun.spec);
  const spec = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  if (!spec.trim()) throw new Stop("Empty specification");
  const app = await snapshotApp(optionsForRun.app);
  const dir = await evidenceDirectory(optionsForRun.out);
  const trace: Trace = { observations: [], actions: [], browserMs: 0 };
  const started = performance.now();
  const abort = new AbortController();
  const timeout = setTimeout(() => abort.abort(new Stop("Time limit reached")), model.limits.timeoutMs);
  let browser, error, findings;
  try {
    browser = await launchBrowser();
    const context = await browser.newContext({ offline: true, serviceWorkers: "block", acceptDownloads: false });
    context.setDefaultTimeout(4000);
    const page = await openFixture(context, app, () => abort.abort(new Stop("Page error or isolation violation")));
    findings = await investigate(page, spec, model, trace, dir, abort.signal);
    abort.signal.throwIfAborted();
  } catch (cause) {
    const failure = abort.signal.reason ?? cause;
    error = failure instanceof Stop ? failure.message : "Browser or evidence failure";
  } finally {
    clearTimeout(timeout);
    await browser?.close();
  }
  const elapsedMs = Math.round(performance.now() - started);
  const telemetry = { ...model.usage, elapsedMs, browserMs: Math.round(trace.browserMs), tools: trace.actions.length };
  const report = { advisory: true, dir, model: model.name, limits: model.limits, telemetry,
    build: app.digest, source: createHash("sha256").update(bytes).digest("hex"), error, findings: findings ?? [] };
  await writeFile(path.join(dir, "report.json"), JSON.stringify({ ...report, spec, observations: trace.observations, actions: trace.actions }, null, 2), { flag: "wx", mode: 0o600 });
  if (optionsForRun.json) console.log(JSON.stringify(report));
  else {
    const color = process.stdout.isTTY && !process.env.NO_COLOR && process.env.TERM !== "dumb";
    const labels = { pass: ["✓ PASS", 32], fail: ["✗ FAIL", 31], unclear: ["? UNCLEAR", 33] } as const;
    const counts = { pass: 0, fail: 0, unclear: 0 };
    /** Keep model-provided text inside its row and reserve terminal styling for the CLI. */
    const clean = (text: string) => text.replace(/[\p{Cc}\s]+/gu, " ").trim();
    const seconds = (ms: number) => (ms / 1000).toFixed(2) + "s";
    const tokens = (n: number) => n.toLocaleString("en-US");

    console.log("\nDevDone advisory review  ·  " + clean(model.name) + "\n");
    for (const [index, item] of report.findings.entries()) {
      const [label, code] = labels[item.verdict];
      const status = color ? "\x1b[" + code + "m" + label + "\x1b[0m" : label;
      counts[item.verdict]++;
      console.log(status + "  " + (index + 1) + ". " + clean(item.requirement));
      console.log("    Observed  " + clean(item.observed));
      const images = item.evidence.map(id => id + ".jpg").join(", ");
      console.log("    Spec line " + item.line + "  ·  Evidence  " + (images || "none") + "\n");
    }
    if (error) console.error("Stopped — " + error);
    else console.log(counts.pass + " passed  ·  " + counts.fail + " failed  ·  " + counts.unclear + " unclear");
    const t = telemetry;
    console.log("Time      " + seconds(t.elapsedMs) + " total  ·  " + seconds(t.modelMs) + " model  ·  " + seconds(t.browserMs) + " browser");
    console.log("Activity  " + t.requests + " model requests  ·  " + t.tools + " tool calls");
    console.log("Tokens    " + tokens(t.chargedTokens) + " charged  ·  " + tokens(t.inputTokens) + " in (" + tokens(t.cachedInputTokens) + " cached)  ·  " + tokens(t.outputTokens) + " out");
    if (t.unknown) console.log("          Requests with unknown usage (reserved)  " + t.unknown);
    console.log("Estimate  $" + (t.estimatedMicroUsd / 1e6).toFixed(6));
    console.log("Report    " + clean(path.join(dir, "report.json")));
  }
  process.exitCode = error ? 1 : report.findings.every(f => f.verdict === "pass") ? 0 : 2;
}

main().catch(error => {
  const message = error instanceof Stop ? error.message : "Check arguments, provider settings and local paths. " + help;
  if (process.argv.includes("--json")) console.log(JSON.stringify({ error: message }));
  else console.error(message);
  process.exitCode = 1;
});
