/** Compare requirement verdicts with the fixture oracle, including intentional failures. */
export function render({ model, results, count, live }, color = false) {
  const lines = ["", "DevDone benchmark  ·  " + model + (live ? "" : "  ·  simulated provider")];
  const mark = ok => color ? (ok ? "\x1b[32m✓" : "\x1b[31m✗") + "\x1b[0m" : ok ? "✓" : "✗";
  const number = n => n.toLocaleString("en-US");
  const money = n => "$" + (n / 1e6).toFixed(4);
  const sum = key => results.reduce((total, r) => total + (r.telemetry?.[key] ?? 0), 0);
  for (const r of results) {
    const t = r.telemetry;
    lines.push("", mark(r.matches) + " " + r.label + (t ? "  ·  " + number(t.chargedTokens) +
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
