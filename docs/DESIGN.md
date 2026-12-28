# How DevDone verifies a specification

[DevDone](../README.md) · [Run the examples](../scenarios/README.md) · [Live results](benchmark-v0.2.0.md)

This document describes the Phase 6 design shipped in 0.2.0.

## Why change the design?

A watchlist requirement says “Add NZD/USD to G10.” A human tester would look for a way to add a pair, open the form and discover how the group selector works. Before opening that form, even the name of its submit button is a guess.

The earlier planner had to commit to actions in advance. In a live trial, the provider returned HTTP 200 and a plan that passed the response schema. DevDone stopped at the first add action because it could not match the authorized operation, accessible name and value. That error told us about the agreement between the planner and validator. It told us nothing about whether a user could add a pair.

Phase 6 moves the decision about the next interaction to the point where the UI is visible. The experiment asks whether one model can navigate unfamiliar layouts and distinguish a working feature from convincing but incomplete feedback. Earlier strategies remain in Git history. There is no fallback planner or compatibility mode.

## Resolving a PR in 0.3.0

Before launching Chromium, [requirements resolution](../src/requirements.ts) chooses one text source. The [GitHub Actions tutorial](github-actions.md#how-devdone-selects-one-source) describes precedence and the trust boundary. A public issue read runs in a separate process without inherited credentials. Its only network destination is the GitHub API. The agent receives the resulting text in exactly the same format as a local spec. The report retains the selected source, text and digest because tickets can change after the run.

## One command, several decisions

The user supplies the app and the original specification once. Each model turn uses the same conversation. Playwright runs locally and returns new evidence before the next decision.

```mermaid
sequenceDiagram
    participant U as User
    participant R as DevDone
    participant B as Chromium via Playwright
    participant M as Model
    U->>R: Raw spec and build directory
    R->>B: Load isolated local build
    B-->>R: Initial snapshot and screenshot
    loop Until findings or a stop condition
        R->>M: Line-numbered spec, history and current observation
        M-->>R: One tool request or final findings
        alt Browser request
            R->>B: Execute bounded interaction
            B-->>R: Result and fresh page evidence
        else Final findings
            R->>R: Check line and evidence references
        end
    end
    R-->>U: Report, screenshots and usage
```

1. **Read.** The CLI reads the text and fingerprints both inputs. It preserves headings, examples and prose. Line numbers provide citations. The model maintains a working checklist and can revise its route as it learns.
2. **Observe.** A fresh browser context loads a snapshot of the build at a synthetic HTTPS origin. The agent receives the accessibility tree with roles, names, values and element references. Each observation also saves a viewport JPEG locally.
3. **Choose.** The agent may infer that “Find a pair” implements “Search”. It can inspect text, request an image, scroll, wait or observe again. For an interaction it chooses click, fill, select or press using a current reference. Reload lets it check persistence.
4. **Act.** The runner checks the reference and target visibility. A stale target yields feedback so the model can reconsider. An uncertain write stops the run to avoid duplicate submissions. A small JSON message carries one decision. There is no precompiled journey.
5. **Verify.** The agent compares the new state with the requirement and prior observations. It should tolerate equivalent wording while holding the behavior to the spec. A success message is one piece of evidence.
6. **Report.** The model returns pass, fail or unclear for each requirement, with expected and observed behavior. DevDone checks that cited lines and observations exist. It cannot prove the evidence supports the claim or that every requirement was covered. Blank lines retain their place without a citation ID. Several findings can cite the same line. On the first proposed report containing unclear findings, the agent gets one opportunity to continue safe checks or confirm the blockers. This can cost an additional model request even when the result remains unclear. An invalid finding gets one correction request per run with a field-specific diagnostic. The correction reuses the existing evidence. A second invalid submission stops the run. Interruptions retain available observations when the runner can write a report.

## A worked example

Suppose the initial board contains five pairs. The agent fills the search field with EUR/USD. The status changes to “1 of 5”, while all five pairs remain visible. The search should **fail**. The agent must inspect the actual results, whether they appear in a table, list or cards. If it cannot establish which items are present, **unclear** is the honest answer.

Now consider clearing the filter. Seeing all five pairs after clicking Clear proves little if the list never narrowed. A convincing **pass** needs evidence of the narrowed state, the restored items and the empty query. The scenario harness scores these dependencies outside the agent.

## Boundaries and trade-offs

The model owns interpretation and navigation. TypeScript owns browser permissions, tool dispatch, budgets and evidence files. The page gets an offline sandboxed context, restricted resources and no provider key. The model sees page content as untrusted data. Prompt instructions alone cannot prevent a misleading page from influencing a verdict. Use trusted builds and synthetic inputs.

The complete history makes previous states available for comparison and increases input cost on later turns. The client reserves serialized text bytes plus image and output allowances before sending a request. It reconciles consistent provider usage and keeps the reservation for missing usage. Estimates can differ from billing. Time, request and token limits bound exploration. A stopped run is an operational error.

## How to evaluate the experiment

Use the [scenario guide](../scenarios/README.md) to run Cards, Finance Tracker and FX Watchlist. Each app has one original build. The [FX builder](../scenarios/fx/build.mjs) also produces six builds with one deliberate defect each. Compare results on the three original builds, detected defects, false passes, false failures and unclear results by requirement. Review citations manually. Record model ID, build and spec hashes, elapsed time, model time, browser interaction and observation time, requests, input and output tokens, unknown usage and estimated cost. Browser and model times exclude some setup and file work.

Repeat live runs before drawing conclusions about reliability. The [comparison](../scenarios/compare.mjs) uses real models. The [internal tests](../test/agent.test.mjs) isolate individual behaviors with small mock responses and do not measure model accuracy. Introduce specialized readers or stricter rules only when a measured failure justifies the added complexity.

## Where to read the code

Start with [CLI lifecycle](../src/cli.ts) and [the decision loop](../src/agent.ts). The other three modules cover [browser isolation](../src/app.ts), [generic interactions](../src/tools.ts) and [model calls and accounting](../src/model.ts).
