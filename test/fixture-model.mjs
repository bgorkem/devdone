/** Stand-in for the chat model. Not part of the CLI. */

export function financeFixture() {
  let calls = 0;
  return {
    get calls() {
      return calls;
    },
    async complete(req) {
      calls += 1;
      if (req.kind === "disambiguate") return { json: { unresolved: true }, tokens: 5 };
      const text = req.text ?? "";
      const added = /^£(\d+(?:\.\d{1,2})?) ([A-Za-z][A-Za-z ]*?) (?:is|was) added$/i.exec(text);
      if (added) {
        return {
          json: {
            intent: "add-item",
            item: { name: added[2].trim(), value: Number(added[1]), unit: "pound" },
            fields: { value: { purpose: "value-field" }, name: { purpose: "name-field" } },
            target: { purpose: "submit-add" },
          },
          tokens: 20,
        };
      }
      const rows = /^the list shows (\d+) rows?$/i.exec(text);
      if (rows) {
        return {
          json: { intent: "row-count", expected: Number(rows[1]), target: { purpose: "list" } },
          tokens: 10,
        };
      }
      return { json: { unresolved: true }, tokens: 5 };
    },
  };
}
