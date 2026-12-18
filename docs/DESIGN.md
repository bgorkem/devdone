# DevDone architecture design

**Status: design only.** Nothing in this document is implemented by this change. No mapper rules, no model client, and no workflow edits are included here. Bulent confirms each section before any build starts.

The branch `cursor/roadmap-readme-gaps-8ce8` is no longer on the remote. Its README and `docs/ROADMAP.md` landed on `main` in pull request #1 and have grown since. Those files stay the operator guide and the working plan. This file is the design spec, because the six sections below are too long to append in full. `README.md` and `docs/ROADMAP.md` point here.

## 1. Three-layer architecture

**Design only.**

Three layers, top to bottom. Only the bottom layer touches the page.

### CI pipeline

A GitHub Actions job runs after the app under test is built. It starts that build, passes the acceptance criteria to DevDone, and publishes the verdict (pull request artifact and comment, as today).

The model API key is a repository secret. The job exposes it as an environment variable. It is not written into the repo, the logs, the artifact, or the comment.

### Agent layer

The agent reads each Given, When, and Then line and asks an LLM for semantic intent. It does not assume a domain. "Given the list is empty, when 20 pounds of food is added, then the text is X and the total is Y" becomes intents such as: the collection starts empty; add an item named Food with value 20 in pounds; assert text X; assert total Y.

When a control is not already known, the agent discovers it on the live page (section 2 and section 3). The agent emits structured steps. It does not click or type.

### Deterministic CLI

The CLI is the only layer that acts on the page. It executes structured steps and nothing else:

- locate a control by generic label, accessible name, or role
- fill a located field
- click a located button or option
- read text or a number from a located region
- reload the page
- count rows in a located list

Pass, fail, and any gap (unmapped step, ambiguous control, model refusal) flow back to the CI job.

```text
acceptance criteria text
        |
        v
   agent layer  --LLM-->  semantic intent
        |                      |
        |                      +--> discover controls on the live page
        v
   structured steps
        |
        v
   deterministic CLI  --generic locate/fill/click/read/reload/count-->  app under test
        |
        v
   pass / fail / discovered gaps
        |
        v
   CI job (artifact + comment)
```

## 2. Agent layer

**Design only.**

### Calling the model

The agent calls one chat-completions style HTTP API. The key comes from the environment variable supplied by CI, or from the same variable in a local shell. The request contains the step text, the clause (Given, When, or Then), and, when discovery is ambiguous, a short list of candidate controls (role, name, nearby text). The response is JSON matching the step schema below. The raw key is never logged.

### Structured step format

One step is one action or one assertion. Proposed shape:

```json
{
  "clause": "when",
  "intent": "add-item",
  "item": { "name": "Food", "value": 20, "unit": "pound" },
  "target": { "purpose": "submit-add" }
}
```

An assertion step uses `intent` values such as `text-equals`, `number-equals`, `row-contains`, `row-count`, or `visible`, plus the expected value. `target.purpose` is semantic (`money-field`, `name-field`, `submit-add`, `total`, `list`). It is not a CSS selector. The CLI resolves `purpose` through the cache or through discovery, then runs a primitive.

### Cost and latency

One model call per step on a cache miss. A full issue 9 run is a handful of steps, not one call per DOM node. Discovery candidates are trimmed to a small ranked list before a second call. CI should set a per-run token budget. Over budget, the remaining steps fall back (below) instead of continuing to call the model.

### Retries

Retry a call on HTTP 429, 5xx, and network timeout, with backoff, at most twice. Do not retry a successful response that fails schema validation. A schema failure is a gap: the step stays unresolved.

### Fallback

If the model cannot resolve a step (timeout, budget, refusal, invalid JSON), the CLI tries the existing deterministic rule table for that phrase. If the rule table also has no match, the step is unmapped and the run is not proven. The fallback never invents a selector. The rule table must not grow new app-specific phrases to paper over a model miss.

## 3. Control-discovery cache

**Design only.**

The first run that resolves a control writes a record:

- selector (generic: role + accessible name, or a structural path derived from that)
- label
- role
- purpose (the semantic `target.purpose`)

The map is keyed by app version, when the app exposes one, or by a hash of the DOM shape (roles, names, and input types, not user-entered values). The file is JSON.

The same file is the contract for CI and for a local run. It may be committed so both sides share it, or stored as a workflow artifact and checked in when a human accepts a new mapping. Which of those two is an open question (section 6).

Later runs load the cache and skip the model for purposes that hit. The model runs only for a purpose that is missing, or when the DOM-shape hash no longer matches the key. A mismatch invalidates the affected entries. It does not silently reuse a stale selector.

## 4. MCP evolution path

**Design only. MCP server implementation is deferred.**

The CLI action surface is the future MCP tool list. The boundary is drawn now so the agent speaks tools, not Playwright:

| Future MCP tool | CLI primitive |
|---|---|
| locate | find a control by label, name, or role |
| fill | type into a located field |
| click | press a located button or option |
| read | text or number from a located region |
| reload | reload the page |
| count | row count of a located list |

A later phase can host those tools in an MCP server. This design does not build that server. Until then the agent calls the same operations in-process. The structured step format in section 2 is the request body those tools will accept.

## 5. Scenarios to settle before implementation

**Design only.** Each scenario is a case the design must answer. None of them are built here.

1. **Repeated runs, unchanged UI.** Cache hits. No model calls. The CLI replays locate, fill, click, read, reload, and count. Cost is browser time only.
2. **UI changed between runs.** The DOM-shape hash differs. Affected cache entries are dropped. Discovery runs again. The new map is written. The run reports which purposes were rediscovered.
3. **Novel acceptance criteria, no cached mapping.** Every purpose is a miss. The agent parses intents, discovery ranks controls, ambiguous sets go back to the model, and the cache is filled. Unresolved purposes stay unmapped.
4. **CI with a cache.** The job uses the committed JSON, or downloads the last accepted artifact. Model calls happen only for gaps. The key is present but unused when every step hits.
5. **CI without a cache.** The job behaves as scenario 3. The key is required. The run is slower and costs tokens. The resulting JSON is uploaded for review. It is not committed automatically.
6. **Model API failure or timeout.** Retries as in section 2, then the rule-table fallback for that step, then unmapped if the table has no rule. The verdict records the gap as model failure, not as a failed assertion. The browser session still closes and the proof artifact is still published.
7. **Cost per run.** A cache hit is near zero model cost. A cold issue 9 run is on the order of one parse call per step plus at most one disambiguation call per ambiguous control. The budget in section 2 caps a runaway page.
8. **Issue 9, with no finance-specific names in the mapper.** Criteria: add £20 Food and £15 Transport, reload, both rows and total £35.00 still visible; add £20 Food, click Clear all, click Confirm clear, zero rows and total £0.00. The agent reads those sentences into add-item, reload, text or number assert, click, and row-count intents. Discovery finds the value field, the name field, the add control, the confirm control, the list, and the total from the live page. The CLI only fills, clicks, reloads, reads, and counts. The mapper contains no Amount, Category, Add expense, date constant, list shortcut, row-count phrase, or `devdone-finance-expenses` key. A new browser context per scenario keeps one scenario from leaking into the next. The reload stays inside the same context, so the saved rows are still there.

## 6. Open questions

**Design only.** Pending Bulent's confirmation. No defaults here are a licence to build.

1. Which provider and model, and what is the environment variable name for the key?
2. Is the cache committed, artifact-only, or committed after a human accepts it?
3. What exactly enters the DOM-shape hash (roles and names only, or input types as well)?
4. On an ambiguous match, is one model confirmation allowed, or is ambiguity always unmapped?
5. Does the rule-table fallback remain at all once the agent exists, or only during the transition?
6. What is the token budget per CI run, and is a cold run allowed on every pull request?
7. Issue 9's wording stays as the test of "zero finance names in the mapper." Confirm that those two scenarios are the acceptance test for the first implementation.
8. MCP stays a later phase. Confirm that the tool table in section 4 is the boundary to freeze now.
