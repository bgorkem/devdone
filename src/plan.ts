import type { ControlRecord } from "./cache.js";
import type { DiscoverHint } from "./discover.js";
import type { StructuredStep } from "./model.js";
import { DiscoveryGap, type BrowserSession } from "./browser.js";

export const ACTION_LIMIT = 8;
const EFFECT_MS = 3000;

type Bind = (purpose: string, hint: DiscoverHint) => Promise<ControlRecord>;

/** Bind one add request to whatever the live page currently offers, then act. */
export async function executeObservedAdd(
  page: BrowserSession,
  step: StructuredStep,
  bind: Bind,
  budget: { left: number },
): Promise<void> {
  const value = step.item?.value;
  if (typeof value !== "number") throw new DiscoveryGap("add-item needs a numeric value");

  const take = () => {
    if (budget.left <= 0) throw new DiscoveryGap("action budget exhausted");
    budget.left -= 1;
  };

  take();
  const valueControl = await bind(step.fields?.value?.purpose ?? "value-field", "numeric");
  await page.perform({ kind: "fill", target: valueControl, value: String(value) });

  if (step.item?.name) {
    take();
    const nameControl = await bind(step.fields?.name?.purpose ?? "name-field", "text");
    await page.perform({ kind: "fill", target: nameControl, value: step.item.name });
  }

  const beforeButtons = buttonNames(await page.observe());
  take();
  const submit = await bind(step.target?.purpose ?? "submit-add", "submit");
  await page.perform({ kind: "click", target: submit });
  await waitForItem(page, String(value), step.item?.name, beforeButtons, take);
}

function buttonNames(controls: { role: string; name: string }[]): Set<string> {
  return new Set(controls.filter((control) => control.role === "button" && control.name).map((control) => control.name));
}

async function waitForItem(
  page: BrowserSession,
  value: string,
  name: string | undefined,
  beforeButtons: Set<string>,
  take: () => void,
): Promise<void> {
  const start = Date.now();
  let confirmed = false;
  while (Date.now() - start < EFFECT_MS) {
    if (!confirmed) {
      const revealed = (await page.observe()).filter(
        (control) => control.role === "button" && control.name && !beforeButtons.has(control.name),
      );
      if (revealed.length > 1) throw new DiscoveryGap("ambiguous control for revealed action");
      if (revealed.length === 1) {
        take();
        await page.perform({ kind: "click", target: revealed[0]!.name });
        confirmed = true;
      }
    }
    const text = await page.read();
    if (text.includes(value) && (!name || text.includes(name))) return;
    await page.delay(50);
  }
  throw new DiscoveryGap("action had no observable effect");
}
