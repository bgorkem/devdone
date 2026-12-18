import { createHash } from "node:crypto";
import type { Page } from "playwright";

/** A control seen on the live page. Names come from the page, not from the CLI. */
export interface ControlCandidate {
  role: string;
  name: string;
  inputType: string;
  inputMode: string;
  tag: string;
  numeric: boolean;
  date: boolean;
  submit: boolean;
  singleLineText: boolean;
  multiline: boolean;
  listLike: boolean;
  inDialog: boolean;
}

export type DiscoverHint = "numeric" | "text" | "submit" | "list" | "button" | "any";

const COLLECT = "button, input, textarea, select, table, ul, ol, [role='list'], [role='grid'], [role='table']";

export async function listControls(page: Page): Promise<ControlCandidate[]> {
  return page.locator(COLLECT).evaluateAll((els) => {
    const out: ControlCandidate[] = [];
    for (const el of els) {
      if (!(el instanceof HTMLElement)) continue;
      if (el.id === "__devdone_step_overlay") continue;
      if (!el.checkVisibility({ visibilityProperty: true })) continue;
      const tag = el.tagName.toLowerCase();
      const inputType = el instanceof HTMLInputElement ? el.type : "";
      const buttonType = el instanceof HTMLButtonElement ? el.type : "";
      const inputMode = (el.getAttribute("inputmode") ?? "").toLowerCase();
      const roleAttr = el.getAttribute("role");
      let role = roleAttr ?? "";
      if (!role) {
        if (tag === "button") role = "button";
        else if (tag === "select") role = "combobox";
        else if (tag === "textarea" || tag === "input") role = "textbox";
        else if (tag === "table") role = "table";
        else if (tag === "ul" || tag === "ol") role = "list";
      }
      let name = el.getAttribute("aria-label") ?? "";
      if (!name && (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement)) {
        const labels = el.labels ? Array.from(el.labels) : [];
        name = labels.map((label) => label.innerText).join(" ").trim();
        if (!name) name = el.getAttribute("placeholder") ?? "";
      } else if (!name && (tag === "button" || tag === "a")) {
        name = el.innerText;
      } else if (!name && tag === "table") {
        name = el.querySelector("caption")?.textContent ?? "";
      }
      name = name.replace(/\s+/g, " ").trim();
      const date = inputType === "date" || inputType === "datetime-local" || inputType === "time";
      const numeric = inputMode === "decimal" || inputMode === "numeric" || inputType === "number";
      const hidden = inputType === "hidden" || el.getAttribute("type") === "hidden";
      if (hidden) continue;
      out.push({
        role,
        name,
        inputType: inputType || buttonType,
        inputMode,
        tag,
        numeric,
        date,
        submit: buttonType === "submit" || inputType === "submit",
        singleLineText:
          tag === "input" &&
          !numeric &&
          !date &&
          !["hidden", "submit", "button", "checkbox", "radio", "file", "image", "range"].includes(inputType),
        multiline: tag === "textarea",
        listLike: tag === "table" || tag === "ul" || tag === "ol" || role === "list" || role === "grid" || role === "table",
        inDialog: Boolean(el.closest("dialog[open], [role='dialog'], [role='alertdialog']")),
      });
    }
    return out;
  });
}

/** Hash of roles, accessible names, and input types. Values are not included. */
export async function domHash(page: Page): Promise<string> {
  const controls = await listControls(page);
  const shape = controls
    .map((control) => `${control.role}|${control.name}|${control.inputType}|${control.tag}`)
    .sort()
    .join("\n");
  return createHash("sha256").update(shape).digest("hex");
}

export function chooseControl(
  candidates: ControlCandidate[],
  purpose: string,
  hint: DiscoverHint,
): ControlCandidate | "ambiguous" | "none" {
  if (candidates.length === 0) return "none";
  const pool = filterByHint(candidates, hint);
  if (pool.length === 1) return pool[0]!;
  if (pool.length > 1) return rankWinner(pool, purpose) ?? "ambiguous";
  return rankWinner(candidates, purpose) ?? "ambiguous";
}

/** Highest name overlap first, for the single disambiguation call. */
export function rankCandidates(candidates: ControlCandidate[], purpose: string, hint: DiscoverHint): ControlCandidate[] {
  const pool = filterByHint(candidates, hint);
  const source = pool.length > 0 ? pool : candidates;
  return [...source].sort((a, b) => nameScore(b, purpose) - nameScore(a, purpose) || a.name.localeCompare(b.name));
}

function filterByHint(candidates: ControlCandidate[], hint: DiscoverHint): ControlCandidate[] {
  if (hint === "numeric") return candidates.filter((c) => c.numeric);
  if (hint === "submit") return candidates.filter((c) => c.submit);
  if (hint === "list") return candidates.filter((c) => c.listLike);
  if (hint === "button") return candidates.filter((c) => c.role === "button");
  if (hint === "text") {
    const single = candidates.filter((c) => c.singleLineText);
    if (single.length) return single;
    return candidates.filter((c) => c.multiline);
  }
  return candidates;
}

function rankWinner(candidates: ControlCandidate[], purpose: string): ControlCandidate | undefined {
  const ranked = [...candidates].sort((a, b) => nameScore(b, purpose) - nameScore(a, purpose));
  const best = ranked[0];
  const second = ranked[1];
  if (!best) return undefined;
  const bestScore = nameScore(best, purpose);
  const secondScore = second ? nameScore(second, purpose) : 0;
  if (bestScore >= 50 && bestScore - secondScore >= 10) return best;
  return undefined;
}

function nameScore(candidate: ControlCandidate, purpose: string): number {
  const left = norm(purpose);
  const right = norm(candidate.name);
  if (!left || !right) return 0;
  if (left === right) return 100;
  if (left.includes(right) || right.includes(left)) return 70;
  const words = new Set(left.split(" ").filter((word) => word.length > 2));
  let score = 0;
  for (const word of right.split(" ")) {
    if (words.has(word)) score += 20;
  }
  return score;
}

function norm(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}
