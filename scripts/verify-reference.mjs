#!/usr/bin/env node
// Hand-written Playwright checks for the reference Finance Tracker stages.
// Usage: node scripts/verify-reference.mjs <1-7|all> [--headed]
// Builds and serves the checked-out stage of reference/finance-tracker, runs
// that step's acceptance criteria in Chromium and saves screenshots to
// .devdone/reference/step-N/. Read-only towards GitHub: never posts anything.
import { spawn, execFileSync } from "node:child_process";
import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const appDir = path.join(root, "reference/finance-tracker");
const PORT = 4179;
const URL = `http://localhost:${PORT}/`;

const args = process.argv.slice(2);
const headed = args.includes("--headed");
const which = args.find((a) => !a.startsWith("--")) ?? "all";

// ---------- tiny assertion helpers ----------
class CheckFail extends Error {}
function ok(cond, msg) { if (!cond) throw new CheckFail(msg); }
async function visible(locator, msg) {
  try { await locator.first().waitFor({ state: "visible", timeout: 3000 }); }
  catch { throw new CheckFail(msg); }
}
const norm = (s) => (s ?? "").replace(/\s+/g, " ").trim();

async function addExpense(page, amount, category, note = "") {
  await page.getByLabel(/^Amount/).fill(String(amount));
  await page.getByLabel("Category", { exact: true }).selectOption(category);
  if (note) await page.getByLabel(/^Note/).fill(note);
  await page.getByRole("button", { name: "Add expense" }).click();
}
const rows = (page) => page.getByRole("table").locator("tbody tr");
async function totalText(page) {
  return norm(await page.locator(".total").textContent());
}
async function rowTexts(page) {
  return (await rows(page).allTextContents()).map(norm);
}

// ---------- criteria per step ----------
const steps = {
  1: [
    ['Given the app is opened, when the page loads, then the heading "Finance Tracker" is visible.', async (page) => {
      await visible(page.getByRole("heading", { level: 1, name: "Finance Tracker" }), 'heading "Finance Tracker" not visible');
    }],
    ['Given the page loads, then an empty area labelled "Expenses" is visible.', async (page) => {
      await visible(page.getByRole("heading", { name: "Expenses", exact: true }), '"Expenses" area not visible');
      ok((await page.getByRole("table").count()) === 0 || (await rows(page).count()) === 0, "expenses area is not empty");
    }],
  ],
  2: [
    ['Given the form is shown, then it has fields for amount, category, date and an optional note, plus an "Add expense" button.', async (page) => {
      for (const l of [/^Amount/, /^Category/, /^Date/, /^Note/]) await visible(page.getByLabel(l), `field ${l} not visible`);
      await visible(page.getByRole("button", { name: "Add expense" }), '"Add expense" button not visible');
    }],
    ['Given the amount is empty or zero, when "Add expense" is clicked, then an error is shown and nothing is added.', async (page) => {
      await page.getByRole("button", { name: "Add expense" }).click();
      await visible(page.getByRole("alert"), "no error shown for empty amount");
      await page.getByLabel(/^Amount/).fill("0");
      await page.getByRole("button", { name: "Add expense" }).click();
      await visible(page.getByRole("alert"), "no error shown for zero amount");
      ok((await page.getByRole("status").count()) === 0, "a confirmation appeared for an invalid amount");
    }],
    ['Given amount 20, category Food and today\'s date, when "Add expense" is clicked, then a confirmation appears and the form clears.', async (page) => {
      await addExpense(page, 20, "Food");
      await visible(page.getByRole("status"), "no confirmation after adding");
      ok((await page.getByLabel(/^Amount/).inputValue()) === "", "amount field not cleared");
      ok((await page.getByLabel(/^Note/).inputValue()) === "", "note field not cleared");
    }],
  ],
  3: [
    ['Given an empty list, when £20 Food is added, then the list shows "£20.00, Food" and the total reads £20.00.', async (page) => {
      await addExpense(page, 20, "Food");
      const r = await rowTexts(page);
      ok(r.length === 1 && r[0].includes("£20.00") && r[0].includes("Food"), `expected one row "£20.00, Food", got ${JSON.stringify(r)}`);
      ok((await totalText(page)).includes("£20.00"), `total is "${await totalText(page)}"`);
    }],
    ['Given a total of £20.00, when £15 Transport is added, then the list shows 2 rows and the total reads £35.00.', async (page) => {
      await addExpense(page, 15, "Transport");
      ok((await rows(page).count()) === 2, `expected 2 rows, got ${await rows(page).count()}`);
      ok((await totalText(page)).includes("£35.00"), `total is "${await totalText(page)}"`);
    }],
    ['Given a note was entered, then the note appears on that row.', async (page) => {
      await addExpense(page, 5, "Other", "Bus ticket");
      const r = await rowTexts(page);
      ok(r.some((t) => t.includes("Bus ticket")), "note not shown on its row");
    }],
  ],
  4: [
    ['Given £20 Food and £15 Transport were added, when the page is reloaded, then both rows are still shown and the total still reads £35.00.', async (page) => {
      await addExpense(page, 20, "Food");
      await addExpense(page, 15, "Transport");
      await page.reload();
      ok((await rows(page).count()) === 2, `after reload expected 2 rows, got ${await rows(page).count()}`);
      ok((await totalText(page)).includes("£35.00"), `after reload total is "${await totalText(page)}"`);
    }],
    ['Given saved expenses exist, when "Clear all" is clicked and confirmed, then the list is empty and the total reads £0.00.', async (page) => {
      await addExpense(page, 20, "Food");
      await addExpense(page, 15, "Transport");
      page.once("dialog", (d) => d.accept());
      await page.getByRole("button", { name: "Clear all" }).click();
      await page.waitForTimeout(200);
      ok((await rows(page).count()) === 0, "list not empty after Clear all");
      ok((await totalText(page)).includes("£0.00"), `total is "${await totalText(page)}"`);
    }],
  ],
  5: [
    ['Given expenses of £20 Food, £15 Transport and £10 Food, when the filter is set to Food, then only the 2 Food rows show and the visible total reads £30.00.', async (page) => {
      await addExpense(page, 20, "Food");
      await addExpense(page, 15, "Transport");
      await addExpense(page, 10, "Food");
      await page.getByLabel("Filter by category").selectOption("Food");
      const r = await rowTexts(page);
      ok(r.length === 2 && r.every((t) => t.includes("Food")), `expected 2 Food rows, got ${JSON.stringify(r)}`);
      ok((await totalText(page)).includes("£30.00"), `total is "${await totalText(page)}"`);
    }],
    ['Given the filter is Food, when it is set back to All, then all 3 rows show and the total reads £45.00.', async (page) => {
      await addExpense(page, 20, "Food");
      await addExpense(page, 15, "Transport");
      await addExpense(page, 10, "Food");
      await page.getByLabel("Filter by category").selectOption("Food");
      await page.getByLabel("Filter by category").selectOption("All");
      ok((await rows(page).count()) === 3, `expected 3 rows, got ${await rows(page).count()}`);
      ok((await totalText(page)).includes("£45.00"), `total is "${await totalText(page)}"`);
    }],
    ['Given the filter is set to a category with no expenses, then "No expenses in this category" is shown.', async (page) => {
      await page.getByLabel("Filter by category").selectOption("Housing");
      await visible(page.getByText("No expenses in this category"), '"No expenses in this category" not shown');
    }],
  ],
  6: [
    ['Given £20 Food and £15 Transport, then the chart shows a Food bar labelled £20 and a Transport bar labelled £15.', async (page) => {
      await addExpense(page, 20, "Food");
      await addExpense(page, 15, "Transport");
      const labels = await barLabels(page);
      ok(labels.Food?.includes("£20") && labels.Transport?.includes("£15"), `bar labels: ${JSON.stringify(labels)}`);
    }],
    ['Given the Food bar shows £20, when £10 Food is added, then the Food bar label reads £30 and the Transport bar stays at £15.', async (page) => {
      await addExpense(page, 20, "Food");
      await addExpense(page, 15, "Transport");
      await addExpense(page, 10, "Food");
      const labels = await barLabels(page);
      ok(labels.Food?.includes("£30") && labels.Transport?.includes("£15"), `bar labels: ${JSON.stringify(labels)}`);
    }],
    ['Given no expenses, then the chart shows "No spending yet".', async (page) => {
      await page.evaluate(() => localStorage.clear());
      await page.reload();
      await visible(page.getByText("No spending yet"), '"No spending yet" not shown');
    }],
  ],
  7: [
    ['Given the total is £35.00, when USD is selected, then the total, the list amounts and the chart labels show dollar amounts converted at the fixed demo rate.', async (page) => {
      await addExpense(page, 20, "Food");
      await addExpense(page, 15, "Transport");
      ok((await totalText(page)).includes("£35.00"), `total is "${await totalText(page)}"`);
      await page.getByRole("button", { name: "USD" }).click();
      const t = await totalText(page);
      ok(t.includes("$44.45"), `USD total should be $44.45 (35 x 1.27), got "${t}"`);
      const r = await rowTexts(page);
      ok(r.some((x) => x.includes("$25.40")) && r.some((x) => x.includes("$19.05")), `USD rows: ${JSON.stringify(r)}`);
      const labels = await barLabels(page);
      ok(labels.Food?.includes("$25.40") && labels.Transport?.includes("$19.05"), `USD bar labels: ${JSON.stringify(labels)}`);
      await visible(page.getByText(/Demo rate/), "demo rate not stated in the UI");
    }],
    ['Given USD is selected, when GBP is selected, then all amounts return to pounds.', async (page) => {
      await addExpense(page, 20, "Food");
      await addExpense(page, 15, "Transport");
      await page.getByRole("button", { name: "USD" }).click();
      await page.getByRole("button", { name: "GBP" }).click();
      ok((await totalText(page)).includes("£35.00"), `total is "${await totalText(page)}"`);
      const labels = await barLabels(page);
      ok(labels.Food?.includes("£20.00"), `bar labels: ${JSON.stringify(labels)}`);
    }],
    ['Given USD is selected, when the page is reloaded, then USD is still selected.', async (page) => {
      await addExpense(page, 20, "Food");
      await addExpense(page, 15, "Transport");
      await page.getByRole("button", { name: "USD" }).click();
      await page.reload();
      ok((await page.getByRole("button", { name: "USD" }).getAttribute("aria-pressed")) === "true", "USD not selected after reload");
      ok((await totalText(page)).includes("$44.45"), `total after reload is "${await totalText(page)}"`);
    }],
  ],
};

async function barLabels(page) {
  const out = {};
  for (const row of await page.locator(".bar-row").all()) {
    const cat = norm(await row.locator("span").first().textContent());
    out[cat] = norm(await row.locator(".bar-label").textContent());
  }
  return out;
}

// ---------- server ----------
async function waitForServer() {
  for (let i = 0; i < 60; i++) {
    try { const r = await fetch(URL); if (r.ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error("preview server did not start");
}

async function main() {
  const branch = execFileSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], { cwd: root }).toString().trim();
  const m = /^step-(\d)$/.exec(branch);
  let targets;
  if (which === "all") targets = m ? [Number(m[1])] : [1, 2, 3, 4, 5, 6, 7];
  else targets = [Number(which)];

  if (which === "all" && !m) {
    console.log("Not on a step-N branch: checking out each step branch in turn.");
  }

  let failures = 0;
  for (const n of targets) {
    if (!m && which === "all") execFileSync("git", ["checkout", "-q", `step-${n}`], { cwd: root });
    else if (m && m[1] !== String(n)) { console.log(`Skipping step ${n}: checked-out branch is ${branch}.`); continue; }
    failures += await runStep(n);
  }
  if (!m && which === "all") execFileSync("git", ["checkout", "-q", branch], { cwd: root });
  process.exit(failures ? 1 : 0);
}

async function runStep(n) {
  console.log(`\n=== step-${n} ===`);
  execFileSync("npm", ["run", "build"], { cwd: appDir, stdio: "pipe" });
  const server = spawn("npx", ["vite", "preview", "--port", String(PORT), "--strictPort"], { cwd: appDir, stdio: "ignore" });
  const outDir = path.join(root, ".devdone/reference", `step-${n}`);
  await rm(outDir, { recursive: true, force: true });
  await mkdir(outDir, { recursive: true });
  let failures = 0;
  try {
    await waitForServer();
    const browser = await chromium.launch({ headless: !headed });
    const criteria = steps[n] ?? [];
    for (let i = 0; i < criteria.length; i++) {
      const [text, fn] = criteria[i];
      const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const page = await context.newPage();
      let verdict = "pass", detail = "";
      try {
        await page.goto(URL);
        await fn(page);
      } catch (err) {
        verdict = "fail";
        detail = err instanceof CheckFail ? err.message : String(err.message ?? err).split("\n")[0];
        failures++;
      }
      const shot = path.join(outDir, `${i + 1}-${verdict}.png`);
      await page.screenshot({ path: shot, fullPage: true });
      console.log(`${verdict === "pass" ? "PASS" : "FAIL"}  ${i + 1}. ${text}${detail ? `\n      -> ${detail}` : ""}`);
      await context.close();
    }
    await browser.close();
    console.log(`Screenshots: ${path.relative(root, outDir)}/`);
  } finally {
    server.kill();
  }
  return failures;
}

main().catch((err) => { console.error(err); process.exit(1); });
