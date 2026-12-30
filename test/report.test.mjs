import { test } from "node:test";
import assert from "node:assert/strict";
import { render, scenarioName } from "../scenarios/report.mjs";
import { variants } from "../scenarios/fx/build.mjs";
import { verifierEnvironment } from "../scenarios/run.mjs";
import { selection } from "../scenarios/setup.mjs";
import { spawnSync } from "node:child_process";

test("show the app for all nine scenario IDs and mark an expected failure as a match", () => {
  assert.match(scenarioName("cards"), /^Cards/);
  assert.match(scenarioName("finance"), /^Finance Tracker/);
  assert.equal(scenarioName("healthy"), "FX Watchlist · Original build (healthy)");
  for (const id of variants) assert.ok(scenarioName(id).startsWith("FX Watchlist") && scenarioName(id).endsWith("(" + id + ")"));
  const results = [{ label: "wrongGroup", matches: true, expected: ["pass","pass","fail"], actual: ["pass","pass","fail"] }];
  const text = render({ model: "test", count: 1, results });
  assert.match(text, /✓ FX Watchlist .*wrongGroup/);
  assert.match(text, /✓ Add pair +Expected fail +Actual fail/);
  assert.equal(results[0].label, "wrongGroup");
});


test("count selected cases before setup and reject obsolete flags", () => {
  for (const [args, count] of [[[],9], [["--fx"],7], [["--cards"],1], [["--finance-tracker"],1],
    [["--cards","--finance-tracker"],2], [["--cards","--cards"],1]]) {
    assert.equal(selection(args).count, count);
  }
  assert.throws(() => selection(["--live"]));
  assert.throws(() => selection(["--fx", "/old/checkout"]));
  assert.equal(selection(["--cards"]).fx, false);
  assert.equal(selection(["--fx"]).finance, false);
});

test("comparison rejects missing credentials before preparing apps", () => {
  const result = spawnSync(process.execPath, ["scenarios/compare.mjs"], { env: {}, encoding: "utf8" });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /requires DEVDONE_MODEL_API_KEY/);
  assert.doesNotMatch(result.stderr, /Preparing FX|Checking |Running gpt/);
});

test("comparison isolates CLI credentials from report settings and unrelated CI secrets", () => {
  const settings = Object.freeze({ DEVDONE_MODEL: "selected", DEVDONE_EXPLORE_MAX_CENTS: "25" });
  const env = verifierEnvironment(settings, {
    DEVDONE_MODEL_API_KEY: "fixture", DEVDONE_MODEL: "other", DEVDONE_MODEL_BUDGET_TOKENS: "50000",
    DEVDONE_EXPLORATION_BROWSER: "chrome", GITHUB_TOKEN: "unrelated", NODE_OPTIONS: "--inspect"
  });
  assert.deepEqual(env, { ...settings, DEVDONE_MODEL_API_KEY: "fixture",
    DEVDONE_MODEL_BUDGET_TOKENS: "50000", DEVDONE_EXPLORATION_BROWSER: "chrome" });
  assert.equal(settings.DEVDONE_MODEL_API_KEY, undefined);
});
