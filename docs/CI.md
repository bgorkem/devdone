# CI pipeline integration

This guide wires DevDone into a pull-request gate. The recommended path is GitHub Actions with [`templates/devdone-gate.yml`](../templates/devdone-gate.yml). The same commands work on GitLab CI, CircleCI, and self-hosted runners.

`README.md` is the operator guide. This file is the pipeline recipe.

## Prerequisites

- Node.js `>=20`
- A running app URL, or a path to a local `.html` file, for `verify --url`
- `DEVDONE_MODEL_API_KEY` for an OpenAI-compatible chat completions API
- Chromium for Playwright: `npx playwright install --with-deps chromium`
- `gh` on the runner when the job reads `--pr` or posts a comment with `--post`

Set model variables in the environment. Do not pass the key as a CLI argument. The CLI does not read a `.env` file. The key is never printed.

| Variable | Required | Meaning |
|---|---|---|
| `DEVDONE_MODEL_API_KEY` | yes | Secret for the chat completions API. |
| `DEVDONE_MODEL_BASE_URL` | no | API root. Default `https://api.openai.com/v1`. |
| `DEVDONE_MODEL` | no | Verifier model name. Default `gpt-4o-mini`. |
| `DEVDONE_MODEL_BUDGET_TOKENS` | no | Token budget for the run. Default `32000`. |
| `DEVDONE_BUILDER_MODEL` | no | Builder model name. In `--mode gate`, a set builder model also turns on `--strict-isolation`. |
| `DEVDONE_METRICS_FILE` | no | JSONL ledger path. Used when `verify --metrics` is omitted. |

Install Playwright as a runtime dependency of `devdone`. After `npm install`, still run `npx playwright install chromium` (or `--with-deps chromium` on a fresh Linux runner) so Chromium is present.

## GitHub Actions (recommended)

### 1. Copy the workflow

Copy [`templates/devdone-gate.yml`](../templates/devdone-gate.yml) to `.github/workflows/devdone-gate.yml` in the repository that owns the app under test.

From a published package:

```bash
mkdir -p .github/workflows
cp node_modules/devdone/templates/devdone-gate.yml .github/workflows/devdone-gate.yml
```

From a clone of this repository:

```bash
mkdir -p .github/workflows
cp templates/devdone-gate.yml .github/workflows/devdone-gate.yml
```

Replace the **Build and start the app** step with the commands that produce a running URL (or a local HTML file) for `--url`. The template example serves a static production build on `http://127.0.0.1:4173`.

The job runs on `pull_request`. It checks out the app and a pinned DevDone tree, builds and starts the app, runs:

```bash
node "$DEVDONE_CLI" verify \
  --mode gate \
  --pr "$PR_NUMBER" \
  --url http://127.0.0.1:4173 \
  --out .devdone/proof \
  --post \
  --metrics .devdone/metrics.jsonl \
  --json
```

then uploads `.devdone/proof` and re-checks the bundle.

`--mode gate` enables diff triage, turns on `--strict-isolation` when a builder model is set, and appends a **DevDone Gate Summary** to `GITHUB_STEP_SUMMARY`. `--post` comments on the pull request. Without `--post`, commenting is a dry run.

### 2. Configure the secret and optional variables

In the consuming repository:

1. Add a repository secret named `DEVDONE_MODEL_API_KEY`.
2. Optionally add repository variables `DEVDONE_MODEL`, `DEVDONE_MODEL_BASE_URL`, `DEVDONE_MODEL_BUDGET_TOKENS`, and `DEVDONE_BUILDER_MODEL`.

The workflow maps those values into the job environment:

```yaml
DEVDONE_MODEL_API_KEY: ${{ secrets.DEVDONE_MODEL_API_KEY }}
DEVDONE_MODEL_BASE_URL: ${{ vars.DEVDONE_MODEL_BASE_URL }}
DEVDONE_MODEL: ${{ vars.DEVDONE_MODEL }}
DEVDONE_MODEL_BUDGET_TOKENS: ${{ vars.DEVDONE_MODEL_BUDGET_TOKENS }}
DEVDONE_BUILDER_MODEL: ${{ vars.DEVDONE_BUILDER_MODEL }}
```

A missing `DEVDONE_MODEL_API_KEY` makes `verify` exit `1` before the browser starts.

### 3. Pin `DEVDONE_REF`

The template checks out `bgorkem/devdone` at `DEVDONE_REF`, which defaults to `main`. Pin a release tag or commit SHA before relying on the gate:

```yaml
DEVDONE_REF: v0.1.0   # or a full commit SHA
```

An unpinned `main` can change the CLI between pull-request runs.

### 4. Require the status check

In the repository rules for the default branch:

1. Open **Settings → Branches** (or **Rules → Rulesets**).
2. Edit the protection rule for `main`.
3. Enable **Require status checks to pass before merging**.
4. Add the check named **DevDone Loop 5 gate** (the job `name` in the template).

The workflow reports the DevDone exit code in a final step. Exit `0` is proven. Exit `3` is not proven, a blocked triage verdict, a strict-isolation violation, or a tampered bundle. The job fails unless that code is `0`.

### 5. Inspect `GITHUB_STEP_SUMMARY`

GitHub Actions sets `GITHUB_STEP_SUMMARY` to a writable path. In `--mode gate`, DevDone appends a compact summary with the overall verdict, criteria passed/total, triage verdict, bundle digest, and isolation status. Open the workflow run and read the job summary. A write failure warns on stderr and does not crash the run.

### 6. Verify the uploaded proof bundle

The template uploads `.devdone/proof` and `.devdone/metrics.jsonl` as the `devdone-proof` artifact. In the same job, the workflow records `manifestSha256` immediately after `verify` and re-checks the proof directory against that captured value. That detects a later edit of the uploaded files.

`--digest` is an independent check only when the expected value was recorded on a separate channel before artifact handling: the **Bundle digest** line in `GITHUB_STEP_SUMMARY`, or `manifestSha256` from the `verify --json` output saved at run time. After download, pass that recorded digest. Reading `manifestSha256` back out of the downloaded `evidence.json` is not independent: a rewritten bundle can update the hashes and write a matching digest into the same file.

```bash
# DIGEST comes from the job summary or from the verify --json output recorded at run time.
npx devdone verify-bundle .devdone/proof --commit "$GITHUB_SHA" --digest "$DIGEST"
```

A rewritten manifest fails `--digest` even if its self-hash is consistent. `--commit` requires `git.commitSha` to match the full SHA or a prefix of at least 7 hex characters.

Exit `0` means the bundle is intact. Exit `3` means tampering or a `--commit` / `--spec` / `--digest` mismatch. Exit `1` means the directory or manifest is missing.

On `pull_request`, `GITHUB_SHA` is the merge commit that `actions/checkout` uses by default. Pass that same SHA to `verify-bundle --commit`.

## Generic CI (GitLab CI, CircleCI, self-hosted)

Any runner that can start the app, set the model environment, and keep the proof directory can run the same gate. Fetch the base ref first so `git diff origin/main...HEAD` has a merge base.

```bash
# 1. Install, build, and start the app (replace with the app's own commands).
npm ci
npm run build
npm run preview -- --host 127.0.0.1 --port 4173 --strictPort &
# wait until http://127.0.0.1:4173/ responds

# 2. Install DevDone and Chromium.
npm install devdone
npx playwright install --with-deps chromium

# 3. Run the Loop 5 gate against the local base ref.
export DEVDONE_MODEL_API_KEY=...          # from the CI secret store
npx devdone verify \
  --mode gate \
  --file criteria.md \
  --base origin/main \
  --url http://127.0.0.1:4173 \
  --out .devdone/proof \
  --metrics .devdone/metrics.jsonl \
  --json > /tmp/devdone-verify.json

# 4. Re-check the proof bundle against the digest recorded from verify --json.
DIGEST=$(node --input-type=module -e '
  import { readFileSync } from "node:fs";
  process.stdout.write(JSON.parse(readFileSync("/tmp/devdone-verify.json", "utf8")).manifestSha256);
')
npx devdone verify-bundle .devdone/proof --commit "$(git rev-parse HEAD)" --digest "$DIGEST"

# 5. Upload .devdone/proof (and .devdone/metrics.jsonl) as CI artifacts.
```

`--mode gate` needs a criteria source: `--file`, `--spec`, `--issue`, or `--pr`. The snippet above uses `--base origin/main` for triage. Pass `--pr <n>` when the job should read the linked issue and, with `--post`, comment on that pull request.

Keep `verify` and `verify-bundle` as separate steps so a failed gate still uploads proof. Fail the pipeline when either command exits non-zero.

## Tracking factory metrics over time

`devdone verify --metrics .devdone/metrics.jsonl` appends one JSONL record after `evidence.json` is written. When `--metrics` is omitted, `DEVDONE_METRICS_FILE` is used. The ledger is append-only. Parent directories are created as needed.

Two ways to keep history:

1. **Persist the ledger.** Cache or commit `.devdone/metrics.jsonl` (or store it as a CI artifact that the next run restores) and append on every gate run.
2. **Aggregate archived proof directories.** `devdone metrics` also accepts a directory. It scans for proof bundles (`evidence.json` next to `verdict.json`), including nested archive folders, so the same KPIs can be computed from saved artifacts without a ledger file.

```bash
npx devdone metrics .devdone/metrics.jsonl --since 7d --mode gate
npx devdone metrics ./artifacts/devdone-proof --json
```

`--since` accepts `7d`, `30d`, `24h`, or an ISO date such as `2026-12-01`. `--mode` keeps `sensor`, `gate`, or `default` runs. An empty match still exits `0` and prints a clear empty report.

The report includes total runs, pass rate, first-pass proof rate, average sensor retries before a gate pass, triage verdict shares, median and p95 latency and model calls, and isolation compliance.
