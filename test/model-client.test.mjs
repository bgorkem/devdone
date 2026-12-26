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
        choices: [{ message: { content: '{"op":"reload"}' } }],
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
  const res = await model.complete({ clause: "when", text: "the page is reloaded" });
  assert.equal(calls, 3);
  assert.equal(res.tokens, 12);
  assert.equal(asStep(res.json, "when")?.op, "reload");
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
  await assert.rejects(() => model.complete({ clause: "when", text: "go" }), ModelFailure);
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
    () => model.complete({ clause: "when", text: "go" }),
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
  assert.equal(asStep({ op: "click", target: { name: "Save" } }, "when"), null);
  assert.equal(asStep({ intent: "add-item", item: { name: "widget", value: 2 } }, "when"), null);
  assert.equal(asStep({ unresolved: true }, "when")?.unresolved, true);
});

test("a wrapped check still validates", () => {
  const step = asStep(
    { result: { op: "check", target: { role: "row" }, expect: "count", expected: "0" } },
    "then",
  );
  assert.equal(step?.op, "check");
  assert.equal(step?.expected, 0);
});

test("the locator prompt asks for the snapshot name and a visibility check", async () => {
  let system = "";
  const fetch = async (_url, init) => {
    const body = JSON.parse(String(init.body));
    system = body.messages[0].content;
    return new Response(
      JSON.stringify({ choices: [{ message: { content: '{"op":"reload"}' } }], usage: { total_tokens: 4 } }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  };
  const model = createChatModel({ apiKey: "secret-key", baseUrl: "http://example.test/v1", model: "m", fetch });
  await model.complete({ clause: "then", text: "Ada is visible", page: '- cell "Ada"' });
  assert.match(system, /full quoted name/);
  assert.match(system, /expect "visible" or "hidden"/);
  assert.match(system, /smallest element/);
});

test("Then cannot click, and a check needs the element the model named", () => {
  assert.equal(asStep({ op: "click", target: { role: "button", name: "Save" } }, "then"), null);
  assert.equal(asStep({ op: "check", target: { text: "Saved" }, expect: "visible" }, "given")?.op, "check");
  assert.equal(asStep({ op: "reload" }, "when")?.op, "reload");
  assert.equal(asStep({ op: "fill", target: { role: "textbox", name: "Email" }, value: "a@b.c" }, "when")?.value, "a@b.c");
});
