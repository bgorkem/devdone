import type { Locator, Page } from "playwright";
import type { ElementTarget, Expectation } from "./model.js";
import { setOverlay } from "./overlay.js";

const OVERLAY_ID = "__devdone_step_overlay";

export class AssertionFailed extends Error {}
export class DiscoveryGap extends Error {}

type Command =
  | { kind: "reload" }
  | { kind: "click" | "fill" | "select"; target: ElementTarget; value?: string };

type Probe = { target: ElementTarget; expect: Expectation; expected?: string | number };

type Intent = "check" | "click" | "fill" | "select";

const FILL_ROLES = ["textbox", "searchbox", "combobox", "spinbutton"] as const;
const CLICK_ROLES = ["button", "link", "tab", "menuitem", "checkbox", "radio", "switch"] as const;

/** The only page operations. Every target comes from the model. */
export function browserSession(page: Page) {
  return {
    open: (url: string) => openApp(page, url),
    overlay: (text: string, phase: string) => setOverlay(page, text, phase),
    delay: (ms: number) => page.waitForTimeout(ms),
    snapshot: () => pageSnapshot(page),
    async perform(action: Command) {
      if (action.kind === "reload") return reload(page);
      const target = await one(page, action.target, action.kind);
      if (action.kind === "click") return target.click();
      if (action.kind === "select") {
        await target.selectOption({ label: action.value ?? "" });
        return;
      }
      await target.fill(action.value ?? "");
      if (await target.inputValue() !== (action.value ?? "")) throw new AssertionFailed("field did not retain its value");
    },
    async verify(probe: Probe) {
      const matches = await visible(page, probe.target, "check");
      if (matches.length > 1) throw new DiscoveryGap("ambiguous element");
      if (probe.expect === "hidden") {
        if (matches.length) throw new AssertionFailed("named element is visible");
        return;
      }
      if (probe.expect === "count") {
        if (matches.length !== probe.expected) throw new AssertionFailed(`count is ${matches.length}, not ${probe.expected}`);
        return;
      }
      const [match] = matches;
      if (!match) throw new AssertionFailed("named element is not visible");
      if (probe.expect === "visible") return;
      const actual = probe.expect === "value"
        ? await match.inputValue()
        : (await match.innerText()).replace(/\s+/g, " ").trim();
      if (actual !== probe.expected) throw new AssertionFailed(`read "${actual}", expected "${probe.expected}"`);
    },
  };
}

export type BrowserSession = ReturnType<typeof browserSession>;

async function pageSnapshot(page: Page): Promise<string> {
  const overlay = page.locator(`#${OVERLAY_ID}`);
  const present = (await overlay.count()) > 0;
  if (present) await overlay.evaluate((el) => { el.setAttribute("aria-hidden", "true"); el.style.display = "none"; });
  try {
    return await page.locator("body").ariaSnapshot();
  } finally {
    if (present) await overlay.evaluate((el) => { el.removeAttribute("aria-hidden"); el.style.display = "block"; }).catch(() => {});
  }
}

async function openApp(page: Page, url: string): Promise<void> {
  await page.goto(url, { waitUntil: "load" });
  await page.locator("input, textarea, button, h1, [role='heading']").first().waitFor({ state: "visible", timeout: 5000 }).catch(() => {});
}

async function reload(page: Page): Promise<void> {
  await page.reload({ waitUntil: "load" });
  await page.locator("input, textarea, button, h1, [role='heading']").first().waitFor({ state: "visible", timeout: 5000 }).catch(() => {});
}

function named(page: Page, target: ElementTarget): Locator {
  if (target.text) return page.getByText(target.text, { exact: true });
  if (!target.role) throw new DiscoveryGap("model did not name an element");
  const role = target.role as Parameters<Page["getByRole"]>[0];
  return target.name ? page.getByRole(role, { name: target.name, exact: true }) : page.getByRole(role);
}

/**
 * Exact role and name first. If that finds nothing, accept one unique visible
 * near match: the same name on a related control in the same role family, the
 * same text, or a containing accessible name. Two matches stay ambiguous.
 */
async function visible(page: Page, target: ElementTarget, intent: Intent): Promise<Locator[]> {
  const exact = await collect(page, () => named(page, target));
  if (exact.length) return exact;
  const related = await relatedFamily(page, target, intent);
  if (related.length) return related;
  for (const locate of recoveries(page, target, intent)) {
    const found = await collect(page, locate);
    if (found.length) return found;
  }
  return [];
}

async function one(page: Page, target: ElementTarget, intent: Intent): Promise<Locator> {
  const matches = await visible(page, target, intent);
  if (matches.length !== 1) throw new DiscoveryGap(matches.length ? "ambiguous element" : "no element");
  const [match] = matches;
  if (!match) throw new DiscoveryGap("no element");
  return match;
}

function recoveries(page: Page, target: ElementTarget, intent: Intent): Array<() => Locator> {
  const name = target.name?.trim() || target.text?.trim();
  const found: Array<() => Locator> = [];
  if (!name) return found;

  if (intent === "check" || intent === "click") {
    found.push(() => page.getByText(name, { exact: true }));
  }
  if (target.role && target.name) {
    const role = target.role as Parameters<Page["getByRole"]>[0];
    found.push(() => page.getByRole(role, { name, exact: false }));
  }
  return found;
}

function relatedRoles(role: string | undefined, intent: Intent): readonly string[] | undefined {
  if (!role) return undefined;
  if ((FILL_ROLES as readonly string[]).includes(role) && (intent === "fill" || intent === "select" || intent === "check")) {
    return FILL_ROLES;
  }
  if ((CLICK_ROLES as readonly string[]).includes(role) && (intent === "click" || intent === "check")) {
    return CLICK_ROLES;
  }
  return undefined;
}

async function relatedFamily(page: Page, target: ElementTarget, intent: Intent): Promise<Locator[]> {
  const name = target.name?.trim();
  const roles = relatedRoles(target.role, intent);
  if (!name || !roles) return [];
  const found: Locator[] = [];
  for (const role of roles) {
    if (role === target.role) continue;
    found.push(...await collect(page, () => page.getByRole(role as Parameters<Page["getByRole"]>[0], { name, exact: true })));
  }
  return found;
}

async function collect(page: Page, locate: () => Locator): Promise<Locator[]> {
  let items: Locator[];
  try {
    items = await locate().all();
  } catch {
    return [];
  }
  const found: Locator[] = [];
  for (const item of items) {
    if (await item.evaluate((el, id) => Boolean(el.closest(`#${id}`)), OVERLAY_ID).catch(() => false)) continue;
    if (await item.isVisible().catch(() => false)) found.push(item);
  }
  return found;
}
