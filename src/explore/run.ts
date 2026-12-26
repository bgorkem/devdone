import { randomUUID } from "node:crypto";
import type { Browser } from "playwright";
import { canonicalJson, sha256Bytes } from "../provenance/hash.js";
import { Budget } from "./budget.js";
import { exactKeys, type Action } from "./contracts.js";
import { evaluate } from "./evaluate.js";
import { journal } from "./journal.js";
import { commitPlan } from "./plan.js";
import { capabilities, InvalidProposal, select, type Prediction, type Request, type ProviderCall } from "./protocol.js";
import type { Source } from "./source.js";
import { dispatch, observeGeneration, offlineContext, runScripted, visibleRows } from "./tools.js";

/** Inputs shared by both strategies. Only trusted synthetic HTML and an offline provider stub belong in this harness. */
interface Trial {
  browser: Browser;
  html: string;
  source: Source;
  allowed: readonly Action[];
  send: ProviderCall;
  budget?: Budget;
}

/**
 * Turn the fixture's action policy into single-use permissions.
 * Each observation gets fresh candidate IDs. Consuming a permission removes
 * the exact action even if dispatch later fails, preventing an uncertain retry.
 */
function choices(actions: readonly Action[]) {
  const remaining = new Map<string, Action>();
  for (const action of structuredClone(actions)) {
    const keys = action.op === "click" ? ["op", "name"] : ["op", "name", "value"];
    if (!exactKeys(action, keys) || !["click", "fill", "select"].includes(action.op)
        || typeof action.name !== "string" || !action.name.trim()
        || (action.op !== "click" && typeof action.value !== "string")) throw new Error("Invalid action policy");
    remaining.set(canonicalJson(action), action);
  }
  if (remaining.size !== actions.length || remaining.size > 12) throw new Error("Invalid action limits");
  return {
    candidates: () => Array.from(remaining.values(), action => ({ id: randomUUID(), action })),
    consume(action: Action) {
      if (!remaining.delete(canonicalJson(action))) throw new Error("Repeated dispatch");
    },
  };
}

/**
 * Freeze the intended checks before opening the app, then measure them in Chromium.
 *
 * The planner sees only the source and generic capabilities. The navigator sees
 * the current page and the required action. It may stop, but choosing a different
 * allowed action cannot change the committed goal.
 *
 * @param trial Indexed requirements, trusted fixture, permitted actions, browser,
 *   provider stub and optional shared budget.
 * @returns The commitment and its source coverage, browser journal, evaluated
 *   claims and provider attempts. A browser failure can leave earlier facts intact.
 * @throws If planning fails or the draft cannot be committed before browser setup.
 */
export async function runCommitted({ browser, html, source, allowed, send, budget = new Budget() }: Trial) {
  const policy = choices(allowed);
  // No fixture, write allowlist, browser observation or parser output crosses this boundary.
  const draft = await budget.ask(send, { role: "planner", source, capabilities });
  const commitment = commitPlan(source, draft, policy.candidates().map(c => c.action));
  const contract = commitment.contract;
  const events = await runScripted(browser, contract, html, async (snapshot, goal, stage) => {
    const request = { role: "navigator", snapshot, source, goal, candidates: policy.candidates() } as const;
    const action = select(request, await budget.ask(send, request));
    if (!action) return { op: "finish" };
    if (canonicalJson(action) !== canonicalJson(goal)) throw new InvalidProposal("Goal substitution");
    policy.consume(action);
    return { op: action.op, stage };
  }, budget.signal);
  return { commitment, events, report: evaluate(contract, events), attempts: budget.attempts };
}

/**
 * Run the comparison agent without giving it the committed plan or expected answers.
 *
 * The agent chooses its own action order from the remaining permissions. It
 * can finish with a prediction citing observation numbers. A valid reference
 * shows that an observation exists. It does not establish the prediction's truth.
 *
 * @param trial The same fixture, source, action policy and limits used for comparison.
 * @returns Immediate observations, journal events, provider attempts and an
 *   optional self-reported prediction. This path produces no evaluated verdict.
 */
export async function runAutonomous({ browser, html, source, allowed, send, budget = new Budget() }: Trial) {
  const policy = choices(allowed);
  const digest = sha256Bytes(canonicalJson({ source: source.sha256, allowed, role: "autonomous" }));
  const log = journal({ digest });
  log.append({ type: "start", build: sha256Bytes(html) });
  const observations: { seq: number; snapshot: string }[] = [];
  const stop = (reason: "finish" | "blocked" | "error", detail: string, prediction?: Prediction) => {
    log.append({ type: "stop", reason, detail });
    return { observations, events: log.events, prediction, attempts: budget.attempts };
  };
  let context;
  try {
    budget.signal.throwIfAborted();
    context = await offlineContext(browser);
    const page = await context.newPage();
    let failed = false;
    page.on("pageerror", () => { failed = true; });
    await page.setContent(html);
    const generation = await observeGeneration(page);
    const version = () => generation.evaluate(get => get());
    const main = page.getByRole("main");
    for (let i = 0; i <= 12; i++) {
      const stage = "observation-" + i;
      const before = await version();
      if (await main.count() !== 1 || await main.getAttribute("data-ready") !== "true") {
        return stop("blocked", "unready scope");
      }
      const snapshot = await main.ariaSnapshot();
      const rows = await visibleRows(main);
      if (failed) return stop("error", "page failure");
      if (before !== await version()) return stop("blocked", "unstable observation");
      const seq = log.append({ type: "sample", generation: before, stage, values: [rows] });
      observations.push({ seq, snapshot });
      const request: Request = { role: "autonomous", source, snapshot, observation: seq, rows, candidates: policy.candidates() };
      const reply = await budget.ask(send, request);
      if (exactKeys(reply, ["op", "prediction"])) {
        const { op, prediction } = reply as { op: string; prediction: Prediction };
        if (op !== "finish" || !exactKeys(prediction, ["text", "evidence"])
            || typeof prediction.text !== "string" || !prediction.text.trim()
            || !Array.isArray(prediction.evidence) || !prediction.evidence.length
            || !prediction.evidence.every(id => observations.some(o => o.seq === id))) {
          return stop("blocked", "invalid prediction");
        }
        return stop("finish", "agent stopped", prediction);
      }
      const action = select(request, reply);
      if (!action) return stop("finish", "agent stopped");
      policy.consume(action);
      let intent = 0;
      const blocker = await dispatch(main, action, async () => !failed && !budget.signal.aborted && before === await version(), () => {
        intent = log.append({ type: "intent", stage, action });
      });
      if (blocker) return stop("blocked", blocker);
      log.append({ type: "receipt", stage, intent });
    }
    return stop("blocked", "action limit");
  } catch (error) {
    if (error instanceof InvalidProposal) return stop("blocked", error.message);
    return stop("error", "browser or transport failure");
  } finally {
    await context?.close();
  }
}
