import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { canonicalJson, isSha256Hex, sha256Bytes } from "../provenance/hash.js";
import { validateAppPolicy, type AppPolicy } from "./app.js";
import { actionPermissions, exactKeys, type Action } from "./contracts.js";
import type { Event } from "./journal.js";
import type { LiveRecord } from "./live.js";
import { commitPlan } from "./plan.js";
import { schema, summarize } from "./report.js";
import type { Source } from "./source.js";

/** Inputs supplied by a trusted fixture owner, never by the page. */
export interface Script {
  sourceSha256: string;
  allowed: Action[];
  draft: unknown;
  app?: AppPolicy;
}

/** Limits apply to both writing and reading this fixed, media-free format. */
export const fileLimits = { "manifest.json": 4096, "exploration.json": 8 * 1024 * 1024, "ledger.jsonl": 128 * 1024 };

/**
 * Validate the local policy and source pin before any browser work or replay.
 * Live drafts must follow the entire approved sequence, depend on the previous
 * checkpoint at each step and include a final observation in a claim.
 */
export function prepareScript(source: Source, script: Script, live = false) {
  if (!exactKeys(script, ["sourceSha256", "allowed", "draft", ...(script.app ? ["app"] : [])]) || script.sourceSha256 !== source.sha256) {
    throw new Error("Invalid plan or source digest");
  }
  if (script.app) validateAppPolicy(script.app);
  const allowed = actionPermissions(script.allowed);
  const commitment = commitPlan(source, script.draft, [...allowed.values()]);
  if (live) {
    const { stages, claims } = commitment.contract.plan;
    const actions = stages.flatMap(s => s.action ? [s.action] : []);
    const mandatory = new Set(claims.flatMap(c => c.mandatory));
    if (!script.app || canonicalJson(actions) !== canonicalJson(script.allowed)
        || !stages.at(-1)!.reads.some(r => mandatory.has(r.id))
        || stages.slice(1).some((s, i) => !stages[i]!.reads.some(r => s.requires.includes(r.id)))) {
      throw new Error("Expected the reviewed journey and a mandatory outcome");
    }
  }
  if (!script.app) return commitment;
  const digest = sha256Bytes(canonicalJson({ contract: commitment.contract.digest, app: script.app, allowed: script.allowed }));
  return Object.freeze({ ...commitment, contract: Object.freeze({ ...commitment.contract, digest }) });
}

/** Record the compiled runner identity separately from the tested HTML and working tree. */
export async function toolDigest() {
  const modules = ["app", "tools", "contracts", "plan", "journal", "evaluate", "report", "bundle", "source", "live", "protocol", "budget", "run", "cli"];
  const hashes = await Promise.all(modules.map(async name =>
    sha256Bytes(await readFile(new URL(name + ".js", import.meta.url)))));
  return sha256Bytes(canonicalJson(hashes));
}

/** Metadata that replay cannot infer from the journal alone. */
export interface Identity {
  toolSha256: string;
  commit: string | null;
}

/**
 * Build the document and a separate per-claim ledger using the same reducer
 * at capture and replay. Exclude page HTML, accessibility snapshots and URLs.
 * Only use public synthetic source, action values and measured content.
 */
export function reconstruct(source: Source, script: Script, events: Event[], identity: Identity, live?: LiveRecord) {
  if (!exactKeys(identity, ["toolSha256", "commit"]) || typeof identity.toolSha256 !== "string"
      || !isSha256Hex(identity.toolSha256) || (identity.commit !== null &&
        (typeof identity.commit !== "string" || !/^[a-f0-9]{40}$/.test(identity.commit)))) throw new Error("Invalid identity");
  if (!Array.isArray(events) || !events.length || events.length > 1024) throw new Error("Invalid journal length");
  if (Buffer.byteLength(canonicalJson(script)) > 128 * 1024
      || events.some(e => Buffer.byteLength(canonicalJson(e)) > 512 * 1024)) throw new Error("Oversized record");
  const first = events[0]!;
  if (first.payload.type !== "start" || typeof first.attempt !== "string"
      || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(first.attempt)) throw new Error("Invalid attempt");
  const commitment = prepareScript(source, script, !!live);
  const report = summarize(commitment, events, live);
  if (live) {
    const successes = live.attempts.filter(a => a.status === 200);
    if (successes[0]?.role !== "planner" || successes.length < report.usage.actions + 1
        || successes.length > report.usage.actions + 2
        || (report.stopReason === "complete" && (successes.length !== report.usage.actions + 1
          || live.attempts.at(-1)?.status !== 200))) throw new Error("Inconsistent provider attempts");
  }
  const metadata = {
    ...identity, engine: live ? "live" : "scripted", model: live?.model ?? null,
    prompt: live?.promptSha256 ?? null, fixture: script.app ? "offline-static" : "offline-html",
    policySha256: sha256Bytes(canonicalJson(script.app ? { app: script.app, allowed: script.allowed } : script.allowed)), buildSha256: first.payload.build,
    sourceSha256: source.sha256, attempt: first.attempt,
  };
  const document = { schema, metadata, ...(live ? { live } : {}), source: source.text, script, commitment, events, report };
  const ledger = report.findings.map(({ id, disposition }) =>
    canonicalJson({ schema, ...metadata, behavior: id, disposition })).join("\n") + "\n";
  return { document, ledger };
}

/** Hash the exact bytes of the two required artifacts. No caller-supplied paths are followed. */
export function manifestFor(document: Buffer, ledger: Buffer) {
  return canonicalJson({ schema, files: {
    "exploration.json": sha256Bytes(document), "ledger.jsonl": sha256Bytes(ledger),
  } }) + "\n";
}

/** Write only to a newly allocated private child. Publish the manifest last. */
export async function writeBundle(dir: string, bundle: ReturnType<typeof reconstruct>) {
  const document = Buffer.from(canonicalJson(bundle.document) + "\n");
  const ledger = Buffer.from(bundle.ledger);
  const manifest = manifestFor(document, ledger);
  const files = { "exploration.json": document, "ledger.jsonl": ledger, "manifest.json": Buffer.from(manifest) };
  for (const name of Object.keys(files) as (keyof typeof files)[]) {
    if (files[name].length > fileLimits[name]) throw new Error("Exploration artifact too large");
    await writeFile(path.join(dir, name), files[name], { flag: "wx", mode: 0o600 });
  }
  return sha256Bytes(manifest);
}
