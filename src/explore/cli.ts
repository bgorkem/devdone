import { readFile, stat } from "node:fs/promises";
import { parseArgs } from "node:util";
import { allocateExploration } from "../output.js";
import { readGitProvenance } from "../provenance/git.js";
import { isSha256Hex } from "../provenance/hash.js";
import { buildDigest, launchExplorationBrowser, snapshotApp, validateAppPolicy } from "./app.js";
import { prepareScript, reconstruct, toolDigest, writeBundle, type Script } from "./bundle.js";
import { actionPermissions, exactKeys } from "./contracts.js";
import { liveSession, liveUsage } from "./live.js";
import { capabilities } from "./protocol.js";
import { navigator } from "./run.js";
import { checkExploration } from "./read-bundle.js";
import { renderReport } from "./report.js";
import { loadSource } from "./source.js";
import { runScripted } from "./tools.js";

/** Usage errors are safe to display. Never echo arbitrary source text or browser exceptions. */
class InvocationError extends Error {}

/** Limit this pilot to a single explicitly approved loopback HTML document. */
function fixtureUrl(input: string) {
  const url = URL.canParse(input) ? new URL(input) : undefined;
  if (!url || !["http:", "https:"].includes(url.protocol)
      || !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
      || url.username || url.password || url.search || url.hash) {
    throw new InvocationError("Use a loopback HTTP(S) fixture URL without credentials, query or fragment.");
  }
  return url;
}

/** Fetch once without redirects. Chromium receives only the bounded document and stays offline. */
async function fetchFixture(url: URL) {
  const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(10000) });
  if (response.status !== 200 || !response.body || !/^text\/html(?:;|$)/i.test(response.headers.get("content-type") ?? "")) {
    throw new InvocationError("Expected a self-contained HTML fixture.");
  }
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > 2 * 1024 * 1024) {
      await reader.cancel();
      throw new InvocationError("Fixture exceeds 2 MiB.");
    }
    chunks.push(value);
  }
  return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(Buffer.concat(chunks));
}

/** Keep advisory options independent of legacy defaults. Reject repeats and unknowns before I/O. */
function options(args: string[], checking: boolean) {
  const parsed = parseArgs({ args, allowPositionals: true, tokens: true, options: {
    live: { type: "boolean" }, policy: { type: "string" },
    file: { type: "string", short: "f" }, spec: { type: "string" }, json: { type: "boolean" },
    url: { type: "string", short: "u" }, out: { type: "string", short: "o" }, plan: { type: "string" },
    "app-dir": { type: "string" }, "build-digest": { type: "string" },
    digest: { type: "string" }, commit: { type: "string" },
  } });
  const seen = new Set<string>();
  const forbidden = checking ? ["url", "out", "plan", "app-dir", "live", "policy"] : ["digest", "commit"];
  for (const token of parsed.tokens) {
    if (token.kind !== "option") continue;
    if (seen.has(token.name) || forbidden.includes(token.name) || token.value?.trim() === "") {
      throw new InvocationError(`Invalid or repeated option --${token.name}`);
    }
    seen.add(token.name);
  }
  const v = parsed.values;
  if (parsed.positionals.length !== (checking ? 1 : 0) || (checking && !parsed.positionals[0]?.trim())) {
    throw new InvocationError(checking ? "Pass one exploration directory." : "Unexpected positional argument.");
  }
  if ((v.file && v.spec) || (!checking && !v.file && !v.spec)) throw new InvocationError("Choose --file or --spec.");
  if (v.live || v.policy) {
    if (!v.live || !v.policy || !v["app-dir"] || v.url || v.plan) {
      throw new InvocationError("Use --live with --policy and --app-dir only, without --plan or --url.");
    }
  } else if (!checking && (!v.plan || Boolean(v.url) === Boolean(v["app-dir"]))) {
    throw new InvocationError("Supply --plan and exactly one of --url or --app-dir.");
  }
  if (v["build-digest"] && !isSha256Hex(v["build-digest"])) throw new InvocationError("Expected a SHA-256 build digest.");
  if (v.digest && !isSha256Hex(v.digest)) throw new InvocationError("Expected a SHA-256 manifest digest.");
  if (v.commit && !/^[a-f0-9]{40}$/.test(v.commit)) throw new InvocationError("Expected a full Git commit SHA.");
  return { ...v, dir: parsed.positionals[0] };
}

/** Run an advisory command. Exit zero indicates completion or successful replay, regardless of contradictions. */
export async function explorationCommand(command: string, args: string[]): Promise<number> {
  const checking = command === "check-exploration";
  let phase = "arguments";
  let runDir: string | undefined;
  let live: ReturnType<typeof liveSession> | undefined;
  try {
    const v = options(args, checking);
    phase = "source";
    const local = v.file ?? v.spec;
    const source = local ? await loadSource(local, !!v.spec) : undefined;
    if (checking) {
      phase = "bundle";
      const result = await checkExploration(v.dir!, { source: source?.sha256, digest: v.digest, commit: v.commit, build: v["build-digest"] });
      if (v.json) console.log(JSON.stringify(result));
      else if (result.ok) console.log(`Replay consistent (${result.checks.trust})\n${renderReport(result)}\nBuild: ${result.buildSha256}\nManifest: ${result.manifestSha256}`);
      else console.error(result.error);
      return result.ok ? 0 : 3;
    }

    phase = "plan";
    const url = v.url ? fixtureUrl(v.url) : undefined;
    const file = v.policy ?? v.plan!;
    const planFile = await stat(file);
    if (!planFile.isFile() || planFile.size > 128 * 1024) throw new InvocationError("Expected a plan file up to 128 KiB.");
    const script: Script = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(await readFile(file)));
    let app;
    if (v.live) {
      if (!exactKeys(script, ["sourceSha256", "app", "allowed"]) || script.sourceSha256 !== source!.sha256) {
        throw new InvocationError("Expected a reviewed policy with matching sourceSha256, app and allowed actions.");
      }
      validateAppPolicy(script.app!);
      actionPermissions(script.allowed);
      phase = "fixture";
      app = await snapshotApp(v["app-dir"]!, script.app!);
      if (v["build-digest"] && app.digest !== v["build-digest"]) throw new InvocationError("Build digest mismatch.");
      phase = "configuration";
      live = liveSession(process.env);
      phase = "output";
      runDir = await allocateExploration(v.out ?? ".devdone/exploration");
      phase = "planning";
      script.draft = await live.budget.ask(live.send, { role: "planner", source: source!, capabilities });
      phase = "plan validation";
    }
    const { contract } = prepareScript(source!, script, v.live);
    if (Boolean(script.app) !== Boolean(v["app-dir"])) throw new InvocationError("The plan must include an app policy exactly when using --app-dir.");
    const proposals = live
      ? navigator(source!, script.allowed, live.send, live.budget)
      : contract.plan.stages.flatMap(s => s.action ? [{ stage: s.id, op: s.action.op }] : []);
    const identity = { commit: readGitProvenance()?.commitSha ?? null, toolSha256: await toolDigest() };
    phase = "output";
    runDir ??= await allocateExploration(v.out ?? ".devdone/exploration");
    phase = "fixture";
    const html = app ?? (url ? await fetchFixture(url) : await snapshotApp(v["app-dir"]!, script.app!));
    if (v["build-digest"] && buildDigest(html) !== v["build-digest"]) throw new InvocationError("Build digest mismatch.");
    phase = "browser";
    live?.budget.signal.throwIfAborted();
    const browser = await launchExplorationBrowser();
    let events;
    try {
      events = await runScripted(browser, contract, html, proposals, live?.budget.signal);
    } finally {
      await browser.close();
    }
    phase = "bundle";
    const bundle = reconstruct(source!, script, events, identity, live?.record);
    const manifestSha256 = await writeBundle(runDir, bundle);
    const result = await checkExploration(runDir, { source: source!.sha256, build: buildDigest(html) });
    if (!result.ok || result.manifestSha256 !== manifestSha256) throw new Error("Replay failed");
    if (v.json) console.log(JSON.stringify({ runDir, ...result }));
    else console.log(`${renderReport(result)}\nRun: ${runDir}\nBuild: ${result.buildSha256}\nManifest: ${manifestSha256}`);
    return result.execution === "error" ? 1 : 0;
  } catch (error) {
    const empty = phase === "source" && error instanceof Error && error.message === "Empty source";
    const message = error instanceof InvocationError ? error.message
      : empty ? "Empty source"
      : phase === "configuration" ? "Check DEVDONE_MODEL, API key, base URL, token budget and DEVDONE_EXPLORE_USD_PER_MILLION and DEVDONE_EXPLORE_MAX_CENTS."
      : phase === "planning" ? (live?.budget.signal.aborted ? "Planner timed out."
        : error instanceof Error && error.message === "Budget exhausted" ? "Planner budget exhausted." : "Planner request failed or returned invalid JSON.")
      : phase === "plan validation" ? "Planner draft rejected. Check citations, dependencies, mandatory outcome and authorized action order."
      : phase === "plan" ? "Check the plan file, source digest, permissions and citations."
      : phase === "output" ? "Choose a writable, dedicated --out parent without symlinks."
      : phase === "fixture" && args.some(arg => arg === "--app-dir" || arg.startsWith("--app-dir="))
        ? "Cannot load static build. Check index.html, supported asset types, links and size limits."
      : phase === "arguments" ? "Invalid options. See devdone --help."
      : `Exploration failed during ${phase}`;
    const usage = live && liveUsage(live.record);
    if (args.includes("--json")) console.log(JSON.stringify({ advisory: true, execution: "error", error: message, runDir,
      ...(live ? { phase, usage, attempts: live.record.attempts } : {}) }));
    else console.error(`devdone: ${message}` + (usage ? "\nUsage: " + JSON.stringify(usage) : ""));
    return empty ? (checking ? 3 : 2) : 1;
  }
}
