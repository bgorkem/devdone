/** Keep stable IDs in JSON and CSV while naming the app and change in terminal output. */
export function scenarioName(id) {
  const names = {
    cards: "Cards · Book search",
    finance: "Finance Tracker · Expense and reload",
    healthy: "FX Watchlist · Original build",
    ignoreQuery: "FX Watchlist · Search ignores the query",
    noopClear: "FX Watchlist · Clear leaves the query in place",
    statusOnly: "FX Watchlist · Only the counter updates",
    wrongSymbol: "FX Watchlist · Search returns the wrong pair",
    wrongGroup: "FX Watchlist · Pair added to the wrong group",
    ghostCount: "FX Watchlist · Count increases without a new row",
  };
  return names[id] ? names[id] + " (" + id + ")" : id;
}

/** Show whether each verdict matches the expected result, including intentional failures. */
export function render({ model, results, count }, color = false) {
  const lines = ["", "DevDone benchmark  ·  " + model];
  lines.push("✓ matches the expected verdict, including an expected failure    ✗ differs or stopped");
  const mark = ok => color ? (ok ? "\x1b[32m✓" : "\x1b[31m✗") + "\x1b[0m" : ok ? "✓" : "✗";
  const number = n => n.toLocaleString("en-US");
  const money = n => "$" + (n / 1e6).toFixed(4);
  const sum = key => results.reduce((total, r) => total + (r.telemetry?.[key] ?? 0), 0);
  for (const r of results) {
    const t = r.telemetry;
    lines.push("", mark(r.matches) + " " + scenarioName(r.label) + (t ? "  ·  " + number(t.chargedTokens) +
      " tokens  ·  " + money(t.estimatedMicroUsd) + "  ·  " + (t.elapsedMs / 1000).toFixed(2) + "s" : ""));
    if (r.error) lines.push("    Stopped  " + r.error);
    else {
      const names = r.label === "cards" ? ["Filter & reset"] : r.label === "finance" ?
        ["Add expense", "Reload"] : ["Search", "Clear filters", "Add pair"];
      r.expected.forEach((expected, i) => lines.push("    " + mark(expected === r.actual[i]) +
        " " + names[i].padEnd(16) + "Expected " + expected.padEnd(9) + "Actual " + r.actual[i]));
    }
    if (r.dir) lines.push("    " + r.dir);
  }
  lines.push("", model + "  ·  " + results.filter(r => !r.error).length + "/" + count + " completed  ·  " +
    results.filter(r => r.matches).length + "/" + count + " matched",
    number(sum("chargedTokens")) + " tokens  ·  " + number(sum("inputTokens")) + " in (" +
    number(sum("cachedInputTokens")) + " cached)  ·  " + number(sum("outputTokens")) + " out",
    "Estimated " + money(sum("estimatedMicroUsd")) + "  ·  " + (sum("elapsedMs") / 1000).toFixed(2) + "s in verification");
  if (sum("unknown")) lines.push("Includes reservations for " + sum("unknown") + " requests with unknown usage.");
  return lines.join("\n");
}
