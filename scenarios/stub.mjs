import { createServer } from "node:http";

/** Resolve a control from the observed UI. This simulated provider never receives a fault label. */
function choose(snapshot, [tool, name, value]) {
  if (!name) return { tool };
  const line = snapshot.split("\n").find(s => s.includes('"' + name + '"') && s.includes("[ref="));
  const ref = line?.match(/\[ref=(e\d+)\]/)?.[1];
  if (!ref) throw new Error("Expected a visible control");
  return { tool, ref, value };
}

/** Exercise the same HTTP conversation as a real model with reproducible browser journeys. */
function decide(messages) {
  // Agent follow-ups are plain text and do not advance the browser journey.
  const pages = messages.slice(2).filter(m => m.role === "user" && m.content.startsWith("{"))
    .map(m => JSON.parse(m.content).snapshot);
  const first = pages[0];
  const cards = first.includes("Find a title");
  const finance = first.includes("Finance Tracker");
  const steps = cards ? [["fill","Find a title","Emma"],["click","Reset"]]
    : finance ? [["fill","Amount","20"],["fill","Category","Food"],["click","Add expense"],["reload"]]
    : [["fill","Search pairs","EUR/USD"],["click","Clear filters"],["fill","Pair","NZD/USD"],
      ["select","Group","G10"],["click","Add pair"]];
  if (pages.length <= steps.length) return choose(pages.at(-1), steps[pages.length - 1]);
  const findings = [];
  /** Record only the observation numbers used by this test double. */
  function check(line, requirement, ok, evidence) {
    findings.push({ line, requirement, expected: requirement, evidence,
      observed: ok === null ? "Prerequisite failed" : ok ? "Matched" : "Mismatch",
      verdict: ok === null ? "unclear" : ok ? "pass" : "fail" });
  }
  if (cards) {
    check(1, "Filter and reset", pages[1].includes("Emma") && !pages[1].includes("Middlemarch")
      && pages[2].includes("Middlemarch"), [1,2,3]);
  } else if (finance) {
    for (const i of [3,4]) check(i-2, "Expense and total", pages[i].includes("£20.00, Food")
      && pages[i].includes("Total £20.00"), [1,i+1]);
  } else {
    /** Extract visible currency rows from this fixture's accessible board. */
    const rows = i => pages[i].split("- row [").filter(s => s.includes('- cell "'));
    const found = rows(1).length === 1 && rows(1)[0].includes("EUR/USD") && pages[1].includes("Showing 1 of 5");
    const reset = rows(2).length === 5 && pages[2].includes("Showing 5 of 5");
    check(1, "Search", found, [1,2]);
    check(2, "Reset", found ? reset : null, [2,3]);
    check(3, "Addition", reset ? rows(5).length === 6 && rows(5).some(s => s.includes("NZD/USD") && s.includes("Group G10"))
      && pages[5].includes("Showing 6 of 6") : null, [3,4,5,6]);
  }
  return { tool: "finish", findings };
}

/** Bind only on loopback with the dummy key. The caller closes the server after the suite. */
export async function stub() {
  const server = createServer(async (req, res) => {
    try {
      let body = "";
      for await (const chunk of req) body += chunk;
      const content = JSON.stringify(decide(JSON.parse(body).messages));
      res.end(JSON.stringify({ choices: [{ finish_reason: "stop", message: { content } }],
        usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 } }));
    } catch { res.writeHead(400).end(); }
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  return { server, env: { DEVDONE_MODEL: "offline-stub", DEVDONE_MODEL_API_KEY: "local",
    DEVDONE_MODEL_BASE_URL: "http://127.0.0.1:" + server.address().port,
    DEVDONE_EXPLORE_USD_PER_MILLION: "1", DEVDONE_EXPLORE_MAX_CENTS: "100", DEVDONE_MODEL_BUDGET_TOKENS: "200000" } };
}
