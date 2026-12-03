# Contributing to bambu-studio-mcp

Thanks for helping. This tool drives a real machine, so the bar is high and the rules are few. This guide covers what to expect, how to set up, the checks and what each proves, the rules, and how a change lands and is released.

How the tool works inside is in [docs/how-it-works.md](docs/how-it-works.md). Coding agents read [AGENTS.md](AGENTS.md), which holds the same rules in short.

## What to expect

- **One maintainer.** bambu-studio-mcp is a personal project, kept for one printer that runs every day. Issues and pull requests are welcome, and are read when there is time.
- **Open an issue first** for a new tool, a change in behaviour, or support for another printer, Bambu Studio version or language. Small fixes and docs can go straight to a pull request.
- **Most of it is tested without a Mac.** Everything that touches macOS goes through one interface that the tests replace, so `make check` runs anywhere. What only a Mac can prove (the JXA scripts, the real window) is checked on a Mac.
- **Nobody sends a print to test anything.** Not you, not the maintainer, not an agent.

## Set up

You need a Mac to run the tool, and any machine with Bun and Node.js to work on most of it.

1. Install [proto](https://moonrepo.dev/proto), then run `proto use` in the repository. It installs the Bun that `.prototools` pins.
2. Install [prek](https://github.com/j178/prek), which runs the git hooks.
3. Have Node.js. The smoke test and the pack check run with it, and CI uses Node 22.
4. Run `make install`. It installs the dependencies from `bun.lock`, and the git hooks through prek. If it can't run prek, it says so: then run `prek install --install-hooks` yourself.

```sh
git clone https://github.com/alexnodeland/bambu-studio-mcp.git
cd bambu-studio-mcp
proto use
make install
make check
```

The hooks run Biome, the type check, gitleaks and a few file checks on each commit, check each commit message, and run `make check` before each push.

## Check your work

`make check` is everything CI runs on Linux but the pack check. A green `make check` on your machine is a green Check job, less `make pack`.

| Target           | What it proves                                                                                                    | In CI            |
| ---------------- | ----------------------------------------------------------------------------------------------------------------- | ---------------- |
| `make fmt`       | Nothing: Biome formats and fixes what it can. Run it first                                                        |                  |
| `make lint`      | Biome finds no lint or formatting problem                                                                         | CI › Check       |
| `make typecheck` | TypeScript, strict, accepts `src/` and `test/`                                                                    | CI › Check       |
| `make test`      | The unit tests pass                                                                                               |                  |
| `make cov`       | They pass with 100 % coverage of `src/` (less `src/bin.ts`): lines, branches, functions and statements            | CI › Check       |
| `make knip`      | No unused file, export or dependency                                                                              | CI › Check       |
| `make build`     | `dist/` compiles                                                                                                  | CI › Check       |
| `make smoke`     | The built binary answers `--version` and `help`, and starts as an MCP server over stdio that lists its nine tools | CI › Check       |
| `make check`     | `lint`, `typecheck`, `cov`, `knip` and `smoke`, in that order                                                     | CI › Check       |
| `make pack`      | publint passes, and the package npm would get includes the JXA scripts                                            | CI › Check       |
| `make jxa`       | Every JXA script compiles with `osacompile`, after the shared prelude. macOS only                                 | CI › JXA (macOS) |
| `make live`      | `doctor` and `instances` work against the real Bambu Studio on this Mac. Read-only                                | Not in CI        |
| `make inspect`   | Nothing: opens the server in the MCP Inspector, to try it by hand                                                 |                  |

`make help` lists them. Beside CI, each pull request runs CodeQL, and the Title workflow, which checks its title.

### On a Mac

Two checks need macOS and are yours to run when a change reaches them:

- **`make jxa`** when you change anything in `jxa/`. CI runs it too, on macOS.
- **`make live`** when you change how the tool finds or reads Bambu Studio. It runs `doctor` and `instances` against the Bambu Studio on your Mac, and changes nothing.

Beyond those, with Bambu Studio open and nothing printing that you could disturb, you can go further by hand with the built CLI (`make build`, then `node dist/bin.js`):

- `status` and `snapshot` read the Device tab. They may click its label, and the camera's play button.
- `preview` then `cancel` opens the Send print job dialog, reads it, and closes it. Nothing is sent.

Never `send`. To see what a send does, read `test/studio.test.ts`.

## The rules

1. **Conventional Commits.** Commit messages and pull request titles are [Conventional Commits](https://www.conventionalcommits.org): `feat`, `fix`, `docs`, `refactor`, `perf`, `test`, `build`, `ci`, `chore`, `style` or `revert`, with an optional scope (`fix(preview): ...`). The commit-msg hook checks commits, the Title workflow checks pull request titles, and release-please writes the changelog from them. Mark a breaking change with `!` and a `BREAKING CHANGE:` footer.
2. **Coverage stays at 100 %.** New code reaches the machine only through the `Runner` ([`src/runner.ts`](src/runner.ts)), and is tested through the fakes in [`test/helpers.ts`](test/helpers.ts): `FakeRunner`, `FakeOsa` and `FakeScreen`, with `FakeStudio` in [`test/fake-studio.ts`](test/fake-studio.ts) for the CLI and the MCP server. Don't exclude code from coverage.
3. **No screenshots in the repository.** Captures of a real machine show printer names, project names and camera frames. Keep them in `local/`, which git ignores. Fixtures are the recognized text of a capture (`test/fixtures/*.ocr.json`) or what `jxa/ax-text.js` read of a window (`*.ax.json`), and the hooks refuse an image there.
4. **No personal details** in fixtures, tests, docs or issues: no personal names, printer names, home paths or addresses. Replace them with invented ones, such as "Workshop X2D" and `~/prints/plate.3mf`.
5. **Never test by sending a print.** If you need the send dialog, `preview` then `cancel`.
6. **Address Bambu Studio by pid, and click only what was just read.** Bambu Studio runs one process per project, all with the same name. Points to click come from recognized text inside a window just checked, never from constants. Arguments go to a JXA script's `run(argv)`, never into its source. [AGENTS.md](AGENTS.md) has the details.
7. **A new Bambu Studio or macOS version** you tested goes into `TESTED` in [`src/studio.ts`](src/studio.ts), the README and [docs/getting-started.md](docs/getting-started.md#requirements).
8. **The docs say what the code does,** in the same pull request: the README, `docs/`, and AGENTS.md.

## How a change lands

1. Branch from the latest `main`, with a short name (`fix/preview-dialog-moved`).
2. Make the change, with its tests and docs, and run `make check`.
3. Open a pull request. Its template asks why, what, and how it was checked. CI, CodeQL and Title run on it.
4. The maintainer reviews it, runs the Mac-only checks when the change needs them, and squash-merges it. Its title becomes the commit on `main`.

## How releases work

Nothing is published by hand. release-please keeps a release pull request open from the `feat` and `fix` commits on `main`, with the new version and changelog. The maintainer merges it when it's ready, which tags the release (`bambu-studio-mcp-vX.Y.Z`) and makes a GitHub release. The Release workflow then publishes it to npm with provenance, through npm's trusted publishing, with no token. [docs/releasing.md](docs/releasing.md) has the details and the checks before a release.

## Reporting bugs and proposing features

Use the [issue forms](https://github.com/alexnodeland/bambu-studio-mcp/issues/new/choose). A bug report asks for `doctor`'s output, your versions and what the tool returned. For a security issue, follow [SECURITY.md](SECURITY.md) instead of opening a public issue.

## Code of conduct

This project follows the [code of conduct](CODE_OF_CONDUCT.md). By taking part, you agree to uphold it.

## License

By contributing, you agree that your contributions are licensed under the [MIT License](LICENSE).
