import type { Locator, Page } from "playwright";

/**
 * In-process tool boundary. A later phase can host these as an MCP server.
 * This file does not start one. The agent calls these functions and does not
 * talk to Playwright except through them.
 */
export const MCP_TOOLS = ["locate", "fill", "click", "read", "reload", "count"] as const;

export class AssertionFailed extends Error {}

const TIMEOUT = 3000;
const OVERLAY_ID = "__devdone_step_overlay";

export interface LocatedControl {
  role: string;
  name: string;
  tag: string;
  listLike: boolean;
}

export function field(page: Page, name: string): Locator {
  const re = new RegExp("^\\s*" + escapeRe(name) + "\\s*$", "i");
  // Accessible name stays stable after a textarea fill. Label text does not:
  // a wrapping label's text content includes the typed value.
  const named = page.getByRole("textbox", { name: re })
    .or(page.getByRole("combobox", { name: re }))
    .or(page.getByRole("checkbox", { name: re }))
    .or(page.getByRole("radio", { name: re }))
    .or(page.getByRole("spinbutton", { name: re }))
    .or(page.getByRole("searchbox", { name: re }))
    .or(page.getByRole("slider", { name: re }));
  // Native controls such as file inputs have no textbox role. Keep label lookup
  // as a fallback; role matching stays first so a filled textarea remains unique.
  return named.or(page.getByLabel(re)).or(page.getByPlaceholder(re)).filter({visible:true});
}

export function button(page: Page, name: string): Locator {
  return page.getByRole("button", { name, exact: true });
}

export function locate(page: Page, control: LocatedControl): Locator {
  if (control.listLike) {
    if (control.tag === "ul" || control.tag === "ol" || control.role === "list") {
      return control.name
        ? page.getByRole("list", { name: control.name, exact: true })
        : page.locator(control.tag === "ol" ? "ol" : control.tag === "ul" ? "ul" : "[role='list']");
    }
    return control.name
      ? page.getByRole("table", { name: control.name, exact: true })
      : page.locator(control.tag === "table" ? "table" : "[role='table'], [role='grid']");
  }
  const role = control.role === "combobox" || control.role === "button" || control.role === "textbox" ? control.role : "textbox";
  return page.getByRole(role, { name: control.name, exact: true });
}

export async function fill(locator: Locator, value: string): Promise<void> {
  await locator.fill(value);
}

export async function click(locator: Locator): Promise<void> {
  await locator.click();
}

export function clickable(page: Page, name: string): Locator {
  return button(page, name)
    .or(page.getByRole("option", {name, exact:true}))
    .or(page.getByRole("link", {name, exact:true}));
}

export async function read(page: Page, locator?: Locator): Promise<string> {
  if (!locator) {
    return page.evaluate((overlayId) => {
      const overlay = document.getElementById(overlayId);
      const previous = overlay?.style.display;
      if (overlay) overlay.style.display = "none";
      const text = document.body?.innerText ?? "";
      if (overlay) overlay.style.display = previous ?? "";
      return text;
    }, OVERLAY_ID);
  }
  return locator.innerText();
}

export async function reload(page: Page): Promise<void> {
  await page.reload({ waitUntil: "load" });
  await page.locator("input, textarea, button, h1, [role='heading']").first().waitFor({ state: "visible", timeout: 5000 }).catch(() => {});
}

/** Open the app and wait until a control or heading is on the page. */
export async function openApp(page: Page, url: string): Promise<void> {
  await page.goto(url, { waitUntil: "load" });
  await page.locator("input, textarea, button, h1, [role='heading']").first().waitFor({ state: "visible", timeout: 5000 }).catch(() => {});
}

export async function count(locator: Locator): Promise<number> {
  // An empty table can have zero height. Require a real, rendered collection,
  // and count in the same snapshot so detachment cannot turn into zero.
  const result = await locator.evaluateAll(elements => {
    const [el] = elements;
    if (elements.length !== 1 || !el || !el.checkVisibility({visibilityProperty:true}) ||
        el.closest('[aria-busy="true"]') || !el.getBoundingClientRect().width) return null;
    if (el.matches("table") && !el.querySelector(":scope > tbody")) return null;
    const selector = el.matches("ul, ol, [role=list]")
      ? ":scope > li, :scope > [role=listitem]"
      : ":scope > tbody > tr, :scope > [role=row], :scope > [role=rowgroup] > [role=row]";
    const records = el.querySelectorAll(selector);
    return Array.from(records).filter(row => row.checkVisibility({visibilityProperty:true})).length;
  });
  if (result === null) throw new AssertionFailed("no unique, rendered collection to count");
  return result;
}

export async function expectVisible(locator: Locator, what: string): Promise<void> {
  try {
    await locator.waitFor({ state: "visible", timeout: TIMEOUT });
  } catch {
    throw new AssertionFailed(`${what} is not visible or ambiguous`);
  }
}

export async function expectTextVisible(page: Page, text: string): Promise<void> {
  const match = page.locator("body").getByText(text, { exact: true }).filter({visible:true});
  await expectVisible(match.first(), `"${text}"`);
}

export async function expectTextHidden(page: Page, text: string): Promise<void> {
  const all = await page.getByText(text, { exact: true }).all();
  for (const loc of all) {
    if (await insideOverlay(loc)) continue;
    if (await loc.isVisible().catch(() => false)) {
      throw new AssertionFailed(`"${text}" is visible but should not be`);
    }
  }
}

async function insideOverlay(locator: Locator): Promise<boolean> {
  return locator.evaluate((el, overlayId) => Boolean(el.closest(`#${overlayId}`)), OVERLAY_ID).catch(() => false);
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
