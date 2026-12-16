import type { BrowserContext, Page } from "playwright";

const OVERLAY_ID = "__devdone_step_overlay";

/**
 * Install the step overlay for every document in this context.
 * It is a single fixed-position element (out of document flow, so no layout
 * impact) that survives page loads; later calls only swap its contents.
 */
export async function installOverlay(context: BrowserContext): Promise<void> {
  await context.addInitScript((id: string) => {
    type W = { __devdoneOverlayText?: string; __devdoneOverlayPrefix?: string; __devdoneOverlayHidden?: boolean };
    const w = window as unknown as W;
    const render = (el: HTMLElement) => {
      const prefix = w.__devdoneOverlayPrefix ?? "";
      const text = w.__devdoneOverlayText ?? "";
      el.replaceChildren();
      if (prefix) {
        const b = document.createElement("strong");
        b.textContent = prefix;
        el.append(b, document.createTextNode(" \u00b7 " + text));
      } else {
        el.append(document.createTextNode(text));
      }
      el.style.display = w.__devdoneOverlayHidden || !(text || prefix) ? "none" : "block";
    };
    const ensure = () => {
      if (!document.documentElement) return;
      let el = document.getElementById(id);
      if (!el) {
        el = document.createElement("div");
        el.id = id;
        el.setAttribute("data-devdone-overlay", "");
        el.style.cssText = [
          "position:fixed",
          "top:12px",
          "right:12px",
          "z-index:2147483647",
          "pointer-events:none",
          "max-width:40vw",
          "padding:6px 10px",
          "border-radius:6px",
          "background:rgba(17,24,39,0.85)",
          "color:#fff",
          "font:13px/1.4 system-ui,sans-serif",
          "white-space:nowrap",
          "overflow:hidden",
          "text-overflow:ellipsis",
        ].join(";");
        document.documentElement.appendChild(el);
      }
      render(el);
    };
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", ensure, { once: true });
    } else {
      ensure();
    }
  }, OVERLAY_ID);
}

/** Update the overlay in place: optional bold prefix (e.g. "Then") followed by the text. */
export async function setOverlay(page: Page, text: string, prefix = ""): Promise<void> {
  await page
    .evaluate(
      ({ id, text, prefix }) => {
        type W = { __devdoneOverlayText?: string; __devdoneOverlayPrefix?: string; __devdoneOverlayHidden?: boolean };
        const w = window as unknown as W;
        w.__devdoneOverlayText = text;
        w.__devdoneOverlayPrefix = prefix;
        w.__devdoneOverlayHidden = false;
        const el = document.getElementById(id);
        if (!el) {
          // Init script has not run yet (e.g. before the first load); it will create the element.
          return;
        }
        // Same element every time: only its contents are swapped.
        el.replaceChildren();
        if (prefix) {
          const b = document.createElement("strong");
          b.textContent = prefix;
          el.append(b, document.createTextNode(" \u00b7 " + text));
        } else {
          el.append(document.createTextNode(text));
        }
        el.style.display = "block";
      },
      { id: OVERLAY_ID, text, prefix },
    )
    .catch(() => {});
}

/** Hide the overlay cleanly at the end of the run, including on later loads. */
export async function hideOverlay(page: Page): Promise<void> {
  await page
    .evaluate((id: string) => {
      (window as unknown as { __devdoneOverlayHidden?: boolean }).__devdoneOverlayHidden = true;
      document.getElementById(id)?.remove();
    }, OVERLAY_ID)
    .catch(() => {});
}
