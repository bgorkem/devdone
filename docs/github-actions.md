# Add DevDone to a GitHub pull request

[DevDone README](../README.md) · [FX demo workflow](https://github.com/bgorkem/devdone-speckit-demo/blob/b29a4b4c3979ad544488aa490967ce68b828b0b5/.github/workflows/devdone-gate.yml) · [Successful demo run](https://github.com/bgorkem/devdone-speckit-demo/actions/runs/52158333084)

This tutorial adds a **Verify app with DevDone** check to a personal GitHub repository. Each eligible pull request builds your app, runs one model against your written requirements, and saves a report with screenshots. You install the published [DevDone CLI](https://www.npmjs.com/package/devdone/v/0.2.0) directly in CI. You don't need to clone DevDone, run a preview server or install it in your app.

Use `devdone verify` for your app. The [model comparison command](../scenarios/README.md) runs DevDone's example apps and serves a different purpose.

## 1. Prepare the app and specification

Start with an npm project that has a committed `package-lock.json`. From the project root, check that a clean build produces a self-contained static app.

```sh
npm ci --ignore-scripts
npm run build
test -f dist/index.html
```

DevDone opens the build in an isolated browser with external network access blocked. Use local assets and synthetic data. Apps that need a running backend, external login or a live API need a self-contained demo build first. See the [supported assets and limits](../src/app.ts).

Commit a UTF-8 file named `requirements.md` in your project root. Describe behavior you can observe in the UI. For example, a search check for the FX Watchlist could read as follows.

```text
The watchlist starts with five currency pairs.
Search for EUR/USD. Only EUR/USD should remain and the count should say 1 of 5.
Clear the filters. The search box should be empty and all five pairs should return.
```

Use your own requirements or point the workflow at an existing spec. The demo uses [the complete Spec Kit Markdown file](https://github.com/bgorkem/devdone-speckit-demo/blob/b29a4b4c3979ad544488aa490967ce68b828b0b5/specs/001-fx-watchlist/spec.md). No special syntax is required.

## 2. Set up the model key and budget

In your repository, open **Settings → Secrets and variables → Actions → New repository secret**. Name it `DEVDONE_MODEL_API_KEY` and paste a dedicated API key with access to GPT-5.4. [GitHub's secret setup guide](https://docs.github.com/en/actions/how-tos/write-workflows/choose-what-workflows-do/use-secrets) covers permissions and alternatives.

**Every live run can spend provider credit**, including new commits and reruns. The example allows an estimated $0.50 and 128,000 tokens per run. Either limit can stop the run. Check the [model rates](https://developers.openai.com/api/docs/models/gpt-5.4) before use and adjust all three rates if you change models. DevDone's estimates are not a billing guarantee.

The provider receives the spec, page observations, interaction history and any screenshots the model requests. The workflow below also publishes findings to the Actions summary and retains evidence for seven days. Use only data suitable for the repository's audience. Remove the summary and upload steps if the evidence should stay off GitHub.

## 3. Add the workflow

Save the following as `.github/workflows/devdone.yml` **in your app repository**. Adjust `main`, `requirements.md`, `dist` and the build commands to match your project. The example uses Chrome on a GitHub-hosted Ubuntu runner.

**Trust boundary:** This example runs only for an owner-authored, owner-triggered PR from the same personal repository. Forks, bots and other contributors are skipped. The owner checks won't match an organization account. For a team, use a [protected environment with required reviewers](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/manage-environments) and review the exact code before releasing an environment secret. Keep the fork restriction. Code running earlier in the same job can affect later steps, even though the key is scoped to one step. Never run untrusted PR code with a secret through `pull_request_target`. See [GitHub's secure use guidance](https://docs.github.com/en/actions/reference/security/secure-use).

```yaml
name: DevDone

on:
  pull_request:
    branches: [main]

permissions:
  contents: read

jobs:
  verify:
    name: Verify app with DevDone
    if: >-
      github.event.pull_request.head.repo.full_name == github.repository &&
      github.event.pull_request.user.login == github.repository_owner &&
      github.actor == github.repository_owner &&
      github.triggering_actor == github.repository_owner
    runs-on: ubuntu-latest
    timeout-minutes: 12
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          persist-credentials: false
      - uses: actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce # v7.2.0
        with:
          node-version: 22
          package-manager-cache: false

      - name: Build the app
        run: |
          npm ci --ignore-scripts
          npm run build

      - name: Install DevDone separately from the app
        run: npm install --prefix "$RUNNER_TEMP/devdone-tool" --ignore-scripts --no-audit --no-fund devdone@0.2.0

      - name: Verify the build
        env:
          DEVDONE_MODEL_API_KEY: ${{ secrets.DEVDONE_MODEL_API_KEY }}
          DEVDONE_MODEL: gpt-5.4
          DEVDONE_MODEL_INPUT_USD_PER_MILLION: "2.50"
          DEVDONE_MODEL_CACHED_INPUT_USD_PER_MILLION: "0.25"
          DEVDONE_MODEL_OUTPUT_USD_PER_MILLION: "15"
          DEVDONE_EXPLORE_MAX_CENTS: "50"
          DEVDONE_MODEL_BUDGET_TOKENS: "128000"
          DEVDONE_EXPLORATION_BROWSER: chrome
        run: |
          "$RUNNER_TEMP/devdone-tool/node_modules/.bin/devdone" verify \
            --spec requirements.md --app-dir dist \
            --out "$RUNNER_TEMP/devdone-evidence" > "$RUNNER_TEMP/devdone-result.txt"

      - name: Show findings and usage
        if: always()
        run: |
          if test -s "$RUNNER_TEMP/devdone-result.txt"; then
            sed 's/^/    /' "$RUNNER_TEMP/devdone-result.txt" >> "$GITHUB_STEP_SUMMARY"
          fi

      - name: Save available evidence
        if: always()
        uses: actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9 # v7.0.2
        with:
          name: devdone-evidence
          path: ${{ runner.temp }}/devdone-evidence
          retention-days: 7
          if-no-files-found: ignore
```

The verification step preserves the CLI exit code. The two `always()` steps collect any available evidence even when verification fails. They don't turn a failed check green.

## 4. Open a PR and inspect the evidence

1. Push the workflow and spec to a branch in your own repository. Open a PR targeting `main` as the repository owner.
2. Open **Checks → Verify app with DevDone**, then the Actions run summary. Look for verdicts, elapsed time, model name, token usage and estimated cost.
3. Under **Artifacts**, [download](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/download-workflow-artifacts) `devdone-evidence`. Extract it and open `run-*/report.json`. A finding's `line` points to the spec. An evidence ID of `4` points to observation 4 and `4.jpg`. Read the action history to check the route the agent actually took.

| Check outcome | Meaning | What to inspect |
| --- | --- | --- |
| Passed (exit 0) | All reported findings passed | Did the model cover the required behaviors and intermediate states? |
| Failed (exit 2) | A finding failed or remained unclear | Compare the cited spec line, observation and screenshot. |
| Failed (exit 1) | The run could not finish | Read the verification log. A partial report may exist. |
| Skipped | The event didn't satisfy the owner and branch checks | No model verification took place. |

**A real example.** The [FX run](https://github.com/bgorkem/devdone-speckit-demo/actions/runs/52158333084) reported 22 passing findings in 41 seconds at an estimated $0.059. The [filter requirement](https://github.com/bgorkem/devdone-speckit-demo/blob/b29a4b4c3979ad544488aa490967ce68b828b0b5/specs/001-fx-watchlist/spec.md#L41) specified G10 → All. The recorded actions went through Cross in between. The final count was right, but the direct transition still needed checking. The numbers describe one run. The downloadable artifact expires after seven days.

## 5. Decide whether to require the check

Start by reviewing a few PRs, including a deliberately broken build. Once you understand the failure modes, you can add **Verify app with DevDone** to the [required status checks for your protected branch](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches). A skipped job can satisfy a required check. The owner-only example cannot enforce verification for every contributor.

## Troubleshooting

- **Missing key or HTTP 401** — Check the secret name, key validity and provider account. After replacing the secret, rerun the failed job. Never print the key.
- **Budget exhausted** — Inspect the tokens already charged and next request reservation. Narrow the spec or review both limits before increasing them.
- **Build rejected** — Check the output directory, supported file types and presence of `index.html`. Point DevDone at the built public assets rather than the repository root.
- **Unsafe output directory** — Use a real directory with no symlinks in its path. For example, when testing locally on macOS, resolve a temporary directory with `realpath` before passing it to `--out`.
- **No artifact** — Setup may have failed before the report directory was created, or retention may have expired. Check the first failed step.

[CLI configuration](../README.md#run-a-live-verification) · [How the agent works](DESIGN.md) · [CLI implementation](../src/cli.ts)
