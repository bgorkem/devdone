# Advisory exploration

Use `explore` to run a reviewed plan against a trusted, self-contained HTML fixture. Use `check-exploration` to replay the resulting evidence without Chromium, the original app, a provider or a network connection. Both commands work without model credentials.

## Try the example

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
- The CLI fetches one HTML document up to 2 MiB over loopback HTTP(S). Redirects, credentials, queries and fragments are rejected. Chromium loads that document offline. Use inline scripts and styles. Apps that fetch assets or data at runtime need a different fixture. The page must expose a single main region with `data-ready="true"`. Table reads require a complete native table with `data-complete="true"`.
- Use public synthetic inputs only. The bundle contains source text, plan literals, actions and measured values. It omits the URL, HTML, browser snapshots, screenshots and video. Offline mode does not make untrusted scripts safe.
- Each run gets a private child of `--out` (default `.devdone/exploration`). Use a trusted parent without symlinks. An interrupted run can leave a partial directory. Only runs with a valid manifest and consistent replay are usable.

## Reading results

Add `--json` to either command for one machine-readable result. Inspect `execution` and `stopReason` first. Then inspect claim `counts`, `findings`, expected and observed `facts`, and `unresolved` source ranges. Evidence numbers refer to the journal in `exploration.json`.

| Command | 0 | 1 | 2 | 3 |
| --- | --- | --- | --- | --- |
| explore | Completed advisory report, including contradictions and abstentions | Usage or operational failure | Empty source | Reserved |
| check-exploration | Consistent replay, including a recorded failed run | Usage or missing input | Reserved | Invalid bundle or mismatched pin |

Each run contains a canonical `exploration.json` document, a separate per-claim `ledger.jsonl` and a `manifest.json` hashing both files. The manifest digest covers its exact bytes. Keep that digest in an independent trusted location. The exploration ledger is separate from legacy metrics.

The reader checks the file set and hashes, rebuilds the plan and citations, replays events and compares the report and ledger. Pass `--file` or `--spec` to compare the original source. Optional `--commit` checks the recorded working-directory Git revision, which can differ from the served build. The HTML has a separate build digest. A locally consistent bundle remains `unanchored` unless a supplied `--digest` matches. Trust depends on the origin of that pin.
