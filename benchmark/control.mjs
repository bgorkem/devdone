import assert from "node:assert/strict";
import { openFixture } from "../dist/explore/app.js";
import { offlineContext } from "../dist/explore/tools.js";

const seeds = ["EUR/USD", "GBP/USD", "USD/JPY", "EUR/GBP", "AUD/USD"];
const initial = seeds.map(symbol => [symbol, symbol === "EUR/GBP" ? "Group Cross" : "Group G10"]);

/** Measure rendered symbols, groups and status directly, independently of the exploration readers. */
async function observe(page) {
  const rows = await page.locator("tbody tr:visible").evaluateAll(items =>
    items.map(row => Array.from(row.cells, cell => cell.innerText).slice(0, 2)));
  return { rows, status: await page.locator('[role="status"]:visible').innerText(),
    query: await page.locator("#search-pairs").inputValue() };
}

/** Capture one reference journey in its own browser context. Never send labels to the page. */
export async function control(browser, app, journey) {
  const context = await offlineContext(browser);
  try {
    let failed = false;
    const page = await openFixture(context, app, () => { failed = true; });
    await page.locator("h1").waitFor();
    const before = await observe(page);
    const trace = { before };
    if (journey === "search") {
      await page.locator("#search-pairs").fill("EUR/USD");
      trace.filtered = await observe(page);
      await page.getByText("Clear filters", { exact: true }).click();
    } else {
      await page.locator("#pair-input").fill("NZD/USD");
      await page.locator("#group-input").selectOption("G10");
      await page.locator('button[type="submit"]').click();
    }
    trace.after = await observe(page);
    assert.equal(failed, false, "Control page failed");
    return trace;
  } finally {
    await context.close();
  }
}

/** Define expected fault signatures separately from the transformations and provider stubs. */
export function reference(variant, journey) {
  const before = { rows: initial, status: "Showing 5 of 5 pairs", query: "" };
  if (journey === "add") {
    const group = variant === "wrongGroup" ? "Group Cross" : "Group G10";
    const rows = variant === "ghostCount" ? initial : [...initial, ["NZD/USD", group]];
    return { before, after: { rows, status: "Showing 6 of 6 pairs", query: "" } };
  }
  const rows = ["ignoreQuery", "statusOnly"].includes(variant) ? initial
    : [initial[variant === "wrongSymbol" ? 1 : 0]];
  const filtered = { rows, query: "EUR/USD",
    status: variant === "ignoreQuery" ? before.status : "Showing 1 of 5 pairs" };
  return { before, filtered, after: variant === "noopClear" ? filtered : before };
}

/** Reject unverified mutations. Reset has no eligible witness when filtering already failed. */
export function labels(variant, journey, trace) {
  assert.deepEqual(trace, reference(variant, journey), "Control disagrees with the intended fixture");
  if (journey === "add") return { addition: ["wrongGroup", "ghostCount"].includes(variant) ? "contradicted" : "supported" };
  const broken = ["ignoreQuery", "statusOnly", "wrongSymbol"].includes(variant);
  return { search: broken ? "contradicted" : "supported",
    reset: broken ? "unverified" : variant === "noopClear" ? "contradicted" : "supported" };
}
