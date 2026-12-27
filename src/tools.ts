import type { Page } from "playwright";
import { Stop } from "./model.js";

/** A single browser request. JSON supplied by the model is checked again at dispatch. */
export interface Action { tool: string; ref?: string; value?: string }

/** Capture the accessible page with Playwright's live element references. */
export async function observe(page: Page) {
  const text = await page.locator("body").ariaSnapshot({ mode: "ai" });
  if (text.length > 48000) throw new Stop("Page exceeds observation limit");
  return text;
}

/**
 * Execute one bounded interaction on the latest observation. Only browser-issued
 * references can reach Playwright. Never interpret a model string as code or CSS.
 * An uncertain write ends the run because repeating it could submit twice.
 */
export async function perform(page: Page, action: Action, snapshot: string): Promise<string> {
  const { tool, ref, value } = action;
  if ((ref !== undefined && typeof ref !== "string") || (value !== undefined && typeof value !== "string"))
    return "No action. References and values must be strings.";
  switch (tool) {
    case "observe": case "screenshot": return "Observed";
    case "wait": await page.waitForTimeout(750); return "Waited";
    case "reload": await page.reload({ waitUntil: "load" }); return "Reloaded";
    case "scroll":
      if (value !== "up" && value !== "down") return "No action. Scroll up or down.";
      await page.mouse.wheel(0, value === "up" ? -600 : 600);
      return "Scrolled";
  }
  if (typeof ref !== "string" || !/^e\d+$/.test(ref) || !snapshot.includes("[ref=" + ref + "]"))
    return "No action. Use a current element reference.";
  const target = page.locator("aria-ref=" + ref);
  if (await target.count() !== 1 || !await target.isVisible()) return "No action. Target changed.";
  if (tool === "inspect") return (await target.innerText()).slice(0, 8000);
  if (tool !== "click" && (typeof value !== "string" || value.length > 1024)) return "No action. Supply a string value.";
  try {
    switch (tool) {
      case "click": await target.click(); break;
      case "fill": await target.fill(value!); break;
      case "select": await target.selectOption({ label: value! }); break;
      case "press":
        if (!["Enter", "Escape", "Tab", "Space", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Backspace"].includes(value!))
          return "No action. Unsupported key.";
        await target.press(value!); break;
      default: return "No action. Unknown tool.";
    }
    return "Executed";
  } catch {
    throw new Stop("Browser action failed or uncertain");
  }
}
