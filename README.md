# DevDone

Give DevDone a written specification and a local static build. One AI agent explores the UI in Chromium through Playwright and reports what it saw, with screenshots and references to the specification.

**Experimental and advisory.** A model can overlook requirements or misinterpret evidence. Review the trace before relying on a result.

| I want to… | Start here |
| --- | --- |
| Check my own app | [Install the CLI](#install-the-cli), [configure a provider](#run-a-live-verification) and [read the report](#read-the-result) |
| Check my app on pull requests | [GitHub Actions tutorial](docs/github-actions.md) · [Working FX demo](https://github.com/bgorkem/devdone-speckit-demo/blob/main/.github/workflows/devdone-gate.yml) |
| Contribute without an API key | [Run the internal tests](#try-it-locally) |
| Understand the nine scenarios | [App sources, requirements and expected results](scenarios/README.md) |
| Compare model performance | [Phase 7A results](docs/benchmark-phase-7a.md) · [0.3.1 baseline](docs/benchmark-v0.3.1.md) · [0.2.0 results](docs/benchmark-v0.2.0.md) · [Per-run CSV](docs/benchmark-v0.2.0.csv) |
| Work on the agent | [Design and code walkthrough](docs/DESIGN.md) · [CLI](src/cli.ts) · [Agent loop](src/agent.ts) |
| Follow development | [Roadmap](docs/ROADMAP.md) · [Security and reporting](SECURITY.md) · [Release process](docs/npm-release.md) |

## Experiments and versions

| CLI version | Experiment or milestone | What changed |
| --- | --- | --- |
| 0.2.0 | [Phase 6](docs/benchmark-v0.2.0.md) | One agent explores the app with Playwright. |
| 0.3.0 | [GitHub integration](docs/github-actions.md) | DevDone reads requirements from the pull request. |
| 0.3.1 | [Four-model baseline](docs/benchmark-v0.3.1.md) | The original prompt provides the comparison for Phase 7A. |
| **0.3.2** | **[Phase 7A](docs/benchmark-phase-7a.md)** | The prompt tells the agent to report a failed action without trying a workaround. |

The table maps experiments to CLI versions. Check [npm](https://www.npmjs.com/package/devdone) for availability. [Phases 7B–7D](docs/ROADMAP.md#prompt-experiments) have no assigned versions yet.

## Install the CLI

Automatic PR detection is available in DevDone 0.3.0 and later. Use Node.js 22. Install the package in a project and install the matching Playwright browser.

```sh
npm install --save-dev devdone@^0.3.0
npx playwright install chromium
npx devdone --help
```

Next, [configure the provider and verify your build](#run-a-live-verification). The bundled examples and benchmark scripts require a repository checkout.

## Try it locally

The [DevDone repository](https://github.com/bgorkem/devdone) includes two examples. [Cards](scenarios/cards/index.html) checks [book search and reset](scenarios/books.md). [Finance Tracker](scenarios/finance-tracker/README.md) checks [expense entry and persistence](scenarios/finance.md). Use Node.js 22 and npm. The internal tests require no provider credentials. Benchmarking the examples requires an API key.

```sh
git clone https://github.com/bgorkem/devdone.git
cd devdone
npm ci
npx playwright install chromium
npm test
```

From an existing checkout, start at `npm ci`. When you run a comparison, the runner [prepares the selected apps](scenarios/setup.mjs) automatically. It builds Finance Tracker and uses Git to clone [FX Watchlist](scenarios/README.md#include-the-fx-benchmark) from GitHub. Git and network access are required for FX. The original FX build and six deliberate faults bring the total to **nine scenarios across three apps**.

To try the [Phase 7A prompt](docs/benchmark-phase-7a.md) from this checkout, run `npm run build`, then use `node dist/cli.js verify` in place of `npx devdone verify` with the same arguments and provider configuration. The npm release `devdone@0.3.1` uses the earlier prompt. The comparison runner requires a repository checkout.

## Compare models

**These commands spend provider credit.** Export your OpenAI key as `DEVDONE_MODEL_API_KEY` and set `DEVDONE_EXPLORE_MAX_CENTS` [per model](scenarios/README.md#compare-two-models). The default pair is GPT-5.4 and GPT-5.5. Use [`--models`](scenarios/README.md#choose-models) to select one or more candidates.

| Scope | Command |
| --- | --- |
| All nine scenarios | `npm run compare` |
| Astra only, all nine scenarios | `npm run compare -- --models gpt-6.3-astra` |
| FX Watchlist, all seven builds | `npm run compare -- --fx` |
| Cards | `npm run compare -- --cards` |
| Finance Tracker | `npm run compare -- --finance-tracker` |

A tick means the verdict matched the expected outcome, including an intentional failure. [See an example](scenarios/README.md#read-a-scenario-result). To use installed Chrome with sandbox support, set `DEVDONE_EXPLORATION_BROWSER=chrome`.

## Run a live verification

Use a trusted Chat Completions provider supporting JSON object responses, max_completion_tokens and images for screenshot requests. Export these variables in your shell. DevDone does not load .env files.

| Variable | Meaning |
| --- | --- |
| DEVDONE_MODEL_API_KEY | Secret provider key |
| DEVDONE_MODEL | Model ID available to your account |
| DEVDONE_MODEL_BASE_URL | API root, defaults to https://api.openai.com/v1 |
| DEVDONE_EXPLORE_USD_PER_MILLION | Fallback whole USD per million tokens. Round the highest applicable token rate up |
| DEVDONE_EXPLORE_MAX_CENTS | Positive whole cents for one run, or the whole scenario suite |
| DEVDONE_MODEL_BUDGET_TOKENS | Optional per-run token ceiling, default 200000, maximum 1000000 |

**Live commands can incur charges.** The provider receives the spec, observations, interaction history and any requested screenshots. Use synthetic data and a dedicated public build with no secrets. Keep reports private.

```sh
npx devdone verify --spec ./requirements.md --app-dir ./build --out ./reviews --json
```

Supply a UTF-8 text or Markdown file up to 64 KiB and a static build directory containing index.html. Use a self-contained single-page app. External services, server routes, downloads, frames and additional windows are unsupported. The agent can interact with the app and reload it. It cannot run shell commands or arbitrary JavaScript.

To try a live run on [Finance Tracker](scenarios/finance-tracker/README.md) after the [local setup](#try-it-locally), run the built CLI from the repository root.

```sh
npm ci --prefix scenarios/finance-tracker
npm run build --prefix scenarios/finance-tracker
node dist/cli.js verify --spec scenarios/finance.md --app-dir scenarios/finance-tracker/dist
```

## Read the result

Each run creates a private run directory under `.devdone/runs` or the supplied output parent. Use a trusted output path without symlinked ancestors. Open report.json for the original spec, input fingerprints, actions, numbered accessibility snapshots, JPEG filenames, findings and usage. Match a finding's line to the spec and its evidence numbers to observations. The JSON flag prints a summary with the directory path.

| Exit | Meaning |
| --- | --- |
| 0 | All reported findings passed. Coverage can be incomplete |
| 1 | Setup, browser, isolation, provider or budget failure. Check for a partial report |
| 2 | At least one failed or unclear finding |

The runner limits requests to 40 and signals cancellation at five minutes. Each request resends the conversation. A conservative reservation can stop a run before its token ceiling. For separate rates, set all three [pricing variables](src/model.ts). These decimal USD rates per million tokens override the fallback.

- `DEVDONE_MODEL_INPUT_USD_PER_MILLION`
- `DEVDONE_MODEL_CACHED_INPUT_USD_PER_MILLION`
- `DEVDONE_MODEL_OUTPUT_USD_PER_MILLION`

The runner reserves uncached input and maximum output separately. Missing cache details are priced as uncached input. Check provider billing for actual charges and use provider-side limits for hard spending controls.

## GitHub Actions

In 0.3.0, write `Requirements: #142` in the PR description to use a public issue from the same repository. Run `devdone verify --app-dir dist` in the GitHub Actions pull request job. DevDone reads the issue anonymously with no GitHub token. It also accepts a repository file under `specs/`, a closing reference or inline acceptance criteria. A root `requirements.md` is optional. An explicit `--spec` takes priority.

Follow the [GitHub Actions tutorial](docs/github-actions.md) to add a PR check to your own app. It includes a copyable workflow, API key setup, spending limits and a walkthrough of the [FX Watchlist run](https://github.com/bgorkem/devdone-speckit-demo/actions/runs/52195150273).

## Development

Run `npm run typecheck` and `npm test` for [agent tests](test/agent.test.mjs) and [report tests](test/report.test.mjs). [GitHub Actions](.github/workflows/devdone.yml) checks same-repository PRs targeting `main`, including a [live Cards comparison](scenarios/README.md#github-actions) for the repository owner. Fork PRs skip both jobs.

[MIT license](LICENSE)
