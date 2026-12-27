# Advisory exploration

Use `explore` to run a reviewed plan against a reviewed static app build or a trusted, self-contained HTML fixture. Use `check-exploration` to replay the resulting evidence without Chromium, the original app, a provider or a network connection. Scripted exploration and replay work without model credentials. Live exploration is opt-in.

## Run a built React app

Use `--app-dir` for a production build with separate assets. The CLI reads the public build directory directly. No preview server, development server, model key or backend is needed. Build only code you trust in an environment without secrets.

From a checkout with DevDone and Playwright Chromium installed, try the [Finance Tracker plan](examples/static-app/plan.json).

```sh
npm run build
npm ci --prefix reference/finance-tracker
npm run build --prefix reference/finance-tracker
node dist/cli.js explore \
  --spec docs/examples/static-app \
  --plan docs/examples/static-app/plan.json \
  --app-dir reference/finance-tracker/dist
```

The example starts with an empty list, fills Amount and Category, submits once and checks both the row count and the label of the new expense. No source changes to the React app are required.

## Live planning and navigation

Use `--live --policy` with a trusted static build. Review the [source](examples/live/spec.md) and [policy](examples/live/policy.json) together. The policy pins the source SHA-256, declares readiness and table completeness, and lists the exact approved actions in order. It has no draft or expected results. A change to source bytes requires a new review and digest.

**Only use public synthetic data.** The planner receives the complete source as numbered lines and the supported operations. The navigator receives accessibility snapshots, the current goal and remaining candidate actions, including values. Both roles use the same provider. Review the endpoint before supplying credentials. The browser remains offline.

After building Finance Tracker as above, set `DEVDONE_MODEL_API_KEY` through your usual secret manager and set `DEVDONE_MODEL` to a compatible model. The default base URL is `https://api.openai.com/v1`. Override `DEVDONE_MODEL_BASE_URL` only with a trusted HTTPS endpoint supporting chat completions, JSON objects and `max_completion_tokens`. Redirects are disabled. Plain HTTP is limited to `127.0.0.1` with the literal dummy key `local`.

Choose a whole-dollar rate per million tokens that rounds **up** from the highest applicable input or output price. Set the run cap in whole US cents. The numbers below illustrate the calculation. Check the rate for your model before running.

```sh
DEVDONE_EXPLORE_USD_PER_MILLION=10 DEVDONE_EXPLORE_MAX_CENTS=50 \
  node dist/cli.js explore --live \
    --spec docs/examples/live \
    --policy docs/examples/live/policy.json \
    --app-dir reference/finance-tracker/dist --json
```

The example allows up to 50,000 budgeted tokens. The effective ceiling is the smaller of the spending allowance and `DEVDONE_MODEL_BUDGET_TOKENS` (default 100,000, maximum 500,000). The CLI reserves one token per serialized request byte plus 256 for overhead and 8,192 planner or 512 navigator output tokens. It charges reported total usage when available and retains the reservation for unknown usage. This estimate assumes the configured rate and token bounds. Set a provider-side limit for a hard billing cap.

Planning and navigation share 24 attempts and a 120-second deadline. HTTP 429 and 5xx may retry up to three attempts per decision. A rejected draft stops before browser launch. Each action must follow the reviewed order and depend on the previous checkpoint. At least one final read must be mandatory. The navigator can choose the exact goal or stop. The evaluator scores the frozen expectations from browser evidence. Review the generated claims and uncovered passages even when all checks are supported.

JSON `usage` includes requests, provider-reported `tokens`, `unknownUsage` (attempt count), `chargedTokens` and `estimatedMaxMicroUsd`. The bundle records the model, prompt digest, generated draft and attempt accounting for offline replay. A planning failure returns diagnostics without a completed bundle. Replay checks internal consistency and cannot authenticate a provider bill.

## Review the fixture policy

A plan for `--app-dir` includes a top-level `app` object.

```json
{
  "ready": { "role": "heading", "name": "Finance Tracker" },
  "completeTable": true
}
```

Choose a unique, visible heading, button or textbox in the main region that indicates the app is ready at every checkpoint. A busy region or an explicit negative readiness marker still prevents measurement. Only set `completeTable` to true after checking that one native table renders the complete dataset. Keep it false for virtualized or paginated results. Missing, hidden or ambiguous tables cannot establish zero rows. A reviewed, empty table with a rendered body and positive width may have zero height.

### Build identity and isolation

- DevDone snapshots the build in memory and hashes relative paths and file contents, including unused assets. Pass a previously trusted `--build-digest` to reject a different build before launch. The same flag on `check-exploration` compares the recorded build identity offline. Use `--digest` separately to pin the complete evidence manifest.
- Supply a dedicated public directory with a root `index.html`, JS modules, CSS, fonts and images. Use simple filenames with letters, digits, periods, hyphens and underscores. Hidden files, links, additional HTML pages, unsupported extensions and source maps are rejected. Limits are 512 entries, eight nested directories, 8 MiB per file and 32 MiB total.
- Chromium runs with sandboxing requested and an empty inherited environment. Each attempt uses a fresh offline context with a synthetic HTTPS origin. Only the initial document and static GET requests for captured assets are served. No cookies or storage from a personal browser are used. Network APIs, secondary navigation, popups, frames, downloads and service workers are unsupported. An observed policy violation stops the run.
- Use reviewed builds with synthetic data. These browser controls do not provide host-level isolation for hostile code. Run untrusted builds only in a separately isolated disposable environment with network denial and no secrets. The CLI does not install dependencies or execute project build scripts.

## Try the single-document example

From a built checkout with Playwright Chromium installed, serve the [example](examples/explore/index.html) in one terminal.

```sh
python3 -m http.server 47183 --bind 127.0.0.1 --directory docs/examples/explore
```

In a second terminal, run the following from the repository root.

```sh
node dist/cli.js explore \
  --spec docs/examples/explore \
  --plan docs/examples/explore/plan.json \
  --url http://127.0.0.1:47183/ \
  --out .devdone/exploration
```

The browser checks that the session is Ready, clicks Start once and reads the status again. The claim is supported if it reads Running. To see a contradiction, serve a copy of the HTML that leaves the status at Ready after the click. If the initial status was already Running, the starting condition is contradicted and the conditional claim remains unverified.

Save the printed run directory and manifest digest separately. Stop the server and substitute those values below.

```sh
node dist/cli.js check-exploration "<run-directory>" \
  --spec docs/examples/explore --digest "<manifest-sha256>" --json
```

## Inputs and limits

- Choose exactly one `--file` or `--spec` for capture. A spec directory resolves to `spec.md`. UTF-8 prose up to 64 KiB works without the legacy parser.
- Supply a trusted [plan file](examples/explore/plan.json) of at most 128 KiB. This scripted pilot uses no model. Review the proposed checks and the separate list of permitted actions. Pin the exact source bytes with `shasum -a 256 path/to/spec.md`. Changes to whitespace or line endings require a new pin and review of the line citations.
- Plans start with observations. Later stages each name one action and the facts required to dispatch it. A claim lists the observations that must hold. Cite a unique quote on a one-based source line for each claim. Uncited passages stay visible. A citation alone cannot establish that the plan captured the intended meaning.
- With `--url` instead of `--app-dir`, omit the plan’s `app` field. The CLI fetches one HTML document up to 2 MiB over loopback HTTP(S). Redirects, credentials, queries and fragments are rejected. Chromium loads that document offline. Use inline scripts and styles. Apps that fetch assets or data at runtime need a different fixture. The page must expose a single main region with `data-ready="true"`. Table reads require a complete native table with `data-complete="true"`.
- Use public synthetic inputs only. The bundle contains source text, plan literals, actions and measured values. It omits the URL, HTML, browser snapshots, screenshots and video. Offline mode does not make untrusted scripts safe.
- Each run gets a private child of `--out` (default `.devdone/exploration`). Use a trusted parent without symlinks. An interrupted run can leave a partial directory. Only runs with a valid manifest and consistent replay are usable.

## Reading results

Add `--json` to either command for one machine-readable result. Inspect `execution` and `stopReason` first. Then inspect claim `counts`, `findings`, expected and observed `facts`, and `unresolved` source ranges. Evidence numbers refer to the journal in `exploration.json`.

| Command | 0 | 1 | 2 | 3 |
| --- | --- | --- | --- | --- |
| explore | Completed advisory report, including contradictions and abstentions | Usage or operational failure | Empty source | Reserved |
| check-exploration | Consistent replay, including a recorded failed run | Usage or missing input | Reserved | Invalid bundle or mismatched pin |

Each run contains a canonical `exploration.json` document, a separate per-claim `ledger.jsonl` and a `manifest.json` hashing both files. The manifest digest covers its exact bytes. Keep that digest in an independent trusted location. The exploration ledger is separate from legacy metrics.

The reader checks the file set and hashes, rebuilds the plan and citations, replays events and compares the report and ledger. Pass `--file` or `--spec` to compare the original source. Optional `--commit` checks the recorded working-directory Git revision, which can differ from the served build. The input HTML or static snapshot has a separate build digest. A locally consistent bundle remains `unanchored` unless a supplied `--digest` matches. Trust depends on the origin of that pin.
