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
3. Merging that PR tags the release. The Release workflow then runs `make check` and publishes to npm
   with provenance, through npm trusted publishing: no token in the repo.

Before a release:

- `make check` and `make pack` pass;
- `make live` passes on a Mac;
- the README's tested versions match `TESTED` in `src/studio.ts`.
