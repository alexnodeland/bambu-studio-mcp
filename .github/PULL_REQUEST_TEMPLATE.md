## Why

<!-- What this changes and why, in a sentence or two. Link the issue. -->

## What

<!-- The change, briefly: the files or behaviour that moved. -->

## How it was checked

<!-- New or changed tests, and what you ran on a Mac. Never a print. -->

- [ ] The title is a [Conventional Commit](https://www.conventionalcommits.org/): it becomes the squash commit, and release-please reads it
- [ ] `make check` passes: lint, strict types, tests at 100 % coverage, knip, build and the smoke test
- [ ] `make jxa` on a Mac, if `jxa/` changed
- [ ] `make live` on a Mac, if how the tool finds or reads Bambu Studio changed
- [ ] No screenshots, personal names, printer names or home paths in fixtures, tests or docs
- [ ] The docs say what the code now does: the README, `docs/` and AGENTS.md
