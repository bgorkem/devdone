import assert from "node:assert/strict";
import { test } from "node:test";
import { ModelFailure, asStep, createChatModel } from "../dist/model.js";

test("retries a 500 and then reads the step", async () => {
  let calls = 0;
  const fetch = async () => {
    calls += 1;
    if (calls < 3) return new Response("no", { status: 500 });
    return new Response(
      JSON.stringify({
        choices: [{ message: { content: '{"intent":"reload"}' } }],
        usage: { total_tokens: 12 },
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  };
  const model = createChatModel({
    apiKey: "secret-key",
    baseUrl: "http://example.test/v1",
    model: "m",
    fetch,
    backoffMs: [0, 0],
  });
  const res = await model.complete({ kind: "parse", clause: "when", text: "the page is reloaded" });
  assert.equal(calls, 3);
  assert.equal(res.tokens, 12);
  assert.equal(asStep(res.json, "when")?.intent, "reload");
});

test("does not retry invalid JSON", async () => {
  let calls = 0;
  const fetch = async () => {
    calls += 1;
    return new Response(JSON.stringify({ choices: [{ message: { content: "not-json" } }] }), { status: 200 });
  };
  const model = createChatModel({
    apiKey: "secret-key",
    baseUrl: "http://example.test/v1",
    model: "m",
    fetch,
    backoffMs: [0, 0],
  });
  await assert.rejects(() => model.complete({ kind: "parse", clause: "when", text: "go" }), ModelFailure);
  assert.equal(calls, 1);
});

test("does not retry a client error and strips the key", async () => {
  let calls = 0;
  const fetch = async () => {
    calls += 1;
    throw new Error("network failed for secret-key");
  };
  const model = createChatModel({
    apiKey: "secret-key",
    baseUrl: "http://example.test/v1",
    model: "m",
    fetch,
    backoffMs: [0, 0],
  });
  await assert.rejects(
    () => model.complete({ kind: "parse", clause: "when", text: "go" }),
    (err) => {
      assert.ok(err instanceof ModelFailure);
      assert.equal(err.message.includes("secret-key"), false);
      assert.match(err.message, /\[redacted\]/);
      return true;
    },
  );
  assert.equal(calls, 3);
});

test("a schema miss is not a step", () => {
  assert.equal(asStep({ intent: "add-item", item: { name: "widget" } }, "when"), null);
  assert.equal(asStep({ unresolved: true }, "when")?.unresolved, true);
});

test("a numeric string and a wrapped add-item still validate", () => {
  const step = asStep(
    { result: { intent: "add-item", item: { name: "red widgets", value: "2", unit: "item" } } },
    "given",
  );
  assert.equal(step?.intent, "add-item");
  assert.equal(step?.item?.value, 2);
  assert.equal(asStep({ intent: "row-count", expected: "0", target: { purpose: "list" } }, "then")?.expected, 0);
  const kept = asStep({ unresolved: true, intent: "add-item", item: { name: "red widgets", value: 2 } }, "given");
  assert.equal(kept?.intent, "add-item");
  assert.equal(kept?.unresolved, undefined);
});

test("a no-op or a clause-incompatible intent is rejected", () => {
  assert.equal(asStep({ intent: "noop" }, "when"), null);
  assert.equal(asStep({ intent: "click", target: { name: "Save" } }, "then"), null);
  assert.equal(asStep({ intent: "add-item", item: { name: "widget", value: 2 } }, "then"), null);
  assert.equal(asStep({ intent: "text-visible", expected: "Saved" }, "given"), null);
  assert.equal(asStep({ intent: "reload" }, "when")?.intent, "reload");
  assert.equal(asStep({ intent: "text-visible", expected: "Saved" }, "then")?.intent, "text-visible");
  assert.equal(asStep({ intent: "click", target: { name: "Save" } }, "when")?.intent, "click");
});
