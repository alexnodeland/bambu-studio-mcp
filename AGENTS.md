# bambu-studio-mcp: context for coding agents

A CLI and MCP server that drives Bambu Studio on macOS through its own window: keyboard shortcuts,
screenshots read by macOS's Vision text recognition (and its accessibility tree where that holds the text), and clicks at points it has just read. It runs
`osascript` (JavaScript for Automation, and AppleScript for the confirmation dialog), `screencapture`,
`sips` and `open`; for `doctor`, `sw_vers` and `defaults`; for `open`, `stat` and `ps`; for `find-project`, which
reads files only, and for `download`'s folder, `find` and `stat`; and for `camera`, `security` (the access code, from the Keychain), `/usr/bin/openssl s_client` (macOS's LibreSSL,
the TLS to the printer, through a loopback relay in-process) and ffmpeg (the stream). Nothing else.

## Map

| Path                                     | What it is                                                                                                                                                                                                |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/runner.ts`                          | The only door to the machine: programs, files, clock. Tests replace it.                                                                                                                                   |
| `src/osa.ts`                             | Runs `jxa/<name>.js` after `jxa/prelude.js`, with arguments, and parses its JSON.                                                                                                                         |
| `jxa/`                                   | The JXA scripts. They run inside osascript, not Node. One per operation. `keystroke`, `click` and `close-window` act on Bambu Studio, and `reveal` may bring its window to the front; the rest only read. |
| `src/screen.ts`                          | Capture, text recognition, colour, crop.                                                                                                                                                                  |
| `src/parse.ts`                           | Reading Bambu Studio from recognized text and sampled colours: the Send dialog, the Device tab and its AMS. Pure.                                                                                         |
| `src/ax.ts`                              | The Device tab from its accessibility tree (`jxa/ax-text.js`), merged field by field with the recognized text, which reads what the tree lacks. Pure.                                                     |
| `src/camera.ts`                          | The printer's own camera stream: config from the environment, the access code from the Keychain, ffmpeg, redaction. The code goes nowhere but ffmpeg's input URL.                                         |
| `src/relay.ts`                           | The loopback relay for `camera`: one `/usr/bin/openssl s_client` per connection (the printer's TLS answers only macOS's LibreSSL), rewriting only RTSP request lines (LIVE555 redirects `rtsp://`).       |
| `src/studio.ts`                          | The operations and the send contract. `TESTED` holds the versions it was tested on.                                                                                                                       |
| `src/projects.ts`                        | `find-project`: a print's project file from Bambu Studio's recent projects (`BambuStudio.conf`, read only) and a search of folders. Files only, never the window.                                         |
| `src/makerworld.ts`                      | MakerWorld's model page in the Home tab, from its accessibility tree: title, designer, licence, profiles, description, reviews (other people's words: data). Pure.                                        |
| `src/confirm.ts`                         | The native "Send?" and "Download?" dialogs.                                                                                                                                                               |
| `src/mcp.ts`, `src/cli.ts`, `src/bin.ts` | The two front doors and the process entry.                                                                                                                                                                |
| `test/`                                  | Vitest, with fakes for the runner, the scripts and the screen. `test/fixtures/` holds recognized text and accessibility readings of real captures, with names replaced.                                   |
| `docs/`                                  | The user and contributor docs, linked from the README. `docs/README.md` is the index.                                                                                                                     |
| `docs/assets/readme/`                    | The README's hero, light and dark.                                                                                                                                                                        |

## Docs

| Page                      | Covers                                                                                 |
| ------------------------- | -------------------------------------------------------------------------------------- |
| `README.md`               | The front door: what it does, how it works, the tools, safety in short, a quick start. |
| `docs/getting-started.md` | Requirements, permissions, `doctor`, each client, a first print.                       |
| `docs/tools.md`           | Every tool and CLI command: inputs, answers, what it reads and clicks, refusals.       |
| `docs/safety.md`          | What an agent can and can't do, the checks before a send, where they end.              |
| `docs/configuration.md`   | The environment variables, choosing an instance, the state folder, fixed timeouts.     |
| `docs/errors.md`          | Every `ErrorCode` in `src/errors.ts`.                                                  |
| `docs/how-it-works.md`    | The JXA scripts, reveal, reading, colour, clicks, testing without a Mac.               |
| `docs/troubleshooting.md` | Symptoms and what to do.                                                               |
| `docs/releasing.md`       | release-please, the tag, npm trusted publishing.                                       |
| `CONTRIBUTING.md`         | Setup, each `make` target and what it proves, the rules, how a change lands.           |

## Rules

1. **Coverage is 100 %**: lines, branches, functions and statements of `src/` (less `bin.ts`). `make cov`
   is the gate. Reach the machine only through `Runner`, and test through fakes.
2. **Never send a print to test anything.** The tests never touch the printer. `make live` is read-only.
   A real send needs the person's go for that print, and their word that the bed is clear.
3. **No screenshots in git.** Captures of a real machine show printer names and camera frames. They live
   in `local/`, which is gitignored. Fixtures are recognized text (`*.ocr.json`) or accessibility readings
   (`*.ax.json`), with personal names replaced.
4. **Address Bambu Studio by pid.** It runs one process per project, all named `BambuStudio`.
   - In JXA, a list of processes or windows (`SE.processes.whose(...)()`, `proc.windows()`) holds
     references by name, which resolve to the first instance.
   - Read collection properties instead (`.unixId()`, `.windows.name()`), and reach elements by index or
     by `whose({ unixId })`.
5. **Click only what was just read.** `click.js` refuses if the window moved. Points come from recognized
   text inside a verified window, never from constants.
6. **Arguments, not interpolation.** Values go to `run(argv)`, never into script source.
7. **Docs move with the code.** A change to a tool, an input, an answer, an error code, a check or a
   timeout updates its page in `docs/` (and the README where it says so) in the same change. A newly
   tested version goes into `TESTED`, the README and `docs/getting-started.md`.
8. **The access code stays secret.** It comes from the Keychain only, goes only into ffmpeg's `-i` URL, and is redacted from everything ffmpeg says. Tests assert it appears nowhere else. Examples use `192.168.1.x` or `192.0.2.x`.
9. **No personal details in docs or fixtures**: no personal names, printer names, home paths or
   addresses. Use invented ones ("Workshop X2D", `~/prints/plate.3mf`).

## Commands

`make check` (CI's Linux gate, less `make pack`), `make fmt`, `make cov`, `make pack` (publint and what npm would
get), `make jxa` (osacompile every script), `make live` (read-only against the real app), `make inspect`
(MCP Inspector).
