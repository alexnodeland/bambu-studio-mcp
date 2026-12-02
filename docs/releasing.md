# Releasing

Nothing is published by hand. A release is a pull request that release-please writes and the maintainer merges.

## From commits to a release

1. **Commits land on `main`** as Conventional Commits. A pull request's title becomes its squash commit, so the Title workflow checks it.
2. **release-please keeps a release pull request open** ([`release.yml`](../.github/workflows/release.yml), on every push to `main`). A `feat` or a `fix` opens or updates it. It bumps the version in `package.json` and `.release-please-manifest.json`, and writes the new section of `CHANGELOG.md` from the commits since the last release. Before 1.0, a `feat` raises the minor version, a `fix` the patch, and a breaking change the minor (`bump-minor-pre-major` in [`release-please-config.json`](../release-please-config.json)).
3. **The maintainer merges it.** release-please then tags the merge commit `bambu-studio-mcp-vX.Y.Z` and makes a GitHub release.
4. **The Publish job puts it on npm.** In the `npm` environment, it checks out the release, installs with the lockfile, runs the tests again (`vitest run`) against exactly what ships, and runs `npm publish --provenance --access public`. `prepack` builds `dist/` first.

Publishing uses npm's [trusted publishing](https://docs.npmjs.com/trusted-publishers): npm trusts this repository's Release workflow through GitHub's OIDC token, so there's no npm token in the repository or its secrets. The package gets a provenance statement, which npm shows on its page, linking it to the workflow run that built it. Trusted publishing needs npm 11.5.1 or later, so the job installs a pinned npm 11.

The Publish job runs only while the repository variable `NPM_PUBLISH` is `true`.

## Before merging a release pull request

- `make check` and `make pack` pass. CI runs both on every push to `main`.
- `make live` passes on a Mac with Bambu Studio open. It is read-only.
- The tested versions are the same in `TESTED` in [`src/studio.ts`](../src/studio.ts), the README and [Getting started](getting-started.md#requirements).
- The docs say what the code now does.

## Publishing a tag again

When a release was tagged but not published (the job failed, or `NPM_PUBLISH` was off), publish it by hand from Actions > Release > Run workflow, with its tag, such as `bambu-studio-mcp-v0.3.0`. The job checks out that tag and publishes it as above.

## Versions

The package is 0.x. Any release may change the tools, their inputs and answers, or the exported API. [CHANGELOG.md](../CHANGELOG.md) says what changed in each.
