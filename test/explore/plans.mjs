import { compile } from "../../dist/explore/contracts.js";

const read = (id, kind, expected, name, requires = []) =>
  ({ id, kind, expected, requires, ...(name ? { name } : {}) });
const status = (id, shown, total, requires) =>
  read(id, "text", `Showing ${shown} of ${total} pairs`, "Watchlist count", requires);
const claim = (id, ...mandatory) => ({ id, mandatory });
const initial = {
  id: "initial", requires: [], reads: [
    read("empty", "value", "", "Search pairs"),
    read("all", "pressed", true, "All"),
    status("startText", 5, 5),
    read("five", "rowCount", 5),
  ],
};
const setup = initial.reads.map(r => r.id);

export const search = compile({
  source: "Search for EUR/USD and show one matching pair. Clear filters to restore all five pairs.",
  stages: [
    initial,
    { id: "filter", requires: setup, action: { op: "fill", name: "Search pairs", value: "EUR/USD" },
      reads: [
        read("query", "value", "EUR/USD", "Search pairs"),
        read("active", "pressed", true, "All"),
        status("filteredText", 1, 5, ["query", "active"]),
        read("one", "rowCount", 1, null, ["query", "active"]),
        read("symbol", "rowContains", ["EUR/USD"], null, ["query", "active"]),
      ] },
    { id: "clear", requires: ["filteredText", "one", "symbol"], action: { op: "click", name: "Clear filters" },
      reads: [
        read("cleared", "value", "", "Search pairs"),
        read("restoredAll", "pressed", true, "All"),
        status("restoredText", 5, 5),
        read("restoredRows", "rowCount", 5),
      ] },
  ],
  claims: [
    claim("search", "filteredText", "one", "symbol"),
    claim("reset", "cleared", "restoredAll", "restoredText", "restoredRows"),
  ],
});

export const add = compile({
  source: "Add NZD/USD to G10. Show the new pair and group in the same row and six pairs in total.",
  stages: [
    { ...initial, reads: [...initial.reads, read("absent", "rowAbsent", ["NZD/USD"])] },
    { id: "enter", requires: [...setup, "absent"], action: { op: "fill", name: "Pair", value: "NZD/USD" },
      reads: [read("entered", "value", "NZD/USD", "Pair")] },
    { id: "choose", requires: ["entered"], action: { op: "select", name: "Group", value: "G10" },
      reads: [read("selected", "selectedLabel", "G10", "Group"), read("retained", "value", "NZD/USD", "Pair")] },
    { id: "submit", requires: ["selected", "retained"], action: { op: "click", name: "Add pair" },
      reads: [
        read("newPair", "rowContains", ["NZD/USD", "G10"]),
        read("six", "rowCount", 6),
        status("total", 6, 6, ["newPair"]),
      ] },
  ],
  claims: [claim("addition", "newPair", "six", "total")],
});

export const searchScript = [{ op: "fill", stage: "filter" }, { op: "click", stage: "clear" }];
export const addScript = [{ op: "fill", stage: "enter" }, { op: "select", stage: "choose" }, { op: "click", stage: "submit" }];
