import type { Browser, BrowserContext, Locator, Page } from "playwright";
import { sha256Bytes } from "../provenance/hash.js";
import { exactKeys, type Actual, type Contract, type Proposal, type Read } from "./contracts.js";
import { evaluate } from "./evaluate.js";
import { journal, quietMs, windowMs } from "./journal.js";

async function unique(locator: Locator) {
  return await locator.count() === 1 && await locator.isVisible();
}

async function visibleRows(main: Locator): Promise<string[][] | null> {
  const table = main.getByRole("table");
  if (!await unique(table) || await table.getAttribute("data-complete") !== "true") return null;
  const body = table.locator(":scope > tbody");
  if (await body.count() !== 1 || await table.getAttribute("aria-rowcount") !== null) return null;
  const rows = await body.evaluate(el => {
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

// Track DOM and form changes across the role-based Playwright reads. A
// navigation destroys this handle, so a new document cannot supply evidence.
async function observeGeneration(page: Page) {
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

/** Trusted synthetic HTML only. Proposals identify a single authorized stage;
 * they never supply a locator, value, predicate, script or verdict. */
export async function runScripted(browser: Browser, contract: Contract, html: string, script: readonly Proposal[]) {
  const log = journal(contract);
  log.append({ type: "start", build: sha256Bytes(html) });
  const stop = (reason: "finish" | "blocked" | "unstable" | "complete" | "error", detail: string) => {
    log.append({ type: "stop", reason, detail });
    return log.events;
  };
  if (script.length > 24) return stop("blocked", "proposal budget");
  let context: BrowserContext | undefined;
  let phase = "fixture";
  try {
    context = await browser.newContext({ offline: true, serviceWorkers: "block", acceptDownloads: false });
    context.setDefaultTimeout(1500);
    await context.route("**/*", route => route.abort());
    const page = await context.newPage();
    let failed = false;
    page.on("pageerror", () => { failed = true; });
    page.on("crash", () => { failed = true; });
    await page.setContent(html);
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
        const proposal = script[index - 1];
        if (!proposal || (exactKeys(proposal, ["op"]) && proposal.op === "finish")) {
          return stop("finish", "script stopped before " + stage.id);
        }
        if (!exactKeys(proposal, ["op", "stage"]) || proposal.op !== action.op || proposal.stage !== stage.id) {
          return stop("blocked", "unauthorized proposal");
        }
        const role = { fill: "textbox", select: "combobox", click: "button" } as const;
        const target = main.getByRole(role[action.op], { name: action.name, exact: true });
        if (failed) return stop("error", "page failure at " + phase);
        if (!await unique(target) || !await target.isEnabled() || (action.op === "fill" && !await target.isEditable())) {
          return stop("blocked", "missing, ambiguous or unavailable control");
        }
        if (previous !== await version()) return stop("blocked", "stale checkpoint");
        const intent = log.append({ type: "intent", stage: stage.id, action });
        if (action.op === "click") await target.click();
        else if (action.op === "fill") await target.fill(action.value);
        else await target.selectOption({ label: action.value });
        log.append({ type: "receipt", stage: stage.id, intent });
      }

      // Close on elapsed time and stability, never on the desired answer.
      const start = performance.now();
      const samples: number[] = [];
      let settled = false;
      do {
        if (failed) return stop("error", "page failure at " + phase);
        const before = await version();
        if (await unique(main) && await main.getAttribute("data-ready") === "true"
            && !await main.locator('[aria-busy="true"]').count() && await main.getAttribute("aria-busy") !== "true") {
          // Count and row predicates must see the very same body snapshot.
          const rows = stage.reads.some(read => !("name" in read)) ? await visibleRows(main) : null;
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
    return stop("error", phase + ": " + (error instanceof Error ? error.name : "unknown failure"));
  } finally {
    await context?.close();
  }
}
