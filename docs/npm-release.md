# Releasing DevDone

The [release workflow](../.github/workflows/publish.yml) prepares a package for
review. A maintainer approves each release with 2FA on npm.

## One-time npm setup

1. In the devdone package settings, require two-factor authentication and disallow tokens.
2. Under Trusted Publisher, choose GitHub Actions. Set owner to `bgorkem`,
   repository to `devdone` and workflow filename to `publish.yml`. Leave environment blank.
3. Allow only `npm stage publish`. Remove direct publish and dist-tag permissions
   from any other trusted publishers too.
4. Revoke the former release token under your npm account's Access Tokens.
   Deleting the GitHub secret alone leaves the token valid.

## Each release

1. Merge the reviewed version bump. Run the workflow manually for a build,
   test and packaging check without sending anything to npm.
2. Push a tag matching the package version, such as `v0.3.1` for `0.3.1`.
   The workflow builds and tests, then stages the tarball using GitHub OIDC.
3. On npmjs.com, inspect the staged package, version, provenance and distribution
   tag. Approve with 2FA only if they match the intended release. Reject unexpected
   submissions. The public version stays unchanged until approval.

See npm's [trusted publishing guide](https://docs.npmjs.com/trusted-publishers/).
