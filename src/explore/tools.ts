import type { Browser, BrowserContext, Locator, Page } from "playwright";
import { buildDigest, openFixture, type Fixture } from "./app.js";
import { exactKeys, type Action, type Actual, type Contract, type Proposal, type Read } from "./contracts.js";
import { InvalidProposal } from "./protocol.js";
import { evaluate } from "./evaluate.js";
import { journal, quietMs, windowMs } from "./journal.js";

/** Require exactly one match and verify that it is visible before using it. */
async function unique(locator: Locator) {
  return await locator.count() === 1 && await locator.isVisible();
}

/** Require a unique main region, no busy indicators and the reviewed readiness signal. */
export async function ready(main: Locator, fixture: Fixture) {
  if (!await unique(main) || await main.locator('[aria-busy="true"]').count()
      || await main.getAttribute("aria-busy") === "true") return false;
  const marker = await main.getAttribute("data-ready");
  if (typeof fixture === "string") return marker === "true";
  const { role, name } = fixture.policy.ready;
  return (marker === null || marker === "true") && await unique(main.getByRole(role, { name, exact: true }));
}

/**
 * Read visible data rows from the fixture's single complete native table.
 *
 * @param main Scope containing the table. The fixture declares completeness
 *   with `data-complete="true"`. Only direct body rows and cells are read.
 * @param complete Explicit review of a static app's table when it lacks a marker.
 * @returns Cell text grouped by row. An empty array means no visible rows.
 *   Null means the reader could not establish a reliable collection, for
 *   example because two tables matched or a loading row spanned columns.
 */
export async function visibleRows(main: Locator, complete?: boolean): Promise<string[][] | null> {
  const table = main.getByRole("table");
  if (await table.count() !== 1) return null;
  const marker = await table.getAttribute("data-complete");
  if (complete === false || (marker === null ? !complete : marker !== "true")) return null;
  const body = table.locator(":scope > tbody");
  if (await body.count() !== 1 || await table.getAttribute("aria-rowcount") !== null) return null;
  if (!await table.isVisible()) {
    // An empty native table without a header can have width but zero height.
    // Only accept an explicitly reviewed, rendered, structurally empty body.
    if (!complete) return null;
    const empty = await body.evaluate(el => {
      const owner = el.parentElement;
      return owner instanceof HTMLTableElement && owner.getBoundingClientRect().width > 0
        && owner.getBoundingClientRect().height === 0 && getComputedStyle(owner).visibility === "visible"
        && getComputedStyle(el).display === "table-row-group" && getComputedStyle(el).visibility === "visible"
        && !el.closest('[hidden], [aria-hidden="true"]') && el.childElementCount === 0;
    });
    return empty ? [] : null;
  }
  const rows = await body.evaluate(el => {
    if (el.closest('[hidden], [aria-hidden="true"]') || getComputedStyle(el).display === "none"
        || getComputedStyle(el).visibility !== "visible") return null;
    const visible = (node: Element) => node.getClientRects().length > 0
      && getComputedStyle(node).visibility === "visible" && !node.closest('[aria-hidden="true"]');
    const result: string[][] = [];
    for (const row of Array.from(el.querySelectorAll(":scope > tr"))) {
      if (!visible(row)) continue;
      const cells = Array.from(row.querySelectorAll<HTMLElement>(":scope > td"));
      if (!cells.length || row.querySelector("table, [colspan]") || !cells.every(visible)) return null;
      result.push(cells.map(cell => cell.innerText));
    }
    return result;
  });
  return rows;
}

/**
 * Read one observation without consulting the expected answer.
 * All row checks at this checkpoint share the same table snapshot. Named
 * controls use exact role and name matching. A missing or ambiguous target
 * yields null so the evaluator can distinguish uncertainty from a mismatch.
 */
async function measure(main: Locator, read: Read, rows: string[][] | null): Promise<Actual> {
  if (!("name" in read)) return read.kind === "rowCount" && rows ? rows.length : rows;
  const role = { value: "textbox", selectedLabel: "combobox", pressed: "button", text: "status" } as const;
  const target = main.getByRole(role[read.kind], { name: read.name, exact: true });
  if (!await unique(target)) return null;
  switch (read.kind) {
    case "text": return target.innerText();
    case "value": return target.inputValue();
    case "selectedLabel": return target.evaluate(el =>
      el instanceof HTMLSelectElement && el.selectedOptions.length === 1 ? el.selectedOptions[0]!.label : null);
    case "pressed": {
      const pressed = await target.getAttribute("aria-pressed");
      return pressed === "true" ? true : pressed === "false" ? false : null;
    }
  }
}

/**
 * Track DOM mutations and form input events in the current document.
 *
 * @returns A browser handle whose function reads a change counter. Compare
 *   values around a group of reads to detect intervening changes. Navigation
 *   destroys the handle, preventing reuse across documents.
 */
export async function observeGeneration(page: Page) {
  return page.evaluateHandle(() => {
    let generation = 0;
    const changed = () => { generation++; };
    new MutationObserver(changed).observe(document, {
      childList: true, attributes: true, characterData: true, subtree: true,
    });
    document.addEventListener("input", changed, true);
    document.addEventListener("change", changed, true);
    return () => generation;
  });
}

/**
 * Recheck the live control and attempt one authorized action.
 *
 * @param main Browser scope for the exact role and accessible name lookup.
 * @param action Operation already approved by the caller's policy.
 * @param current Check whether the observation that authorized this action is still current.
 * @param intent Record the intended write immediately before calling Playwright.
 * @returns A blocking reason before dispatch, or undefined on successful completion.
 * @throws If a browser operation fails. A failed click may already have taken
 *   effect, so the caller must avoid blindly retrying it.
 */
export async function dispatch(main: Locator, action: Action, current: () => Promise<boolean>, intent: () => void) {
  const role = { fill: "textbox", select: "combobox", click: "button" } as const;
  const target = main.getByRole(role[action.op], { name: action.name, exact: true });
  if (!await unique(target) || !await target.isEnabled() || (action.op === "fill" && !await target.isEditable())) {
    return "missing, ambiguous or unavailable control";
  }
  if (!await current()) return "stale checkpoint";
  intent();
  if (action.op === "click") await target.click();
  else if (action.op === "fill") await target.fill(action.value);
  else await target.selectOption({ label: action.value });
}

/**
 * Create a fresh offline context for a reviewed fixture or static build.
 * Service workers and downloads are disabled and routed requests are aborted.
 * The caller owns cleanup after setup succeeds. Use only controlled fixtures.
 */
export async function offlineContext(browser: Browser) {
  const context = await browser.newContext({ offline: true, serviceWorkers: "block", acceptDownloads: false });
  try {
    context.setDefaultTimeout(1500);
    await context.route("**/*", route => route.abort());
    return context;
  } catch (error) {
    await context.close();
    throw error;
  }
}

type Driver = (snapshot: string, goal: Action, stage: string) => Promise<Proposal>;

/**
 * Execute a committed journey, recording observations before advancing.
 * Proposals identify a stage and operation. The contract supplies the
 * target, input value and checks.
 *
 * At each checkpoint, wait for readiness and two consistent samples across
 * a quiet interval. A stable wrong answer is useful evidence, so the runner
 * never waits specifically for the expected value.
 *
 * @param browser Shared browser. Each attempt opens and closes its own context.
 * @param contract Frozen stages, checks and prerequisite relationships.
 * @param html Trusted synthetic HTML or a reviewed static application snapshot.
 * @param script Fixed proposals or a driver choosing the next committed operation.
 * @param signal Optional cancellation checked during execution and sampling.
 * @returns A journal for evaluate, including the reason execution stopped.
 *   Completion means all stages were visited. Individual claims may still fail.
 */
export async function runScripted(browser: Browser, contract: Contract, html: Fixture, script: readonly Proposal[] | Driver, signal?: AbortSignal) {
  const log = journal(contract);
  log.append({ type: "start", build: buildDigest(html) });
  const stop = (reason: "finish" | "blocked" | "unstable" | "complete" | "error", detail: string) => {
    log.append({ type: "stop", reason, detail });
    return log.events;
  };
  if (typeof script !== "function" && script.length > 24) return stop("blocked", "proposal budget");
  let context: BrowserContext | undefined;
  let phase = "fixture";
  try {
    signal?.throwIfAborted();
    context = await offlineContext(browser);
    let failed = false;
    const page = await openFixture(context, html, () => { failed = true; });
    const generation = await observeGeneration(page);
    const version = () => generation.evaluate(get => get());
    const main = page.getByRole("main");
    let previous = -1;
    for (const [index, stage] of contract.plan.stages.entries()) {
      phase = stage.id;
      const action = stage.action;
      if (action) {
        const { facts } = evaluate(contract, log.events);
        const missing = stage.requires.find(id => !facts.some(f => f.id === id && f.disposition === "supported"));
        if (missing) return stop("blocked", "requires " + missing);
        const proposal = typeof script === "function"
          ? await script(await main.ariaSnapshot(), action, stage.id)
          : script[index - 1];
        signal?.throwIfAborted();
        if (!proposal || (exactKeys(proposal, ["op"]) && proposal.op === "finish")) {
          return stop("finish", "script stopped before " + stage.id);
        }
        if (!exactKeys(proposal, ["op", "stage"]) || proposal.op !== action.op || proposal.stage !== stage.id) {
          return stop("blocked", "unauthorized proposal");
        }
        if (failed) return stop("error", "page failure at " + phase);
        let intent = 0;
        const blocker = await dispatch(main, action, async () => !failed && !signal?.aborted && previous === await version(), () => {
          intent = log.append({ type: "intent", stage: stage.id, action });
        });
        if (blocker) return stop("blocked", blocker);
        log.append({ type: "receipt", stage: stage.id, intent });
      }

      // Close on elapsed time and stability, never on the desired answer.
      const start = performance.now();
      const samples: number[] = [];
      let settled = false;
      do {
        if (failed) return stop("error", "page failure at " + phase);
        signal?.throwIfAborted();
        const before = await version();
        if (await ready(main, html)) {
          // Count and row predicates must see the very same body snapshot.
          const rows = stage.reads.some(read => !("name" in read)) ? await visibleRows(main, typeof html === "string" ? undefined : html.policy.completeTable) : null;
          const values = await Promise.all(stage.reads.map(read => measure(main, read, rows)));
          if (failed) return stop("error", "page failure at " + phase);
          if (before === await version()) {
            const id = log.append({ type: "sample", stage: stage.id, generation: before, values });
            const prior = log.events.at(-2);
            samples.push(id);
            if (performance.now() - start >= windowMs && prior?.payload.type === "sample"
                && prior.payload.generation === before && JSON.stringify(prior.payload.values) === JSON.stringify(values)) {
              log.append({ type: "settled", stage: stage.id, samples: samples.slice(-2) });
              previous = before;
              settled = true;
              break;
            }
          }
        }
        await page.waitForTimeout(quietMs + 5);
      } while (performance.now() - start < 1500);
      if (!settled) return stop("unstable", "no ready stable checkpoint at " + phase);
    }
    return stop("complete", "all stages visited");
  } catch (error) {
    if (error instanceof InvalidProposal) return stop("blocked", error.message);
    return stop("error", phase + ": " + (error instanceof Error ? error.name : "unknown failure"));
  } finally {
    await context?.close();
  }
}
