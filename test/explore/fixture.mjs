// Synthetic controls with the same visible outcomes as the handover.
export function fixture(fault = "healthy") {
  return `<!doctype html><main data-ready="true">
    <button aria-pressed="true">All</button>
    <label>Search pairs<input id="query"></label>
    <button id="reset">Clear filters</button>
    <label>Pair<input id="pair"></label>
    <label>Group<select id="group"><option>Cross</option><option>G10</option></select></label>
    <button id="add">Add pair</button>
    <output aria-label="Watchlist count"></output>
    <table data-complete="true">
      <thead><tr><th>Pair</th><th>Group</th></tr></thead>
      <tbody></tbody>
    </table>
  </main>
  <script>
    const fault = ${JSON.stringify(fault)};
    const pairs = ["EUR/USD","GBP/USD","USD/JPY","USD/CHF","EUR/GBP"]
      .map((symbol, i) => [symbol, i === 4 ? "Cross" : "G10"]);
    const query = document.querySelector("#query");
    const table = document.querySelector("table");
    function render() {
      const matches = pairs.filter(([symbol]) => !query.value || fault === "ignoreQuery"
        || symbol === (fault === "wrongSymbol" ? "GBP/USD" : query.value));
      document.querySelector("output").textContent = "Showing " + matches.length + " of " + pairs.length + " pairs";
      const body = table.tBodies[0];
      body.replaceChildren();
      const rows = fault === "statusOnly" ? pairs : fault === "ghostCount" ? matches.slice(0,5) : matches;
      for (const cells of rows) {
        const row = body.insertRow();
        for (const text of cells) row.insertCell().textContent = text;
      }
    }
    query.oninput = () => {
      if (fault === "crash") throw Error("page failure");
      if (fault === "lostInput") query.value = "";
      render();
      if (fault === "transient") setTimeout(() => {
        document.querySelector("output").textContent = "Showing 5 of 5 pairs";
      }, 75);
    };
    document.querySelector("#reset").onclick = () => {
      if (fault !== "noopClear") query.value = "";
      render();
    };
    document.querySelector("#add").onclick = () => {
      pairs.push([document.querySelector("#pair").value,
        fault === "wrongGroup" ? "Cross" : document.querySelector("#group").value]);
      render();
    };
    render();
    if (fault === "ambiguous") query.parentElement.after(query.parentElement.cloneNode(true));
    if (fault === "incomplete") table.dataset.complete = "false";
    if (fault === "twoTables") table.after(table.cloneNode(true));
    if (fault === "missing") table.remove();
    if (fault === "virtual") table.setAttribute("aria-rowcount", "100");
    if (fault === "placeholder") table.tBodies[0].innerHTML = '<tr><td colspan="2">Loading</td></tr>';
    if (fault === "wrongRole") document.querySelector("#reset").outerHTML = "<p>Clear filters</p>";
    if (fault === "delayed") {
      document.querySelector("main").dataset.ready = "false";
      setTimeout(() => { document.querySelector("main").dataset.ready = "true"; }, 125);
    }
  </script>`;
}
