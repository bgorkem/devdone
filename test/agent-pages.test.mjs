import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { agentMapper } from "../dist/agent.js";
import { startProofSession } from "../dist/capture.js";
import { criteriaKey, emptyCache, pieceKey } from "../dist/cache.js";
import { domHash } from "../dist/discover.js";
import { Budget, ModelFailure } from "../dist/model.js";
import { parseCriteria } from "../dist/parse-criteria.js";
import { count, locate } from "../dist/tools.js";

const hello = pathToFileURL(path.resolve("test/fixtures/hello.html")).href;
const twoFields = pathToFileURL(path.resolve("test/fixtures/two-fields.html")).href;
const note = pathToFileURL(path.resolve("test/fixtures/note.html")).href;
const twoLists = pathToFileURL(path.resolve("test/fixtures/two-lists.html")).href;

async function run(url, criterion, ctx) {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  try {
    return await agentMapper.run(page, { url, cache: emptyCache(), ...ctx }, criterion);
  } finally {
    await browser.close();
  }
}

test("a model timeout falls back to a generic rule", async () => {
  const [criterion] = parseCriteria('Given the page loads, when the page is reloaded, then the text "Hello" is visible.');
  const result = await run(hello, criterion, {
    model: {
      async complete() {
        throw new ModelFailure("timed out");
      },
    },
    budget: new Budget(8000),
  });
  assert.equal(result.verdict, "pass", result.detail);
  assert.ok((result.modelCalls ?? 0) >= 1);
});

test("a model timeout on an unknown phrase is an unmapped model failure", async () => {
  const [criterion] = parseCriteria('Given the page loads, when 2 widgets were added, then the text "Hello" is visible.');
  const result = await run(hello, criterion, {
    model: {
      async complete() {
        throw new ModelFailure("timed out");
      },
    },
    budget: new Budget(8000),
  });
  assert.equal(result.verdict, "unmapped");
  assert.match(result.detail ?? "", /^model failure: timed out$/);
  assert.ok((result.modelCalls ?? 0) >= 1);
});

test("the token budget stops further model calls and the rule still runs", async () => {
  const [criterion] = parseCriteria('Given the page loads, when the page is reloaded, then the text "Hello" is visible.');
  let calls = 0;
  const result = await run(hello, criterion, {
    budget: new Budget(60),
    model: {
      async complete(req) {
        calls += 1;
        if (req.text === "the page is reloaded") return { json: { intent: "reload" }, tokens: 50 };
        return { json: { unresolved: true }, tokens: 10 };
      },
    },
  });
  assert.equal(result.verdict, "pass", result.detail);
  assert.equal(calls, 2);
});

test("an ambiguous control is confirmed once by the model", async () => {
  const [criterion] = parseCriteria('Given the page loads, when 2 widgets were added, then the text "2/widgets" is visible.');
  let disambiguations = 0;
  const result = await run(twoFields, criterion, {
    budget: new Budget(8000),
    model: {
      async complete(req) {
        if (req.kind === "disambiguate") {
          disambiguations += 1;
          const wanted = req.purpose === "value-field" ? "Title" : "Subtitle";
          const found = (req.candidates ?? []).find((candidate) => candidate.name === wanted);
          if (!found) return { json: { unresolved: true }, tokens: 1 };
          return { json: { index: found.index }, tokens: 1 };
        }
        if (req.text === "2 widgets were added") {
          return {
            json: {
              intent: "add-item",
              item: { name: "widgets", value: 2, unit: "item" },
              fields: { value: { purpose: "value-field" }, name: { purpose: "name-field" } },
              target: { purpose: "submit-add" },
            },
            tokens: 5,
          };
        }
        return { json: { unresolved: true }, tokens: 1 };
      },
    },
  });
  assert.equal(result.verdict, "pass", result.detail);
  assert.equal(disambiguations, 2);
  assert.ok((result.modelCalls ?? 0) >= disambiguations);
});

test("a malformed cached step does not pass, and a Then action is not replayed", async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  try {
    await page.goto(hello);
    const hash = await domHash(page);
    const unknown = parseCriteria("Given the page loads, then the widget count is 4.")[0];
    const visible = parseCriteria('Given the page loads, then the text "Hello" is visible.')[0];
    const cache = emptyCache();
    cache.entries.push({ domHash: hash, appVersion: null, controls: [] });
    cache.scenarios = {
      [criteriaKey(unknown.raw)]: {
        pieces: { [pieceKey("then", unknown.then[0])]: { intent: "dance" } },
      },
      [criteriaKey(visible.raw)]: {
        pieces: { [pieceKey("then", visible.then[0])]: { intent: "click", target: { name: "Save" } } },
      },
    };
    const missed = await agentMapper.run(page, { url: hello, cache, budget: new Budget(8000) }, unknown);
    assert.equal(missed.verdict, "unmapped", missed.detail);
    const kept = await agentMapper.run(page, { url: hello, cache, budget: new Budget(8000) }, visible);
    assert.equal(kept.verdict, "pass", kept.detail);
  } finally {
    await browser.close();
  }
});

test("a cached step with no matching control is unmapped, not a failed assertion", async () => {
  const [criterion] = parseCriteria('Given the page loads, when 2 widgets were added, then the text "Hello" is visible.');
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  try {
    await page.goto(hello);
    const cache = emptyCache();
    cache.entries.push({ domHash: await domHash(page), appVersion: null, controls: [] });
    cache.scenarios = {
      [criteriaKey(criterion.raw)]: {
        pieces: {
          [pieceKey("when", criterion.when[0])]: {
            clause: "when",
            intent: "add-item",
            item: { name: "widgets", value: 2 },
            fields: { value: { purpose: "value-field" }, name: { purpose: "name-field" } },
            target: { purpose: "submit-add" },
          },
        },
      },
    };
    const result = await agentMapper.run(page, { url: hello, cache, budget: new Budget(8000) }, criterion);
    assert.equal(result.verdict, "unmapped", result.detail);
    assert.match(result.detail ?? "", /control/);
  } finally {
    await browser.close();
  }
});

test("a changed DOM hash keeps the parsed step and reports rediscovery", async () => {
  const [criterion] = parseCriteria(
    'Given the page loads, when the form is submitted, then the text "/" is visible.',
  );
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  try {
    await page.goto(twoFields);
    const hash = await domHash(page);
    const cache = emptyCache();
    cache.entries.push({
      domHash: `stale-${hash}`,
      appVersion: null,
      controls: [
        {
          purpose: "submit-add",
          role: "button",
          label: "Save",
          name: "Save",
          inputType: "submit",
          tag: "button",
          listLike: false,
          selector: { by: "role", role: "button", name: "Save" },
        },
      ],
    });
    cache.scenarios = {
      [criteriaKey(criterion.raw)]: {
        pieces: {
          [pieceKey("when", criterion.when[0])]: {
            clause: "when",
            intent: "click",
            target: { purpose: "submit-add" },
          },
        },
      },
    };
    const result = await agentMapper.run(
      page,
      {
        url: twoFields,
        cache,
        budget: new Budget(8000),
        model: {
          async complete() {
            throw new Error("parsed steps should survive a DOM change");
          },
        },
      },
      criterion,
    );
    assert.equal(result.verdict, "pass", result.detail);
    assert.equal(result.modelCalls ?? 0, 0);
    assert.match(result.detail ?? "", /rediscovered:/);
  } finally {
    await browser.close();
  }
});

test("a stale control hint is revalidated against the live page", async () => {
  const [criterion] = parseCriteria(
    'Given the page loads, when the form is submitted, then the text "/" is visible.',
  );
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  try {
    await page.goto(twoFields);
    const cache = emptyCache();
    cache.entries.push({
      domHash: await domHash(page),
      appVersion: null,
      controls: [
        {
          purpose: "submit-add",
          role: "button",
          label: "Save",
          name: "Save",
          inputType: "text",
          tag: "button",
          listLike: false,
          selector: { by: "role", role: "button", name: "Save" },
        },
      ],
    });
    cache.scenarios = {
      [criteriaKey(criterion.raw)]: {
        pieces: {
          [pieceKey("when", criterion.when[0])]: {
            clause: "when",
            intent: "click",
            target: { purpose: "submit-add" },
          },
        },
      },
    };
    const result = await agentMapper.run(
      page,
      {
        url: twoFields,
        cache,
        budget: new Budget(8000),
        model: {
          async complete() {
            throw new Error("a stale hint should rebind without asking the model to reparse");
          },
        },
      },
      criterion,
    );
    assert.equal(result.verdict, "pass", result.detail);
    assert.equal(result.modelCalls ?? 0, 0);
    assert.match(result.detail ?? "", /rediscovered: submit-add/);
    assert.equal(cache.entries[0].controls.find((control) => control.purpose === "submit-add")?.inputType, "submit");
  } finally {
    await browser.close();
  }
});

test("a cached unnamed list hint cannot bind a different collection", async () => {
  const [criterion] = parseCriteria(
    'Given the page loads, when the form is submitted, then the text "Hello" is visible.',
  );
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  try {
    await page.goto(twoLists);
    const cache = emptyCache();
    cache.entries.push({
      domHash: await domHash(page),
      appVersion: null,
      controls: [
        {
          purpose: "list",
          role: "list",
          label: "",
          name: "",
          inputType: "",
          tag: "ul",
          listLike: true,
          selector: { by: "role", role: "list", name: "" },
        },
      ],
    });
    cache.scenarios = {
      [criteriaKey(criterion.raw)]: {
        pieces: {
          [pieceKey("when", criterion.when[0])]: {
            clause: "when",
            intent: "click",
            target: { purpose: "list" },
          },
        },
      },
    };
    const result = await agentMapper.run(page, { url: twoLists, cache, overlay: false, budget: new Budget(8000) }, criterion);
    assert.notEqual(result.verdict, "pass", result.detail);
    assert.equal(await page.locator("ol li").count(), 1);
  } finally {
    await browser.close();
  }
});

test("a fresh context does not keep what the previous page saved", async () => {
  const session = await startProofSession({ outDir: ".devdone/isolation", video: false });
  try {
    const first = await session.openPage();
    await first.page.goto(note);
    await first.page.getByLabel("Note").fill("kept");
    await first.page.getByRole("button", { name: "Save" }).click();
    assert.equal(await first.page.locator("#out").innerText(), "kept");
    await first.close();

    const second = await session.openPage();
    await second.page.goto(note);
    assert.equal(await second.page.locator("#out").innerText(), "");
    await second.close();
  } finally {
    await session.close();
  }
});

test("a cached grid hint locates the grid, not a nearby table", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent(`
      <table><tbody><tr><td>other</td></tr></tbody></table>
      <div role="grid" aria-label="Parts"><div role="row"><div role="gridcell">bolts</div></div></div>
    `);
    const grid = { role: "grid", name: "Parts", tag: "div", listLike: true };
    assert.equal(await locate(page, grid).count(), 1);
    assert.equal(await locate(page, { role: "table", name: "", tag: "table", listLike: true }).count(), 1);
  } finally {
    await browser.close();
  }
});

test("nested list items do not inflate the parent count", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent('<ul aria-label="outer"><li>A<ul><li>B</li></ul></li></ul>');
    assert.equal(await count(page.getByRole("list", {name:"outer"})), 1);
  } finally {
    await browser.close();
  }
});

test("Then is verified from source without asking the model for an action", async () => {
  const [criterion] = parseCriteria('Given the page loads, then the text "Hello" is visible.');
  const requests = [];
  const result = await run(hello, criterion, {
    budget: new Budget(8000),
    model: {
      async complete(req) {
        requests.push(req.clause);
        if (req.clause === "then") return { json: { intent: "click", target: { name: "Save" } }, tokens: 1 };
        return { json: { unresolved: true }, tokens: 1 };
      },
    },
  });
  assert.equal(result.verdict, "pass", result.detail);
  assert.deepEqual(requests, ["given"]);
});
