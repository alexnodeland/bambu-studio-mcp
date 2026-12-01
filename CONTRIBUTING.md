# Contributing

Thanks for helping. This drives a real machine, so the bar is high and the rules are few.

## Set up

1. Install [proto](https://moonrepo.dev/proto). Then `proto use` installs the Bun this repo pins
   (`.prototools`).
2. Install [prek](https://github.com/j178/prek), which runs the git hooks.
3. Run `make install`: dependencies and hooks.

## Check

`make check` runs everything CI runs on Linux:

- Biome (lint and format), strict TypeScript, Vitest at **100 % coverage**, knip;
- the build, and a smoke test that starts the server over stdio and lists its tools.

On a Mac:

- `make jxa` compiles every JXA script;
- `make live` runs `doctor` and `instances` against your real Bambu Studio. It is read-only.

## Rules

- **Commits:** Conventional Commits (`feat:`, `fix:`, `docs:` ...). The commit-msg hook checks them,
  and release-please reads them.
- **Coverage stays at 100 %.** New code reaches the machine through `Runner` and is tested through the
  fakes in `test/helpers.ts`.
- **No screenshots in the repo.** Fixtures are recognized text (`test/fixtures/*.ocr.json`) with
  personal names replaced. Captures stay in `local/`, which is gitignored.
- **Never test by sending a print.** If you need to see the send dialog, `preview` then `cancel`.
- **New versions:** add the Bambu Studio and macOS versions you tested to `TESTED` in `src/studio.ts`,
  and to the README.
