# DevDone

Give DevDone a written specification and a local static build. One AI agent explores the UI in Chromium through Playwright and reports what it saw, with screenshots and references to the specification.

**Experimental and advisory.** A model can overlook requirements or misinterpret evidence. Review the trace before relying on a result. Read the [Phase 6 design](https://github.com/bgorkem/devdone/blob/main/docs/DESIGN.md) and [scenario guide](https://github.com/bgorkem/devdone/blob/main/scenarios/README.md).

## Install the CLI

Version 0.2.0 replaces the previous CLI and verification strategies. Use Node.js 22. Install the package in a project and install the matching Playwright browser.

```sh
npm install --save-dev devdone@0.2.0
npx playwright install chromium
npx devdone --help
```

After configuring the provider below, run `npx devdone verify --spec ./requirements.md --app-dir ./build`. The bundled examples and benchmark scripts require a repository checkout.

## Try it locally

Use Node.js 22 and npm from the repository root. These commands run without model credentials.

```sh
npm ci
npx playwright install chromium
npm test
npm ci --prefix scenarios/finance-tracker
npm run build --prefix scenarios/finance-tracker
npm run scenarios
```

The scenario command uses a scripted local provider by default. It exercises the real CLI and browser. To use an installed Chrome with sandbox support, set `DEVDONE_EXPLORATION_BROWSER=chrome`.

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
node dist/cli.js verify --spec scenarios/finance.md --app-dir scenarios/finance-tracker/dist
```

For your own app, substitute a UTF-8 text or Markdown file up to 64 KiB and a static build directory containing index.html. Use a self-contained single-page app. External services, server routes, downloads, frames and additional windows are unsupported. The agent can interact with the app and reload it. It cannot run shell commands or arbitrary JavaScript.

```sh
node dist/cli.js verify --spec ./requirements.md --app-dir ./build --out ./reviews --json
```

## Read the result

Each run creates a private run directory under `.devdone/runs` or the supplied output parent. Use a trusted output path without symlinked ancestors. Open report.json for the original spec, input fingerprints, actions, numbered accessibility snapshots, JPEG filenames, findings and usage. Match a finding's line to the spec and its evidence numbers to observations. The JSON flag prints a summary with the directory path.

| Exit | Meaning |
| --- | --- |
| 0 | All reported findings passed. Coverage can be incomplete |
| 1 | Setup, browser, isolation, provider or budget failure. Check for a partial report |
| 2 | At least one failed or unclear finding |

The runner limits requests to 40 and signals cancellation at five minutes. Each request resends the conversation. A conservative reservation can stop a run before its token ceiling. For separate rates set all three variables DEVDONE_MODEL_INPUT_USD_PER_MILLION, DEVDONE_MODEL_CACHED_INPUT_USD_PER_MILLION and DEVDONE_MODEL_OUTPUT_USD_PER_MILLION. These decimal rates override the fallback. The runner reserves uncached input and maximum output separately. Missing cache details are priced as uncached input. Check provider billing for actual charges and use provider-side limits for hard spending controls.

For development run `npm run typecheck`, `npm test` and `npm run scenarios`. See [testing instructions](https://github.com/bgorkem/devdone/blob/main/scenarios/README.md) for the optional seven-build FX comparison.

[MIT license](LICENSE)

See the [0.2.0 live baseline](docs/benchmark-v0.2.0.md) for results, costs and scoring limitations.
