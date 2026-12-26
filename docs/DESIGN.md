# DevDone architecture design

**Status: implemented.** The three layers below are in the CLI and the GitHub Actions job. The decisions in section 4 are the ones this implementation uses.

`README.md` is the operator guide, including how to set the model variables. `docs/ROADMAP.md` is the working plan. This file is the design spec.

## 1. Three-layer architecture

Three layers, top to bottom. Only the bottom layer touches the page.

### CI pipeline

A GitHub Actions job runs after the app under test is built. It starts that build, passes the acceptance criteria to DevDone, and publishes the verdict (pull request artifact and comment, as today).

The model API key is a required repository secret. The job exposes it as an environment variable. It is not passed as a CLI argument, and it is not written into the repo, the logs, the artifact, or the comment.

### Agent layer

The agent proves each criterion with `agent.prove`. The model translates the clause into one command and names the element. The agent does not assume a domain and does not translate the sentence itself. It runs that command through the browser session.

### Deterministic CLI

The CLI is the only layer that acts on the page. Model output goes through one browser session (`src/browser.ts`). Verification is read-only. Then cannot perform an action.

The session can:

- find the element the model named, by role and accessible name or by exact text
- fill, click, or select that one element
- read visible, hidden, text, value, or count for that element
- reload the page

Pass, fail, and any gap (unmapped step, ambiguous control, model refusal) flow back to the CI job.

```text
acceptance criteria text
        |
        v
   agent layer  --LLM names the element-->  one command
        |
        v
   browser session  --reload/click/fill/select/check-->  app under test
        |
        v
   pass / fail / discovered gaps
        |
        v
   CI job (artifact + comment)
```

## 2. Agent layer

### Calling the model

The agent calls one chat-completions style HTTP API. The key comes from `DEVDONE_MODEL_API_KEY`, supplied by CI or by a local shell. The key is required. `DEVDONE_MODEL_BASE_URL` defaults to `https://api.openai.com/v1`. `DEVDONE_MODEL` defaults to `gpt-4o-mini`. The request contains the step text, the clause, and the current page. The response is JSON matching the command schema below. The raw key is never logged. The CLI reads these values from the environment. It does not take the key as an argument and does not read `.env`.

Then is sent to the model. The model must return a check. The CLI performs that check on the named element.

### Structured step format

One clause is one command:

```json
{
  "op": "fill",
  "target": { "role": "textbox", "name": "Email" },
  "value": "ada@example.com"
}
```

The target names a role and accessible name, or exact text. It is not a CSS selector and not a purpose. The prompt asks the model to copy the full accessible name from the page snapshot, and to use `visible` or `hidden` when the clause asks whether a value is on the page. The CLI looks up that exact name first. If nothing visible matches, it may use one unique visible element with the same name on a related control in the same role family, then the same text, then a containing accessible name. Two matches are unmapped. If the named element is still missing, the agent asks the model once more with the failed command. A text or value mismatch is not retried.

### Cost and latency

One model call per clause, plus one correction call when the named element is not found. CI should set a per-run token budget. Over budget, the remaining clauses stay unmapped.

### Retries

Retry a call on HTTP 429, 5xx, and network timeout, with backoff, at most twice. Do not retry a successful response that fails schema validation. A schema failure is a gap: the step stays unresolved.

### Fallback

A missing key stops `verify` with a usage error. If the model cannot resolve a clause (timeout, budget, refusal, invalid JSON), the step is unmapped and the run is not proven. The CLI does not translate the sentence itself.

## 3. Scenarios the implementation answers

1. **Each run.** The model names each element. A clause the model cannot name stays unmapped.
2. **UI changed between runs.** The model names the element on the live page. If that element is missing or no longer unique, the step is unmapped or failed.
3. **Model API failure or timeout.** Retries as in section 2, then unmapped. The verdict records the gap as model failure, not as a failed assertion.
4. **Cost per run.** A run is on the order of one parse call per clause. The budget caps a runaway page.
5. **Issue 9, with no finance-specific names in the CLI.** Criteria: add £20 Food and £15 Transport, reload, both rows and total £35.00 still visible; add £20 Food, click Clear all, click Confirm clear, zero rows and total £0.00. The CLI source contains no Amount, Category, Add expense, date constant, list shortcut, row-count phrase, or storage key.
6. **Drawn bars.** The CLI does not measure bars. A Then is proven only when the model names an element the CLI can read, such as a month label or an expense row.

## 4. Decisions

These were open in the design. The implementation uses the following:

1. The model API is OpenAI-compatible chat completions. `DEVDONE_MODEL_API_KEY` is the required secret. `DEVDONE_MODEL_BASE_URL` defaults to `https://api.openai.com/v1`. `DEVDONE_MODEL` defaults to `gpt-4o-mini`. The key is never printed.
2. Version 1 has no cache. Each clause is sent to the model with the current page.
3. Two visible elements with the same role and name are unmapped. The CLI clicks neither.
4. There is no phrase-rule fallback. A missing key exits 1. A spent budget, a timeout, or invalid JSON leaves the step unmapped.
5. `DEVDONE_MODEL_BUDGET_TOKENS` defaults to 32000. Past the budget, remaining clauses stay unmapped.
6. Step 4 (`reference/finance-tracker/steps/step-4.md`, issue 9) remains the persistence acceptance run. Step 5 (`reference/finance-tracker/steps/step-5.md`, issue 19) is the monthly chart. The CLI source has no finance-tracker field names and no bar reader.
7. Then is a model check of the element the model named. The CLI does not rewrite that check from the sentence.
