import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { resolveRequirements } from "../dist/requirements.js";

/** Create a disposable local checkout and the same PR event fields that Actions supplies. */
async function fixture(t) {
  const root = await mkdtemp(path.join(tmpdir(), "devdone-pr-"));
  const cwd = process.cwd();
  process.chdir(root);
  t.after(async () => { process.chdir(cwd); await rm(root, { recursive: true }); });
  await writeFile("requirements.md", "Fallback");
  await mkdir("specs");
  await writeFile("specs/demo.md", "From the repo");
  const repo = { full_name: "example/app" };
  return async (body, head = repo) => {
    const pull_request = { number: 14, body, base: { repo }, head: { repo: head } };
    await writeFile("event.json", JSON.stringify({ pull_request }));
    return { GITHUB_EVENT_NAME: "pull_request", GITHUB_EVENT_PATH: "event.json", GITHUB_REPOSITORY: repo.full_name };
  };
}

test("explicit file, local link, inline text and last-resort fallback", async t => {
  const event = await fixture(t);
  assert.equal((await resolveRequirements("specs/demo.md", await event("Requirements: #1"))).spec, "From the repo");
  const linked = await event("Closes #8\r\n## Requirements\r\n[Spec](specs/demo.md)\r\n## Acceptance Criteria\r\nMore");
  assert.equal((await resolveRequirements(undefined, linked)).origin, "specs/demo.md");
  const body = "Search for Emma\n\n<script>ignored()</script>\n```\nCloses #2\n```";
  const inline = await resolveRequirements(undefined, await event("## Acceptance Criteria\n" + body + "\n## Notes\nIgnore"));
  assert.equal(inline.spec, body);
  assert.equal(inline.origin, "example/app#14 acceptance criteria");
  assert.equal((await resolveRequirements(undefined, await event("## Summary\nNo source"))).spec, "Fallback");
  assert.equal((await resolveRequirements(undefined, {})).spec, "Fallback");
});

test("invalid or ambiguous references stop before network access or fallback", async t => {
  const event = await fixture(t);
  await symlink("demo.md", "specs/link.md");
  await symlink(".", "specs/nested", "dir");
  for (const ref of ["https://example.invalid", "http://github.com/example/app/issues/1",
    "https://github.com/another/app/issues/1", "https://github.com@example.invalid/example/app/issues/1",
    "https://github.com/example/app/issues/1?token=secret", "#7; echo hello", "javascript:alert(1)",
    "file:///tmp/example", "specs/../requirements.md", "specs/link.md", "specs/nested/demo.md",
    "specs/missing.md", "specs/%2e%2e/file.md", "", "#1\n#2"]) {
    await assert.rejects(resolveRequirements(undefined, await event("## Requirements\n" + ref)), /specification|reference|same-repository/i);
  }
  await assert.rejects(resolveRequirements(undefined, await event("Closes #1\nFixes #2")), /Ambiguous/);
  await assert.rejects(resolveRequirements(undefined, await event("Requirements: #1", { full_name: "other/app" })), /same-repository/);
  await assert.rejects(resolveRequirements(undefined, await event("## Acceptance Criteria\n")), /Empty/);
});

/** Replace the network only in a disposable reader process, leaving the actual request construction intact. */
test("reader sends one credential-free GET and returns only bounded issue text", async () => {
  const reader = new URL("../dist/issue-reader.js", import.meta.url).href;
  const payload = { number: 32, body: "Literal $(echo hello) <script>ignore()</script>", title: "unused" };
  for (const [status, data] of [[200,payload],[302,payload],[404,payload],[200,{ ...payload, pull_request: {} }],
    [200,{ ...payload, number: 33 }],[200,{ ...payload, body: "x".repeat(65537) }]]) {
    const source = `
      import assert from "node:assert/strict";
      process.argv = ["node", "reader", "example/app", "32"];
      let calls = 0;
      globalThis.fetch = async (url, options) => {
        assert.equal(++calls, 1);
        assert.equal(url, "https://api.github.com/repos/example/app/issues/32");
        assert.equal(options.method, "GET");
        assert.equal(options.redirect, "error");
        assert.equal(options.credentials, "omit");
        assert.equal(options.body, undefined);
        assert.deepEqual(Object.keys(options.headers).sort(), ["Accept","User-Agent"]);
        return Response.json(${JSON.stringify(data)}, {status: ${status}});
      };
      await import(${JSON.stringify(reader)});
    `;
    const request = promisify(execFile)(process.execPath, ["--input-type=module","-e",source], { env: {} });
    if (status === 200 && data === payload) assert.equal((await request).stdout, payload.body);
    else await assert.rejects(request, err => err.stdout === "" && err.stderr === "" && err.code === 1);
  }
});
