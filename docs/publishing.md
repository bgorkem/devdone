# Publish DevDone to npm

[DevDone README](../README.md) · [Publish workflow](../.github/workflows/publish.yml)

Releases use [npm Trusted Publishing](https://docs.npmjs.com/trusted-publishers/) with [staged publishing](https://docs.npmjs.com/staged-publishing/). GitHub Actions authenticates with OpenID Connect (OIDC). There is no long-lived `NPM_TOKEN`. The workflow stages the package; a maintainer then approves it with two-factor authentication (2FA) before the version is public.

Trusted Publishing requires Node.js 22.14.0 or later and npm 11.5.1 or later. `npm stage publish` requires npm 11.15.0 or later. The publish workflow uses Node.js 24, which ships npm 11.x, and fails if the installed Node or npm version is too old. OIDC also needs `id-token: write` and `actions/setup-node@v7` or later so the job does not inject a dummy npm token.

Provenance is generated automatically for a public package published from this public repository through Trusted Publishing.

## One-time Trusted Publisher setup

The `devdone` package must already exist on npm. Configure the publisher on npmjs.com, or with `npm trust` from npm 11.15.0 or later. npm does not validate the configuration when you save it. A new Trusted Publisher expires if the first successful stage or publish does not complete within two days.

1. Enable 2FA on the npm account that will approve releases.
2. Open the [`devdone` package settings](https://www.npmjs.com/package/devdone/access) on npmjs.com and add a Trusted Publisher:
   - Provider: GitHub Actions
   - Organization or user: `bgorkem`
   - Repository: `devdone`
   - Workflow filename: `publish.yml`
   - Allowed actions: leave **npm stage publish** enabled. Leave direct **npm publish** disabled so CI cannot skip the approval step.
3. After the first successful staged release, set **Publishing access** to **Require two-factor authentication and disallow tokens**, then delete any unused automation tokens and the GitHub `NPM_TOKEN` repository secret.

The same GitHub Actions publisher can be created from a logged-in maintainer machine:

```sh
npm trust github devdone --file publish.yml --repo bgorkem/devdone --allow-stage-publish
```

## Release flow

1. Update `package.json` to the version you intend to ship and merge that change to `main`.
2. Push a matching tag, for example `v0.3.0` for version `0.3.0`. The tag must equal `v` plus the `package.json` version.
3. [`.github/workflows/publish.yml`](../.github/workflows/publish.yml) checks out the tag, installs dependencies, typechecks, tests, packs a dry-run tarball, and runs `npm stage publish --access public`.
4. The staged version is not installable yet. Review it on the **Staged Packages** tab on npmjs.com, or with `npm stage list` and `npm stage view <stage-id>`.
5. Approve the staged package with 2FA on npmjs.com, or run `npm stage approve <stage-id>`. Reject it with the same 2FA prompt, or with `npm stage reject <stage-id>`, if the tarball is wrong.

A manual **Publish to npm** run from the Actions tab uses the same workflow. Enable **dry_run** to build, test, and pack without staging. A tag push always stages.

`npm stage list`, `npm stage view`, `npm stage approve`, and `npm stage reject` require a maintainer login. They cannot run with the workflow's OIDC token.
