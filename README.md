# DevDone

**DevDone proves that a pull request actually does what its issue asked for.**

You write acceptance criteria as Given/When/Then in a GitHub issue, as EARS / AWS Kiro requirements, or as a GitHub Spec Kit `spec.md`. DevDone reads them, opens the app in a Chromium browser driven by Playwright, walks through each criterion, saves a screenshot per criterion (or a video of the run) as proof, and prepares a comment with the verdict for the pull request. When every criterion passes, the verdict is **DevDone proven**.

```
criteria (GWT / EARS / Spec Kit) ──► parse ──► map to browser steps ──► run in Playwright ──► screenshots / video ──► verdict + PR comment (dry run by default)
                                                      optional: git / PR diff ──► triage gate
```

> The `verify` command runs each criterion through the agent. The model names the HTML element and the operation. The CLI only reloads, clicks, fills, selects, or checks that element. The model is required. A missing `DEVDONE_MODEL_API_KEY` exits with a usage error.

## Quick Start

From this checkout:

```bash
npm install
npx playwright install chromium
npm run build

export DEVDONE_MODEL_API_KEY=...          # never commit this

npx devdone verify --file mock/criteria.md --url mock/index.html --out .devdone/proof
npx devdone verify-bundle .devdone/proof
```

`verify` writes `evidence.json` next to the screenshots and `verdict.json`. `verify-bundle` recomputes those hashes and exits `0` when the bundle is intact.

After `npm run build`, `npx devdone` runs this package's `bin` (`dist/cli.js`), including offline and with `npx --no-install`. `node dist/cli.js` is the same entry. A bare `devdone` command is not on the path in this checkout.

After the package is published to npm, install it in the app repository and run the published CLI:

```bash
npm install devdone
npx playwright install chromium
npx devdone verify --file criteria.md --url http://127.0.0.1:4173
```

`npm install` then places `devdone` on `node_modules/.bin`. Playwright is a runtime dependency; Chromium still needs `npx playwright install chromium`.

## Advisory exploration

Run a reviewed JSON plan against a reviewed static build (`--app-dir`) or self-contained loopback HTML (`--url`) with `devdone explore`. Replay the recorded evidence offline with `devdone check-exploration`. Scripted runs and replay need no credentials. For opt-in AI planning and navigation, use [`--live --policy`](docs/EXPLORATION.md#live-planning-and-navigation) with a trusted static build. A completed exploration can contain contradicted or unverified claims. See the [runnable example and evidence guide](docs/EXPLORATION.md).

## CLI

```
devdone parse  (--file <criteria.md> | --spec <file-or-dir> | --issue <n> | --pr <n>)
               [--format <auto|gwt|ears|spec-kit>] [--repo <owner/name>]
devdone verify (--file <criteria.md> | --spec <file-or-dir> | --issue <n> | --pr <n>) --url <app>
               [--format <auto|gwt|ears|spec-kit>]
               [--out <dir>] [--video] [--headed] [--delay <ms>]
               [--repo <owner/name>] [--pr <n>] [--post]
               [--triage] [--base <ref>] [--policy <path>]
               [--builder-model <model>] [--strict-isolation]
               [--mode <sensor|gate>] [--fail-fast] [--json]
               [--metrics <path>]
devdone triage (--pr <n> | --base <ref>) [--policy <path>] [--spec <path>]
               [--file <path>] [--repo <owner/name>] [--json]
devdone verify-bundle <dir> [--commit <sha>] [--spec <path>] [--digest <sha>] [--json]
devdone metrics <jsonl-or-dir> [--since <7d|30d|YYYY-MM-DD>] [--mode <sensor|gate|default>] [--json]
devdone --help | --version
```

After `npm run build`, run it as `node dist/cli.js` or `npx devdone`. `npx` runs this package's `bin` (`dist/cli.js`) even though `npm install` does not create `node_modules/.bin/devdone`, including offline and with `npx --no-install`. A bare `devdone` command is not on the path in this checkout.

| Argument | Applies to | Meaning |
|---|---|---|
| `-f, --file <path>` | parse, verify, triage | Markdown/text file with acceptance criteria. On triage and `verify --triage`, this path is treated as a spec file. |
| `--spec <file-or-dir>` | parse, verify, triage, verify-bundle | Spec file, or a Spec Kit directory. A directory is resolved to `spec.md` inside it. On triage and `verify --triage`, this path is treated as a spec file. On `verify-bundle`, hash this file and require it to match `spec.sha256`. |
| `--format <name>` | parse, verify | Parser to use: `auto`, `gwt`, `ears`, or `spec-kit`. Default `auto`. |
| `--issue <n>` | parse, verify | GitHub issue whose body holds the criteria (read with your `gh` login). |
| `--pr <n>` | parse, verify, triage | Pull request. Its linked issue ("Closes #n") supplies the criteria unless `--file`, `--spec`, or `--issue` is given, and it is the PR the comment goes to. `triage --pr` reads that pull request's diff. |
| `-u, --url <app>` | verify | URL of the running app, or a path to a local `.html` file. |
| `-o, --out <dir>` | verify | Proof folder. Default `.devdone/proof`. Must be missing or empty. Choose a fresh path for each run. |
| `--video` | verify | Also record a video (`run.webm`). |
| `--headed` | verify | Show the browser window (default headless). |
| `--delay <ms>` | verify | Pause this many milliseconds between steps and after each criterion, so a headed or recorded run is easy to follow. Default `0`. |
| `--repo <owner/name>` | parse, verify, triage | Repository for `--issue`/`--pr`. Default: the current repo. |
| `--post` | verify | Actually post the comment to `--pr`. **Without it, commenting is a dry run**: the comment is printed and saved, nothing is sent. |
| `--triage` | verify | Also classify the pull-request or local git diff and attach the result to `verdict.json` and the PR comment. |
| `--base <ref>` | triage, verify | Local git base ref. The diff is `git diff <base>...HEAD`. On `verify --triage`, `--pr` is used unless `--base` is set explicitly. If neither is given, the base defaults to `main`. |
| `--policy <path>` | triage, verify | Policy JSON override. Default: `.devdone/policy.json` when that file exists. |
| `--json` | triage, verify, verify-bundle, metrics | Print the triage, verification, bundle-verification, or metrics summary as JSON. On `verify`, stdout is only that JSON object; progress stays on stderr. |
| `--mode <sensor\|gate>` | verify | `sensor` is Loop 4 local/agent repair: write `sensor-feedback.json` and reject `--post`. `gate` is Loop 5 CI: enable `--triage`, turn on `--strict-isolation` when a builder model is set, and append a **DevDone Gate Summary** to `GITHUB_STEP_SUMMARY` when that path is set. Omit `--mode` to keep the default verify behavior. |
| `--fail-fast` | verify | Stop after the first criterion whose verdict is not `pass`. Records `stoppedEarly` and `skippedCount`. The overall verdict stays not proven and the process exits `3`. |
| `--commit <sha>` | verify-bundle | Require `git.commitSha` in the manifest to match this full SHA or a prefix of at least 7 hex characters. |
| `--digest <sha>` | verify-bundle | Require `manifestSha256` to match this 64-character hex digest. Comparison is case-insensitive after trimming. |
| `--builder-model <model>` | verify | Builder model name recorded in `evidence.json`. When omitted, `DEVDONE_BUILDER_MODEL` is used. |
| `--strict-isolation` | verify | Exit `3` when the verifier model matches the builder model. Combined with `--triage`, this also prevents `auto-approvable`. |
| `--metrics <path>` | verify | Append one JSONL factory metrics record after `evidence.json` is written. When omitted, `DEVDONE_METRICS_FILE` is used. |
| `--since <when>` | metrics | Keep records at or after this cutoff. Accepts `7d`, `30d`, `24h`, or an ISO date such as `2026-12-01`. |
| `--mode <sensor\|gate\|default>` | metrics | Keep records whose recorded mode matches. `default` is a verify run that omitted `--mode`. |
| `-h, --help`, `-v, --version` | | Help and version. |

Exit codes: `0` every criterion passed, `parse` succeeded, standalone `triage` is `auto-approvable` / `human-review-required`, `verify-bundle` finds the bundle intact, or `metrics` printed a report (including an empty filtered report); `1` usage or runtime error, `verify-bundle` is missing the directory or manifest, or `metrics` is missing the path or cannot parse the ledger; `2` no criteria found; `3` not proven (failed, errored or unmapped), triage verdict is `blocked`, `--strict-isolation` found a matching verifier and builder model, or `verify-bundle` found tampering or a `--commit` / `--spec` / `--digest` mismatch. `verify --triage` also exits `3` when triage is `blocked`, even if every criterion passed.

Each `verify` run writes to the output folder:
- `NN-criterion-N-<verdict>.png`: a screenshot after each criterion
- `run.webm`: the video, with `--video`
- `verdict.md`: the PR comment text
- `verdict.json`: the machine-readable result
- `evidence.json`: the hashed evidence bundle for that run
- `sensor-feedback.json`: written by `verify --mode sensor` with repair feedback for coding agents. It is not a hashed evidence artifact, so `verify-bundle` still accepts the directory.

## Using the model

The model names each element. `verify` needs `DEVDONE_MODEL_API_KEY`. A missing key exits 1 before the browser starts.

Set these as environment variables in the shell, or as repository secrets and variables for CI. Do not pass the key as a CLI argument. The CLI does not read a `.env` file. The key is never printed.

| Variable | Meaning |
|---|---|
| `DEVDONE_MODEL_API_KEY` | Required secret for an OpenAI-compatible chat completions API. |
| `DEVDONE_MODEL_BASE_URL` | API root. Default `https://api.openai.com/v1`. |
| `DEVDONE_MODEL` | Verifier model name. Default `gpt-4o-mini`. |
| `DEVDONE_MODEL_BUDGET_TOKENS` | Token budget for the run. Default `32000`. After the budget is spent, remaining clauses stay `unmapped`. |
| `DEVDONE_BUILDER_MODEL` | Optional builder model name. Used when `verify --builder-model` is omitted. |
| `DEVDONE_METRICS_FILE` | Optional JSONL path. Used when `verify --metrics` is omitted. |

```bash
export DEVDONE_MODEL_API_KEY=...          # never commit this
export DEVDONE_MODEL_BASE_URL=https://api.openai.com/v1
export DEVDONE_MODEL=gpt-4o-mini
export DEVDONE_MODEL_BUDGET_TOKENS=32000

npx devdone parse --file mock/criteria.md
npx devdone verify --file mock/criteria.md --url mock/index.html --out .devdone/mock
```

What the agent does with the model:

1. **Each clause.** The agent asks the model for one JSON command and sends the current page with the clause. Given and When may `reload`, `click`, `fill`, `select`, or `check`. Then is only `check`. The command names the element by role and accessible name, or by exact text. The prompt asks the model to copy the full name from the accessibility snapshot. A visibility clause should use `visible` or `hidden`, and the smallest element for that value.
2. **One match.** The CLI looks up that exact role and name first. If nothing visible matches, it may use one unique visible element with the same name on a related control in the same role family, such as `searchbox` for `textbox`, then the same text, then a containing accessible name. Two matches are `unmapped`. The CLI does not click either one.
3. **Checks.** `visible`, `hidden`, `text`, `value`, and `count` read the named element. The CLI does not search the page for a number, a row, a list, or a bar.
4. **One correction.** If the named element is not found, the agent asks the model once more with the failed command and the same page. A text or value mismatch is not retried.
5. **No other fallback.** If the budget is spent, the call fails, or the JSON fails validation, the step is `unmapped`.

## Usage Examples

These commands assume `DEVDONE_MODEL_API_KEY` is set and the app is reachable at `--url`. In this checkout, `npx devdone` and `node dist/cli.js` are equivalent after `npm run build`.

### Given/When/Then (`--file` / `--issue` / `--pr`)

```bash
npx devdone parse --file mock/criteria.md
npx devdone verify --file mock/criteria.md --url mock/index.html --out .devdone/proof

npx devdone parse --issue 2
npx devdone verify --issue 2 --url http://127.0.0.1:4173

npx devdone parse --pr 24
npx devdone verify --pr 24 --url http://127.0.0.1:4173
npx devdone verify --pr 24 --url http://127.0.0.1:4173 --post
```

`--pr` reads the linked issue ("Closes #n") unless `--file`, `--spec`, or `--issue` is given. `--post` needs `--pr` and actually sends the comment.

### EARS / AWS Kiro requirements (`--format ears`)

```bash
npx devdone parse --file requirements.md --format ears
npx devdone verify --file requirements.md --format ears --url http://127.0.0.1:4173
```

`--format auto` (the default) picks `gwt`, `ears`, or `spec-kit` from the criteria the matching parser actually recognizes. Pass `--format ears` to require the EARS / Kiro parser.

### GitHub Spec Kit (`--spec specs/...`)

```bash
npx devdone parse --spec specs/001-expenses
npx devdone parse --spec specs/001-expenses/spec.md --format spec-kit
npx devdone verify --spec specs/001-expenses --url http://127.0.0.1:4173
```

A Spec Kit directory is resolved to `spec.md` inside it. `--spec` cannot be combined with `--file` or `--issue`.

### Loop 4 local/agent repair (`--mode sensor --fail-fast --json`)

```bash
npx devdone verify --file mock/criteria.md --url mock/index.html \
  --mode sensor --fail-fast --json --out .devdone/proof
```

`--mode sensor` writes `.devdone/proof/sensor-feedback.json` and rejects `--post`. `--fail-fast` stops after the first criterion that does not pass and exits `3`. `--json` prints the same repair object on stdout. Read the feedback file for the first failing step and screenshot path:

```bash
node --input-type=module -e '
  import { readFileSync } from "node:fs";
  const feedback = JSON.parse(readFileSync(".devdone/proof/sensor-feedback.json", "utf8"));
  console.log(feedback.overall, feedback.failures);
'
```

### Loop 5 CI merge gate (`--mode gate --pr <n> --post --builder-model ...`)

```bash
npx devdone verify --pr 24 --url http://127.0.0.1:4173 \
  --mode gate --post --builder-model gpt-4o \
  --metrics .devdone/metrics.jsonl
```

`--mode gate` enables triage, turns on `--strict-isolation` when a builder model is set, and appends a **DevDone Gate Summary** to `GITHUB_STEP_SUMMARY` when that path is set. See [CI Pipeline Integration](#ci-pipeline-integration).

### Standalone diff triage (`devdone triage --base main`)

```bash
npx devdone triage --base main
npx devdone triage --pr 24 --json
```

`triage` classifies the diff. It does not open a browser or call the model.

### Out-of-band tamper check (`devdone verify-bundle`)

```bash
npx devdone verify-bundle .devdone/proof --commit <sha> --digest <sha>
```

Use a trusted, private parent directory for `--out`. DevDone rejects symlinks and existing files or nonempty folders, including previous bundles. For example, use `--out .devdone/proof-2` for a second run. DevDone stages the bundle beside the destination and renames it into place after writing all reports. A cooperative lock prevents simultaneous runs at the same path. If a process is killed, leave its hidden staging folder and lock alone until you confirm the writer has stopped. Use a fresh path to retry. Keep metrics and GitHub summaries outside the bundle.

Pass the commit SHA and a `manifestSha256` digest recorded separately from the proof directory, such as the value printed by `verify` or saved from `verify --json`. A rewritten manifest fails even if its self-hash is consistent.

### Factory health KPIs (`devdone metrics`)

```bash
npx devdone metrics .devdone/metrics.jsonl --since 7d
npx devdone metrics .devdone/proof --json
```

## Spec Kit, EARS, and `--format`

`devdone parse` prints each criterion with `specId` and `sourceFormat`, which is the easiest way to inspect a contract before `verify`. `--format auto` (the default) picks `gwt`, `ears`, or `spec-kit` from the criteria the matching parser actually recognizes.

GitHub Spec Kit features live in a directory that contains `spec.md`. Pass either the file or the directory:

```bash
npx devdone parse --spec specs/001-expenses
npx devdone parse --spec specs/001-expenses/spec.md --format spec-kit
npx devdone verify --spec specs/001-expenses --url http://127.0.0.1:4173
```

The Spec Kit parser reads:

- User Story acceptance scenarios, tagged `US1.S1`, `US1.S2`, …
- Functional Requirements such as `FR-001: System MUST …`
- Edge Cases, tagged `EC-1`, `EC-2`, … Unstructured edge cases stay `unsupported`, so the verdict cannot treat them as proven.

`--file`, `--issue`, and `--pr` keep their existing meaning. `--spec` is an additional source and cannot be combined with `--file` or `--issue`.

## Diff triage

`devdone triage` classifies a pull-request or local git diff. It does not open a browser or call the model.

```bash
npx devdone triage --base main
npx devdone triage --pr 24 --json
npx devdone verify --file mock/criteria.md --url mock/index.html --triage --base main
npx devdone verify --pr 24 --url http://127.0.0.1:4173 --triage --policy .devdone/policy.json
```

The verdict is `auto-approvable`, `human-review-required`, or `blocked`. `verify --triage` writes that result to `verdict.json` and adds a **Gate & Triage** section to `verdict.md` and the PR comment. A failed, unmapped, or errored verification cannot stay `auto-approvable`; DevDone records it as `blocked` and keeps the diff findings.

`--spec` and `--file` are added to the spec-path list, so a change to the exact verified contract is treated as spec tampering even when the file is ordinary Markdown.

Policy comes from built-in defaults, then `.devdone/policy.json` when present, then `--policy`. A policy file may set any of these fields:

| Field | Default |
|---|---|
| `specPaths` | `**/spec.md`, `**/requirements.md`, `**/criteria*.md`, `specs/**` |
| `testPaths` | `test/**`, `tests/**`, `**/__tests__/**`, `**/*.test.*`, `**/*.spec.*` |
| `highRiskPaths` | `**/auth/**`, `**/security/**`, `**/billing/**`, `**/payment*`, `**/migrations/**`, `**/*.sql`, `.github/workflows/**`, `**/package.json` |
| `autoApprovePaths` | `docs/**`, `**/*.md`, `LICENSE`, `.gitignore` |
| `blockPaths` | _(empty)_ |
| `defaultVerdict` | `human-review-required` |

A matching `blockPaths` rule yields `blocked`. Spec, test, or high-risk changes, including added `.skip` / `.only` / `xit` / `xdescribe` lines, removed `assert` / `expect` lines, and `package.json` lifecycle script edits, yield `human-review-required`. Docs-only Markdown can be `auto-approvable`. Unknown policy fields are rejected.

## Evidence bundles

Each `devdone verify` run writes `evidence.json` next to `verdict.json` and `verdict.md`. The manifest records git commit metadata when the working directory is a git repo, the `devdone` version, a UTC timestamp, the spec hash and Spec IDs, SHA-256 hashes of every screenshot, video, and `verdict.json`, the isolated-verifier attestation, and `manifestSha256`.

`verdict.md` shows the bundle digest. Hashing that file would make `manifestSha256` depend on itself, so `evidence.json` hashes `verdict.json`, screenshots, and video. `verdict.json` records provenance without `manifestSha256` for the same reason. Tampering with a hashed artifact, or editing `evidence.json` without updating the digest, makes `verify-bundle` exit `3`.

`devdone verify-bundle <dir>` checks an existing proof directory that already contains `evidence.json` and the hashed artifacts. It recomputes `manifestSha256` and each artifact SHA-256, rejects path traversal and symlink escapes, and can require `--commit`, `--spec`, or `--digest` to match the recorded provenance. `--digest` is the out-of-band check: pass the digest you trust, and a rewritten manifest fails even if its self-hash is consistent. Exit `0` means the bundle is intact, `3` means tampering or a mismatch, and `1` means the directory or manifest is missing.

```bash
npx devdone verify --file mock/criteria.md --url mock/index.html --out .devdone/proof
npx devdone verify-bundle .devdone/proof
npx devdone verify-bundle .devdone/proof --commit HEADSHA --spec mock/criteria.md --digest MANIFESTSHA --json
```

## Context isolation

The verifier sees the app URL, the criteria, and the current page. Builder transcripts, notes, and implementation plans stay out of that context. `evidence.json` records `mode: "isolated-verifier"`, the verifier model (`DEVDONE_MODEL`), the optional builder model, and whether those names are independent after normalizing case and provider prefixes.

```bash
npx devdone verify --file mock/criteria.md --url mock/index.html --builder-model gpt-4o
DEVDONE_BUILDER_MODEL=gpt-4o npx devdone verify --file mock/criteria.md --url mock/index.html --strict-isolation
```

`--strict-isolation` treats a matching verifier and builder model as a violation: DevDone records the finding, exits `3`, and, with `--triage`, will not leave the change `auto-approvable`.

## Sensor mode, gate mode, and `--json`

`devdone verify --mode sensor` is the Loop 4 repair run. It writes `sensor-feedback.json` into `--out` with `schemaVersion`, `overall`, `proven`, counts, `stoppedEarly`, `skippedCount`, `modelCalls`, `durationMs`, `manifestSha256`, and a `failures` array. Each failure names the criterion, the first failing, unmapped, or error step, the detail, and the screenshot path. `--post` is rejected so a pre-PR sandbox run cannot comment on a pull request.

`devdone verify --mode gate` is the Loop 5 CI gate. It enables diff triage the same way `--triage` does, honoring `--pr`, `--base`, `--policy`, and `--repo`. When `--builder-model` or `DEVDONE_BUILDER_MODEL` is set, it also enforces `--strict-isolation`. If `GITHUB_STEP_SUMMARY` is set to a non-empty path, DevDone appends a compact **DevDone Gate Summary** with the overall verdict, criteria passed/total, triage verdict, bundle digest, and isolation status. A write failure warns on stderr and does not crash the run.

`devdone verify --json` prints one JSON summary on stdout, including `mode`, `verdict`, `proven`, counts, `stoppedEarly`, `modelCalls`, `durationMs`, `triage`, `provenance`, `manifestSha256`, and `failures`. With `--mode sensor`, that object also carries the `sensor-feedback.json` fields (`schemaVersion` and `overall`).

```bash
npx devdone verify --file mock/criteria.md --url mock/index.html --mode sensor --fail-fast --json
npx devdone verify --file mock/criteria.md --url mock/index.html --mode gate --base main --builder-model gpt-4o
```

## Factory metrics

`devdone verify --metrics <path>` appends one JSONL record after `evidence.json` is written. Each line is a `MetricsRecord` with `schemaVersion: "1"`, the run timestamp, mode (`sensor`, `gate`, or `default`), commit / branch / PR when known, criteria counts, overall verdict, optional triage and isolation fields, `modelCalls`, `durationMs`, and `manifestSha256`. When `--metrics` is omitted, `DEVDONE_METRICS_FILE` is used. Parent directories are created as needed. The ledger is append-only.

`devdone metrics <jsonl-or-dir>` aggregates factory KPIs. A `.jsonl` file is read as newline-delimited records. A directory is scanned for proof bundles (`evidence.json` next to `verdict.json`), including nested archive folders, so teams can compute the same report from saved proof without a ledger file. `--since` accepts relative durations (`7d`, `30d`, `24h`) or an ISO date (`2026-12-01`). `--mode` keeps `sensor`, `gate`, or `default` runs. `--json` prints the summary object. An empty match still exits `0` and prints a clear empty report.

The report includes total runs, pass rate, first-pass proof rate (the share of distinct commits or PRs whose first recorded run passed; runs without commit or PR metadata each count as their own group), average sensor retries before a gate pass (`n/a` when no sensor-to-gate sequence exists), triage verdict shares and top triggered rules, median and p95 latency and model calls, and isolation compliance for gate runs and for every run that recorded isolation metadata.

```bash
npx devdone verify --file mock/criteria.md --url mock/index.html --metrics .devdone/metrics.jsonl
npx devdone metrics .devdone/metrics.jsonl --since 7d --mode gate
npx devdone metrics .devdone/proof --json
```

## CI Pipeline Integration

Copy [`templates/devdone-gate.yml`](templates/devdone-gate.yml) into `.github/workflows/` for a drop-in Loop 5 gate. The workflow checks out this repository at `DEVDONE_REF` (pin a tag or commit SHA), runs on `pull_request`, starts the app, runs `devdone verify --mode gate --pr "$PR_NUMBER" --post --metrics .devdone/metrics.jsonl`, uploads `.devdone/proof`, then re-checks the bundle with `devdone verify-bundle .devdone/proof --commit "$GITHUB_SHA" --digest "$DIGEST"`. Record `DIGEST` from the **Bundle digest** in `GITHUB_STEP_SUMMARY` or from `verify --json` at run time. That recorded value is the independent `--digest` check.

The step-by-step recipe, including the repository secret, optional variables, branch protection, `GITHUB_STEP_SUMMARY`, generic CI, and metrics retention, is in [`docs/CI.md`](docs/CI.md).

CI reads the same model variables as a local shell. `DEVDONE_MODEL_API_KEY` comes from the repository secret and is required for issue verification. `DEVDONE_MODEL_BASE_URL`, `DEVDONE_MODEL`, and `DEVDONE_MODEL_BUDGET_TOKENS` can be repository variables. This repository's own pull-request job is [`.github/workflows/devdone.yml`](.github/workflows/devdone.yml).

## Try it on the mock app

The [mock app](mock/README.md) is a tiny static sign-up page, separate from the finance tracker.

```bash
npm install
npx playwright install chromium
npm run build

npx devdone verify --file mock/criteria.md --url mock/index.html --out .devdone/mock
npx devdone verify --file mock/criteria-failing.md --url mock/index.html --out .devdone/mock-failing --video

# Demo run you can watch: show the browser and pause 1 second between steps.
npx devdone verify --file mock/criteria.md --url mock/index.html --headed --delay 1000 --video
```

`mock/criteria-failing.md` contains one deliberately wrong expectation, clearly labelled, to show a failed check.

The mock criteria need a model key. Without one, `verify` exits 1.

## How it works

1. **Read the criteria** from `--file`, `--spec`, `--issue`, or the issue linked from `--pr` (`src/github.ts`).
2. **Parse** Given/When/Then, EARS, or Spec Kit into ordered source steps (`src/parse-criteria.ts`, with the adapters in `src/parsers/`). Every required step must run. A later step stays blocked if an earlier one fails. An unsupported instruction is `unmapped`.
3. **Prove each criterion** (`agent.prove` in `src/agent.ts`). The model names the element and the operation. The agent runs that command through one browser session (`src/browser.ts`). Then cannot click or type. Each criterion starts in a fresh browser context.
4. **Capture proof** with Playwright (`src/capture.ts`). The run shows the current Given, When, or Then clause in the top-right of the page (`src/overlay.ts`), so it appears in the window, the screenshots, and the video.
5. **Report**: `verdict.md` / `verdict.json` (`src/report.ts`), and a PR comment that is only sent with `--post` (`src/comment.ts`). With `--triage`, the same report includes the diff gate. `--mode sensor` also writes `sensor-feedback.json`. `--json` prints the machine-readable summary on stdout.
6. **Triage** (`src/triage/`): optional deterministic classification of the pull-request or local git diff. `--mode gate` turns this on automatically.
7. **Evidence bundle** (`src/provenance/`): each `verify` run hashes screenshots, video, and `verdict.json` into `evidence.json`. `devdone verify-bundle` recomputes those hashes and can check `--digest`.
8. **Factory metrics** (`src/metrics/`): optional JSONL ledger and `devdone metrics` KPIs over that ledger or over archived proof directories.

## Design: three layers

The CI job, the LLM agent, and the deterministic CLI are described in [docs/DESIGN.md](docs/DESIGN.md). The CLI acts on the page only through `src/browser.ts`. Pipeline setup is in [docs/CI.md](docs/CI.md).

## Step overlay

During a run, DevDone draws the clause it is checking in the top-right corner of the page. The label is a single fixed element, `__devdone_step_overlay`: a bold **Given**, **When**, or **Then**, a middle dot, then the criterion text, truncated with an ellipsis (`max-width: 40vw`). It sits at `top: 12px; right: 12px`, above the page (`z-index: 2147483647`), and ignores pointer events. `setOverlay` updates that same element in place; `hideOverlay` removes it at the end of the run. The page under test does not include this label.

## Project layout

```
src/
  cli.ts              command-line entry, arguments and exit codes
  mode.ts             --mode sensor/gate, --fail-fast feedback, --json summary, GITHUB_STEP_SUMMARY
  parse-criteria.ts   backwards-compatible parse entrypoint
  parsers/            pluggable requirement parsers (`gwt`, `ears`, and `spec-kit` adapters)
  github.ts           read an issue / a PR's linked issue / a PR diff via gh
  triage/             deterministic diff policy, parsing, and evaluation
  provenance/         evidence-bundle hashes, git provenance, context isolation, and verify-bundle checks
  metrics/            append-only factory metrics ledger, proof-directory ingestion, and KPI aggregation
  agent.ts            agent.prove: ask the model for a command, then run it
  model.ts            chat-completions client, retries, and the token budget
  browser.ts          single mutation path; verification is read-only
  capture.ts          Playwright session, one fresh context per criterion, screenshots, video
  overlay.ts          Given/When/Then step label in the top-right of the page
  report.ts           verdict markdown ("DevDone proven" / "DevDone not proven")
  comment.ts          PR comment via gh, dry run by default
docs/DESIGN.md               three-layer architecture and model decisions
docs/CI.md                   GitHub Actions, generic CI, and factory metrics retention
docs/ROADMAP.md              working plan for the CLI and the Finance Tracker
mock/                        static mock page and sample criteria for trying the CLI
reference/finance-tracker/   five-stage reference app, through the monthly bar chart
test/                        unit tests, fixtures, and Finance Tracker browser regressions
scripts/e2e-finance.mjs      step 4 against the real model (`npm run test:e2e`)
templates/devdone-gate.yml   drop-in Loop 5 GitHub Actions gate workflow
```

## Finance Tracker reference app

The [reference app](reference/finance-tracker/README.md) is five stages, each with acceptance criteria in `reference/finance-tracker/steps/step-N.md`. Stages 1–4 cover the shell, expense entry, the list and total, and browser persistence. Stage 5 is the monthly bar chart. A chart sentence is proven only when the model names the element to check. The category filter and GBP/USD toggle are not part of this plan. The stage plan and remaining CLI work are in [docs/ROADMAP.md](docs/ROADMAP.md). A deliberate bug can be seeded on a clearly labelled scratch branch later, to show DevDone catching a failed check. No bugs are seeded in this repo.

## Development

```bash
npm run typecheck
npm test
```

`npm test` does not build or launch the Finance Tracker. Browser regressions for that app are `node --test test/finance/*.test.mjs` after building both projects. `npm run test:e2e` needs `DEVDONE_MODEL_API_KEY` and calls the real model against step 4.

Pull requests run [`.github/workflows/devdone.yml`](.github/workflows/devdone.yml). The job builds Finance Tracker and runs its browser regressions. Without a linked issue this is a regression-only run: it produces no acceptance verdict. Linked issues are verified separately against the reference build. Same-repository runs publish the verdict and screenshots as a PR artifact and update one comment. Forks only upload the workflow proof bundle.

Each check reads the element the model named. Exact text must match. Unsupported assertions are not proven.

## Known limitations

- **`--pr` is untested.** `src/github.ts` reads an issue body, or the issue linked from a pull request, with the `gh` CLI. `--issue` was run locally against issue #2 for the finance-tracker shell. `--pr` has not been run against a real pull request.
- **Proof files are not attached to the comment.** Screenshots and video stay in the output folder. The comment names those paths and says attaching them is still a TODO (`src/report.ts`). `--post` sends the comment text only.
- **Invoke the CLI with `node dist/cli.js` or `npx devdone`.** Both work after `npm run build`. `npx` uses this package's `bin` and does not need `node_modules/.bin/devdone` or a copy from the registry. A bare `devdone` command is not on the path in this checkout. After a published install, `npx devdone` and `node_modules/.bin/devdone` both work.

## Licence

[MIT](LICENSE)
