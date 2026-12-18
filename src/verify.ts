import type { Locator, Page } from "playwright";
import { measureBar } from "./bars.js";
import { AssertionFailed, count, expectVisible } from "./tools.js";

/** Reject an unsupported expectation rather than substituting a model's easier check. */
export async function verifySource(page: Page, text: string) {
  const list = /^(?:the )?list (?:shows|contains) (?:(\d+) rows?|"([^"]+)")$/i.exec(text);
  if (list) {
    const collection = page.getByRole("list").or(page.getByRole("table")).or(page.getByRole("grid"));
    if (list[1] !== undefined) {
      const actual = await count(collection);
      if (actual !== Number(list[1])) throw new AssertionFailed(`row count is ${actual}, not ${list[1]}`);
    } else {
      await expectVisible(collection, "one visible list or table");
      const items = collection.getByRole("row").or(collection.getByRole("listitem"));
      const matches = await items.evaluateAll((rows, expected) => rows.some(row => {
        const cells = row.querySelectorAll("td, [role=cell], [role=gridcell]");
        return Array.from(cells.length ? cells : [row]).some(cell =>
          cell instanceof HTMLElement && cell.checkVisibility({visibilityProperty:true}) &&
          cell.innerText.trim() === expected);
      }), list[2]!);
      if (!matches) throw new AssertionFailed(`no row contains "${list[2]}"`);
    }
    return {status:"ok"} as const;
  }

  const sameRow = /^(?:the )?"([^"]+)" row (?:shows|contains) "([^"]+)"$/i.exec(text);
  if (sameRow) {
    const collection = page.getByRole("list").or(page.getByRole("table")).or(page.getByRole("grid"));
    await expectVisible(collection, "one visible list or table");
    const items = collection.getByRole("row").or(collection.getByRole("listitem"));
    const matches = await items.evaluateAll((rows, expected) => rows.some(row => {
      if (!(row instanceof HTMLElement) || !row.checkVisibility({visibilityProperty:true})) return false;
      const cells = row.querySelectorAll("th, td, [role=cell], [role=gridcell], [role=rowheader], [role=columnheader]");
      if (cells.length) {
        const values = Array.from(cells).map(cell =>
          cell instanceof HTMLElement ? cell.innerText.replace(/\s+/g, " ").trim() : "");
        return values.includes(expected[0]!) && values.includes(expected[1]!);
      }
      const text = row instanceof HTMLElement ? row.innerText.replace(/\s+/g, " ").trim() : "";
      const token = (value: string) => new RegExp(`(?:^|\\s)${value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:\\s|$)`);
      return token(expected[0]!).test(text) && token(expected[1]!).test(text);
    }), [sameRow[1]!, sameRow[2]!] as const);
    if (!matches) throw new AssertionFailed(`no row contains both "${sameRow[1]}" and "${sameRow[2]}"`);
    return {status:"ok"} as const;
  }

  const bar = /^(?:the )?(?:bar for (?:"([^"]+)"|([\p{L}][\p{L} -]*?))|((?:"[^"]+"|[\p{L}][\p{L} -]*?)) bar) (?:shows|reads|is) (\p{Sc}?)(-?\d[\d,]*(?:\.\d+)?)$/iu.exec(text);
  if (bar) {
    const category = (bar[1] ?? bar[2] ?? bar[3] ?? "").replace(/^"|"$/g, "").trim();
    const expected = Number((bar[5] ?? "").replace(/,/g, ""));
    const reading = await measureBar(page, category);
    if ("gap" in reading) return { status: "unmapped", detail: reading.gap } as const;
    if (Math.abs(reading.amount - expected) > reading.precision) {
      throw new AssertionFailed(`measured ${category} bar as ${reading.amount.toFixed(2)}, expected ${bar[4] ?? ""}${expected}`);
    }
    return { status: "ok" } as const;
  }

  const number = /^(?:the )?([\p{L}][\p{L} -]*?) (?:is|reads|equals) (\p{Sc}?)(-?\d+(?:\.\d+)?)$/iu.exec(text);
  if (number) {
    const [, name, unit, expected] = number;
    // The label grammar above excludes regex metacharacters. Match by label only,
    // never using the expected number to choose between two possible subjects.
    const target = page.getByText(new RegExp(`^${name}(?:\\s|:)`, "i")).filter({visible:true});
    if (await target.count() !== 1) {
      return {status:"unmapped", detail:`no unique visible value for ${name}`} as const;
    }
    const actual = (await target.innerText()).trim();
    const value = new RegExp(`^${name}\\s*:?\\s*(\\p{Sc}?)(-?\\d+(?:\\.\\d+)?)$`, "iu").exec(actual);
    if (!value || (unit && value[1] !== unit) || Number(value[2]) !== Number(expected)) {
      throw new AssertionFailed(`read "${actual}", expected ${name} ${unit}${expected}`);
    }
    return {status:"ok"} as const;
  }
  return undefined;
}

export async function checkCleared(form: Locator) {
  await expectVisible(form, "one visible form");
  const fields = form.locator("input:not([type=submit],[type=button],[type=reset],[type=hidden]), textarea, select");
  const cleared = await fields.evaluateAll(elements => elements.length > 0 && elements.every(el => {
    if (el instanceof HTMLInputElement && ["checkbox","radio"].includes(el.type)) return !el.checked;
    if (el instanceof HTMLSelectElement) return Array.from(el.selectedOptions).every(o => !o.value);
    return (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) && el.value === "";
  }));
  if (!cleared) throw new AssertionFailed("form has no fields or is not cleared");
}
