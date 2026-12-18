import type { ClauseName } from "./model.js";
import type { ControlRecord } from "./cache.js";

export type Action =
  | { kind: "reload" }
  | { kind: "fill" | "select"; target: string | ControlRecord; value: string }
  | { kind: "click"; target: string | ControlRecord };

export type Check =
  | { kind: "ready" | "form" | "cleared" }
  | { kind: "field" | "button" | "heading" | "visible" | "hidden"; name: string }
  | { kind: "region"; name: string; empty: boolean }
  | { kind: "alert" | "status"; message?: string };

export type Command = { check: Check } | { action: Action };

/** Rules only compile data. They cannot see a page or perform side effects. */
export function mapRule(clause: ClauseName, text: string): Command | undefined {
  if (clause !== "then") {
    if (/^(the )?(app|page) (is |are )?(opened|shown|loaded|open)$|^(the )?page loads$/i.test(text)) {
      return { check: { kind: "ready" } };
    }
    if (/^(the )?page (is reloaded|reloads)$/i.test(text)) return { action: { kind: "reload" } };
  }
  if (clause !== "when" && /^(the )?form (is )?(opened|shown|loaded|open|visible)$/i.test(text)) {
    return { check: { kind: "form" } };
  }
  if (clause === "given") {
    const empty = /^(?:the )?(?!(?:the )?list\b)([^"]+?)(?: field)? is (?:left )?(?:empty|blank)$/i.exec(text);
    if (empty) return { action: { kind: "fill", target: empty[1]!.trim(), value: "" } };
    const input = /^(?:the )?([^"]+?) (?:is|field is|=) "([^"]*)"$/i.exec(text);
    if (input) return { action: { kind: "fill", target: input[1]!.trim(), value: input[2]! } };
  }
  if (clause === "when") {
    const input = /^(?:I |the user )?(?:enter|type|fill in)s? "([^"]*)" (?:in|into) (?:the )?([^"]+?)(?: field)?$/i.exec(text);
    if (input) return { action: { kind: "fill", target: input[2]!.trim(), value: input[1]! } };
    const click = /^"([^"]+)" (?:is clicked|is pressed)$|^(?:I |the user )?click(?:s)? (?:on )?"([^"]+)"(?: button)?$/i.exec(text);
    if (click) return { action: { kind: "click", target: (click[1] ?? click[2])! } };
    const select = /^(?:I |the user )?select(?:s)? "([^"]+)" (?:in|from|for) (?:the )?([^"]+?)(?: filter| dropdown| field)?$/i.exec(text);
    if (select) return { action: { kind: "select", target: select[2]!.trim(), value: select[1]! } };
  }
  if (clause !== "then") return;
  const heading = /^(?:the )?(?:heading|title) "([^"]+)" is (?:visible|shown|displayed)$/i.exec(text);
  if (heading) return { check: { kind: "heading", name: heading[1]! } };
  const field = /^(?:(?:it|the form|the page) has )?(?:a |an )?(?:field|input)(?: labelled| labeled| called| named)? "([^"]+)"$/i.exec(text);
  if (field) return { check: { kind: "field", name: field[1]! } };
  const button = /^(?:(?:it|the form|the page) has )?(?:a |an |the )?"([^"]+)" button(?: is (?:visible|shown))?$/i.exec(text);
  if (button) return { check: { kind: "button", name: button[1]! } };
  const alert = /^(?:an? )?error(?: message)?(?: "([^"]+)")? is (?:shown|displayed|visible)$/i.exec(text);
  if (alert) return { check: { kind: "alert", message: alert[1] } };
  const status = /^(?:a |the )?confirmation(?: message)?(?: "([^"]+)")? (?:appears|is shown|is displayed|is visible)$/i.exec(text);
  if (status) return { check: { kind: "status", message: status[1] } };
  const visible = /^(?:the )?(?:text )?"([^"]+)" is (not )?(?:visible|shown|displayed)$/i.exec(text);
  if (visible) return { check: { kind: visible[2] ? "hidden" : "visible", name: visible[1]! } };
  const region = /^(?:an? )?(empty )?(?:area|section|region|panel) labelled "([^"]+)" is (?:visible|shown)$/i.exec(text);
  if (region) return { check: { kind: "region", name: region[2]!, empty: !!region[1] } };
  if (/^(?:the )?form (?:is cleared|clears|is reset)$/i.test(text)) return { check: { kind: "cleared" } };
}

export function hasRule(clause: ClauseName, text: string) {
  const pieces = splitConjunctions(text);
  return !!mapRule(clause, text) || (pieces.length > 0 && pieces.every(p => !!mapRule(clause, p)));
}

export function splitConjunctions(text: string): string[] {
  const parts: string[] = [];
  let buf = "";
  for (const token of text.split(/(\s*,?\s+and\s+|,\s+)/i)) {
    if (/^(\s*,?\s+and\s+|,\s+)$/i.test(token) && buf.split('"').length % 2 === 1) {
      parts.push(buf.trim());
      buf = "";
    } else buf += token;
  }
  return [...parts, buf.trim()].filter(Boolean);
}
