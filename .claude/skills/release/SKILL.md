---

name: release
description: How a bambu-studio-mcp release happens - Conventional Commits, release-please, npm trusted publishing. Use when asked to release or to prepare one.
---

# Release

Nothing is published by hand.

1. Merge to `main` with Conventional Commit titles (`feat:`, `fix:` ...). The Title workflow checks the
   PR's title.
2. release-please keeps a release PR open, bumping `package.json`, `.release-please-manifest.json` and
   `CHANGELOG.md`.
3. Merging that PR tags the release (`bambu-studio-mcp-vX.Y.Z`). The Release workflow then runs the tests
   again (`vitest run`) and publishes to npm with provenance, through npm trusted publishing: no token in
   the repo. It publishes only while the repository variable `NPM_PUBLISH` is `true`.

Before a release:

- `make check` and `make pack` pass;
- `make live` passes on a Mac;
- the tested versions in the README and `docs/getting-started.md` match `TESTED` in `src/studio.ts`.

`docs/releasing.md` has the whole process.
