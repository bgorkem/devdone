import assert from "node:assert/strict";
import { test } from "node:test";
import { chooseControl } from "../dist/discover.js";

function control(partial) {
  return {
    role: "textbox",
    name: "",
    inputType: "text",
    inputMode: "",
    tag: "input",
    numeric: false,
    date: false,
    submit: false,
    singleLineText: false,
    multiline: false,
    listLike: false,
    inDialog: false,
    ...partial,
  };
}

const amount = control({ name: "Amount", numeric: true, inputMode: "decimal" });
const category = control({ name: "Category", singleLineText: true });
const note = control({ name: "Note", tag: "textarea", multiline: true, inputType: "" });
const date = control({ name: "Date", date: true, inputType: "date" });
const add = control({ name: "Add expense", role: "button", tag: "button", inputType: "submit", submit: true });
const clear = control({ name: "Clear all", role: "button", tag: "button", inputType: "button" });
const table = control({ name: "", role: "table", tag: "table", listLike: true, inputType: "" });
const form = [amount, category, note, date, add, clear, table];

test("unique structure picks value, name, submit, and list without using those labels", () => {
  assert.equal(chooseControl(form, "value-field", "numeric"), amount);
  assert.equal(chooseControl(form, "name-field", "text"), category);
  assert.equal(chooseControl(form, "submit-add", "submit"), add);
  assert.equal(chooseControl(form, "list", "list"), table);
});

test("two single-line fields are ambiguous", () => {
  const title = control({ name: "Title", singleLineText: true });
  const subtitle = control({ name: "Subtitle", singleLineText: true });
  assert.equal(chooseControl([title, subtitle], "name-field", "text"), "ambiguous");
});

test("no controls is none", () => {
  assert.equal(chooseControl([], "value-field", "numeric"), "none");
});
