import type { Locator, Page } from "playwright";

/**
 * In-process tool boundary. A later phase can host these as an MCP server.
 * This file does not start one. The agent calls these functions and does not
 * talk to Playwright except through them.
 */
export const MCP_TOOLS = ["locate", "fill", "click", "read", "reload", "count"] as const;
export type McpTool = (typeof MCP_TOOLS)[number];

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
  const re = new RegExp("^\\s*" + escapeRe(name), "i");
  return page.getByLabel(re).or(page.getByPlaceholder(re)).first();
}

export function button(page: Page, name: string): Locator {
  return page
    .getByRole("button", { name, exact: true })
    .or(page.locator(`input[type=submit][value="${name}"]`))
    .first();
}

export function locate(page: Page, control: LocatedControl): Locator {
  if (control.listLike) {
    if (control.tag === "ul" || control.tag === "ol" || control.role === "list") {
      return control.name
        ? page.getByRole("list", { name: control.name, exact: true }).first()
        : page.locator("ul, ol, [role='list']").first();
    }
    return control.name
      ? page.getByRole("table", { name: control.name, exact: true }).first()
      : page.locator("table, [role='table'], [role='grid']").first();
  }
  const role = control.role === "combobox" || control.role === "button" || control.role === "textbox" ? control.role : "textbox";
  return page.getByRole(role, { name: control.name, exact: true }).first();
}

export async function fill(locator: Locator, value: string): Promise<void> {
  await locator.fill(value);
}

export async function click(locator: Locator): Promise<void> {
  await locator.click();
}

export async function clickNamed(page: Page, name: string): Promise<void> {
  const button = page.getByRole("button", { name, exact: true });
  if (await button.count()) {
    await button.first().click();
    return;
  }
  const option = page.getByRole("option", { name, exact: true });
  if (await option.count()) {
    await option.first().click();
    return;
  }
  await page.getByRole("link", { name, exact: true }).first().click();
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
  const tag = await locator.evaluate((el) => el.tagName.toLowerCase()).catch(() => "");
  if (tag === "ul" || tag === "ol") return locator.locator(":scope > li").count();
  if (await locator.locator("tbody").count()) return locator.locator("tbody tr").count();
  const rows = locator.locator("[role='row']");
  if (await rows.count()) return rows.count();
  return locator.locator("tr").count();
}

export async function expectVisible(locator: Locator, what: string): Promise<void> {
  try {
    await locator.first().waitFor({ state: "visible", timeout: TIMEOUT });
  } catch {
    throw new AssertionFailed(`${what} is not visible`);
  }
}

export async function expectHidden(locator: Locator, what: string): Promise<void> {
  const visible = await locator.first().isVisible().catch(() => false);
  if (visible) throw new AssertionFailed(`${what} is visible but should not be`);
}

export async function expectTextVisible(page: Page, text: string): Promise<void> {
  const all = await page.getByText(text, { exact: false }).all();
  for (const loc of all) {
    if (await insideOverlay(loc)) continue;
    if (await loc.isVisible().catch(() => false)) return;
  }
  throw new AssertionFailed(`"${text}" is not visible`);
}

export async function expectTextHidden(page: Page, text: string): Promise<void> {
  const all = await page.getByText(text, { exact: false }).all();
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
