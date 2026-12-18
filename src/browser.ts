import type { Page } from "playwright";
import type { Action, Check } from "./mapper.js";
import { button, clickable, field, locate, openApp, read, reload, count, AssertionFailed,
  expectTextHidden, expectTextVisible, expectVisible } from "./tools.js";
import { checkCleared, verifySource } from "./verify.js";
import { setOverlay } from "./overlay.js";
import { listControls, domHash } from "./discover.js";
import type { ControlRecord } from "./cache.js";

export class DiscoveryGap extends Error {}

/** Single mutation path. The verifier below has no command that writes to the page. */
export function browserSession(page: Page) {
  return {
    open: (url: string) => openApp(page, url),
    overlay: (text: string, phase: string) => setOverlay(page, text, phase),
    delay: (ms: number) => page.waitForTimeout(ms),
    hash: () => domHash(page),
    observe: () => listControls(page),
    read: () => read(page),
    dialogOpen: () => page.locator("dialog[open], [role='dialog'], [role='alertdialog']").filter({visible:true}).count().then(n => n > 0),
    bound: async (control: ControlRecord) => await locate(page, control).count() === 1,
    hintValid: async (control: ControlRecord) => {
      const locator = locate(page, control);
      if (await locator.count() !== 1) return false;
      const live = await locator.evaluate((el) => ({
        tag: el.tagName.toLowerCase(),
        role: el.getAttribute("role") ?? "",
      }));
      if (live.tag !== control.tag) return false;
      const matches = (await listControls(page)).filter((candidate) =>
        candidate.role === control.role &&
        candidate.name === control.name &&
        candidate.inputType === control.inputType &&
        candidate.tag === control.tag);
      return matches.length === 1;
    },
    verifySource: (text: string) => verifySource(page, text),
    async perform(action: Action) {
      if (action.kind === "reload") return reload(page);
      const locator = typeof action.target !== "string" ? locate(page, action.target)
        : action.kind === "click" ? clickable(page, action.target) : field(page, action.target);
      const matches = await locator.count();
      if (matches !== 1) {
        throw new DiscoveryGap(matches > 1 ? `ambiguous ${action.kind} target` : `no ${action.kind} target`);
      }
      // Pin the resolved node. Re-querying the same locator after a fill can miss
      // a textarea whose wrapping label text now includes the typed value.
      const target = await locator.elementHandle();
      if (!target) throw new DiscoveryGap(`no ${action.kind} target`);
      if (action.kind === "click") return target.click();
      if (action.kind === "select") {
        await target.selectOption({label:action.value});
        return;
      }
      await target.fill(action.value);
      if (await target.inputValue() !== action.value) throw new AssertionFailed("field did not retain its value");
    },
    async verify(check: Check) {
      switch (check.kind) {
        case "ready": return expectVisible(page.locator("body"), "page");
        case "form": return expectVisible(page.locator("form:visible"), "one visible form");
        case "cleared": return checkCleared(page.locator("form:visible"));
        case "field": return expectVisible(field(page, check.name), `field "${check.name}"`);
        case "button": return expectVisible(button(page, check.name), `button "${check.name}"`);
        case "heading": return expectVisible(page.getByRole("heading", {name:check.name, exact:true}), `heading "${check.name}"`);
        case "visible": return expectTextVisible(page, check.name);
        case "hidden": return expectTextHidden(page, check.name);
        case "alert":
        case "status": {
          const message = page.getByRole(check.kind)
            .or(page.locator(check.kind === "alert" ? ".error" : ".confirmation"));
          await expectVisible(
            check.message ? message.filter({ hasText: check.message }) : message,
            check.message ? `${check.kind} "${check.message}"` : check.kind,
          );
          return;
        }
        case "region": {
          const region = page.getByRole("region", {name:check.name, exact:true});
          await expectVisible(region, `region "${check.name}"`);
          if (check.empty) {
            const list = region.getByRole("table").or(region.getByRole("list")).or(region.getByRole("grid"));
            if (await count(list)) throw new AssertionFailed("area has visible rows");
          }
        }
      }
    },
  };
}

export type BrowserSession = ReturnType<typeof browserSession>;
