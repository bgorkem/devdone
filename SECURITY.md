# DevDone security

## Report a vulnerability privately

Use [GitHub private vulnerability reporting](https://github.com/bgorkem/devdone/security/advisories/new) for suspected credential exposure, browser isolation failures, unsafe requirements handling or release integrity problems. Include the version or commit, platform, expected behaviour and a minimal reproduction with synthetic data. Omit keys, tokens, real customer data and unredacted reports. Revoke any exposed credential at its provider immediately.

Use the latest published version for new deployments. The project is experimental and does not maintain separate patch branches for older releases.

## Running DevDone

- Verify a trusted static build with synthetic data. The [browser isolation code](src/app.ts) is a safeguard, not permission to run hostile builds. Page content can influence model decisions.
- The provider receives the spec, observations, interactions and requested screenshots. Use a dedicated key, restrict spending at the provider and verify the endpoint before running. Keep reports, screenshots and traces private.
- Review each verdict against the evidence. A successful exit can omit a requirement. See [how to read a report](README.md#read-the-result).
- Use [supported PR references](docs/github-actions.md). Treat issue bodies and linked files as untrusted text. Do not execute them or send credentials to URLs supplied in a PR.

## Maintaining this repository

| Control | How to verify |
| --- | --- |
| Main branch | [Rulesets](https://github.com/bgorkem/devdone/settings/rules) require an up-to-date PR and the GitHub Actions **Build and Test** check. No second maintainer is required. Force pushes and deletion are blocked. |
| Release tags | Existing `v*` tags cannot be updated or deleted under the active rules. Creation is allowed. Tag only the reviewed merge on main. |
| Dependencies | [Dependabot](.github/dependabot.yml) checks both npm lockfiles and Actions weekly. Review upstream changes, lockfile diffs and full action SHAs before merging. Security updates are enabled separately on GitHub. |
| Scanning | GitHub manages CodeQL for JavaScript, TypeScript and Actions. Review [security alerts](https://github.com/bgorkem/devdone/security) after each change. Keep secret scanning and push protection enabled. |
| Publishing | Only the staging job in [publish.yml](.github/workflows/publish.yml) requests OIDC. Check [npm stage-only permissions and approval](docs/npm-release.md) before releasing. Never store an npm publishing token or OTP in Actions. |

The [PR workflow](.github/workflows/devdone.yml) skips fork jobs. GitHub can count a skipped job as successful. For external contributions, review the code and workflow changes, then test on a trusted internal branch before merging. The paid demo requires the repository owner as PR author, actor and rerun initiator. It is separate from the required build.

A workflow condition cannot protect a repository secret from someone who can change the workflow. Restrict write access. Before adding maintainers, consider moving the model key into a protected environment with independent approval. Review dependencies and earlier steps in the job, since they can influence a later step that receives a secret.

See GitHub's [secure use guidance](https://docs.github.com/en/actions/reference/security/secure-use) and [ruleset reference](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets).
