# DevDone architecture design

**Status: implemented.** The three layers below are in the CLI and the GitHub Actions job. The decisions in section 6 are the ones this implementation uses. An MCP server is still not built; `src/tools.ts` is the in-process boundary.

`README.md` is the operator guide, including how to set the model variables. `docs/ROADMAP.md` is the working plan. This file is the design spec.

## 1. Three-layer architecture

Three layers, top to bottom. Only the bottom layer touches the page.

### CI pipeline

A GitHub Actions job runs after the app under test is built. It starts that build, passes the acceptance criteria to DevDone, and publishes the verdict (pull request artifact and comment, as today).

The model API key is a repository secret. The job exposes it as an environment variable. It is not written into the repo, the logs, the artifact, or the comment.

### Agent layer

The agent reads each Given, When, and Then line. Given and When may be translated by the model into a structured action. Then is checked from the source clause. The agent does not assume a domain.

When a control is not already known, the agent discovers it on the live page (section 2 and section 3). The agent emits structured steps. It does not click or type.

### Deterministic CLI

The CLI is the only layer that acts on the page. Model output, cache replay, and phrase rules all go through one browser session (`src/browser.ts`). Verification is read-only. Then cannot perform an action.

The session can:

- locate a control by generic label, accessible name, or role
- fill a located field
- click a located button or option
- read text or a number from a located region
- reload the page
- count rows in a located list
- measure a named drawn bar from the screenshot

Pass, fail, and any gap (unmapped step, ambiguous control, model refusal) flow back to the CI job.

```text
acceptance criteria text
        |
        v
   agent layer  --LLM for Given/When-->  structured action
        |                      |
        |                      +--> discover controls on the live page
        v
   Then: source clause, not a model rewrite
        |
        v
   browser session  --generic locate/fill/click/read/reload/count/measure-->  app under test
        |
        v
   pass / fail / discovered gaps
        |
        v
   CI job (artifact + comment)
```

## 2. Agent layer

### Calling the model

The agent calls one chat-completions style HTTP API. The key comes from `DEVDONE_MODEL_API_KEY`, supplied by CI or by a local shell. `DEVDONE_MODEL_BASE_URL` defaults to `https://api.openai.com/v1`. `DEVDONE_MODEL` defaults to `gpt-4o-mini`. The request contains the step text, the clause (Given or When), and, when discovery is ambiguous, a short list of candidate controls (role, name, nearby text). The response is JSON matching the step schema below. The raw key is never logged.

Then is not sent to the model for a rewrite. The source assertion is the check.

### Structured step format

One action step is one Given or When clause:

```json
{
  "clause": "when",
  "intent": "add-item",
  "item": { "name": "Food", "value": 20, "unit": "pound" },
  "target": { "purpose": "submit-add" }
}
```

`target.purpose` is semantic (`money-field`, `name-field`, `submit-add`). It is not a CSS selector. The CLI resolves `purpose` through the cache or through discovery, then runs a primitive. `add-item` is bound to the controls currently on the page and may take one unique newly revealed dialog button. The action budget defaults to 8.

### Cost and latency

One model call per Given or When step on a cache miss. Discovery candidates are trimmed to a small ranked list before a second call. CI should set a per-run token budget. Over budget, the remaining action clauses fall back to the rule table.

### Retries

Retry a call on HTTP 429, 5xx, and network timeout, with backoff, at most twice. Do not retry a successful response that fails schema validation. A schema failure is a gap: the step stays unresolved.

### Fallback

If the model cannot resolve a Given or When step (timeout, budget, refusal, invalid JSON), the CLI tries the deterministic rule table for that phrase. If the rule table also has no match, the step is unmapped and the run is not proven. The fallback never invents a selector. The rule table must not grow new app-specific phrases to paper over a model miss.

## 3. Control-discovery cache

The cache file is version 2, with capability version 1. It stores:

- parsed steps, keyed by the criterion text
- optional control hints: purpose, role, accessible name, input type, tag

The control map is keyed by a hash of the DOM shape (roles, names, input types, and tags, not user-entered values). Parsed steps are keyed by the criterion text, so a UI change drops the controls and keeps the meaning of each clause. The file keeps only the control map for the DOM hash just seen.

A hint is reused only when the live page still has exactly one matching control and the located element still has the cached tag. A stale hint is dropped and that purpose is rediscovered.

A version 1 file still loads its scenarios. Its control map is discarded until the live page rebinds it. An unknown version is rejected.

The same file is the contract for CI and for a local run. The reference app cache is committed at `reference/finance-tracker/devdone-cache.json`.

## 4. MCP evolution path

**MCP server implementation is deferred.**

The CLI action surface is the future MCP tool list. The boundary is drawn now so the agent speaks tools, not Playwright:

| Future MCP tool | CLI primitive |
|---|---|
| locate | find a control by label, name, or role |
| fill | type into a located field |
| click | press a located button or option |
| read | text or number from a located region |
| reload | reload the page |
| count | row count of a located list |

Bar measurement is a read-only verifier, not a seventh mutation tool. A later phase can host the tools in an MCP server. This design does not build that server. Until then the agent calls the same operations in-process.

## 5. Scenarios the implementation answers

1. **Repeated runs, unchanged UI.** Cache hits. No model calls. The CLI replays the saved actions after revalidating hints. Then is checked again from the source.
2. **UI changed between runs.** The DOM-shape hash differs. The old control map is dropped and those controls are rediscovered. Parsed steps for the same criterion text are kept. The run reports which purposes were rediscovered.
3. **Novel acceptance criteria, no cached mapping.** Every purpose is a miss. The agent parses intents, discovery ranks controls, ambiguous sets go back to the model, and the cache is filled. Unresolved purposes stay unmapped.
4. **CI with a cache.** The job uses the committed JSON. Model calls happen only for gaps. The key is present but unused when every action step hits.
5. **CI without a cache.** The job behaves as scenario 3. The key is required for a cold model run. The resulting JSON is uploaded for review. It is not committed automatically.
6. **Model API failure or timeout.** Retries as in section 2, then the rule-table fallback for that step, then unmapped if the table has no rule. The verdict records the gap as model failure, not as a failed assertion.
7. **Cost per run.** A cache hit is near zero model cost. A cold run is on the order of one parse call per action step plus at most one disambiguation call per ambiguous control. The budget caps a runaway page.
8. **Issue 9, with no finance-specific names in the mapper.** Criteria: add £20 Food and £15 Transport, reload, both rows and total £35.00 still visible; add £20 Food, click Clear all, click Confirm clear, zero rows and total £0.00. The mapper contains no Amount, Category, Add expense, date constant, list shortcut, row-count phrase, or storage key.
9. **Drawn bars.** A Then such as "the March bar shows £1200" locates March, calibrates the axis from the tick labels, and measures the bar endpoint in the screenshot. The expected amount is not used to choose the bar. A short bar fails even if a label says the right amount. A missing month or an unreadable axis cannot pass.

## 6. Decisions

These were open in the design. The implementation uses the following:

1. The model API is OpenAI-compatible chat completions. `DEVDONE_MODEL_API_KEY` is the secret. `DEVDONE_MODEL_BASE_URL` defaults to `https://api.openai.com/v1`. `DEVDONE_MODEL` defaults to `gpt-4o-mini`. The key is never printed.
2. The reference app cache is committed at `reference/finance-tracker/devdone-cache.json` so CI and a local run share it. A run also copies the cache into the proof folder. CI does not commit a new cache. Saves write cache version 2.
3. The DOM-shape hash is the sorted roles, accessible names, input types, and tags of the controls on the page. Typed values are not included.
4. One model call may confirm an ambiguous control. If that call cannot choose, the step is unmapped.
5. The generic rule table remains the fallback when the model is absent, over budget, timed out, or returns a step that fails validation.
6. `DEVDONE_MODEL_BUDGET_TOKENS` defaults to 8000. Past the budget, remaining action clauses use the rule table. A cold run is allowed when the key is set. A cache hit does not call the model. Hints are revalidated before replay.
7. Step 4 (`reference/finance-tracker/steps/step-4.md`, issue 9) remains the persistence acceptance run. Step 5 (`reference/finance-tracker/steps/step-5.md`, issue 19) is the monthly chart: DevDone measures the drawn bars. The CLI source has no finance-tracker field names.
8. The MCP server stays a later phase. The tool list in section 4 is the boundary, implemented in-process by `src/tools.ts`.
9. Then is verified from the source. A model assertion cannot replace a missing or weaker source check.
