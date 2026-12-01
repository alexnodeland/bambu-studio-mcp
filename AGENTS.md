# bambu-studio-mcp: context for coding agents

A CLI and MCP server that drives Bambu Studio on macOS through its own window: keyboard shortcuts,
screenshots read by macOS's Vision text recognition, and clicks at points it has just read. It runs
`osascript` (JavaScript for Automation), `screencapture`, `sips` and `open`, and nothing else.

## Map

| Path                                     | What it is                                                                                                                                   |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/runner.ts`                          | The only door to the machine: programs, files, clock. Tests replace it.                                                                      |
| `src/osa.ts`                             | Runs `jxa/<name>.js` after `jxa/prelude.js`, with arguments, and parses its JSON.                                                            |
| `jxa/`                                   | The JXA scripts. They run inside osascript, not Node. One per operation, all read-only except `keystroke`, `click` and `close-window`.       |
| `src/screen.ts`                          | Capture, text recognition, colour, crop.                                                                                                     |
| `src/parse.ts`                           | Reading Bambu Studio from recognized text: the Send dialog, the Device tab. Pure.                                                            |
| `src/studio.ts`                          | The operations and the send contract.                                                                                                        |
| `src/confirm.ts`                         | The native "Send?" dialog.                                                                                                                   |
| `src/mcp.ts`, `src/cli.ts`, `src/bin.ts` | The two front doors and the process entry.                                                                                                   |
| `test/`                                  | Vitest, with fakes for the runner, the scripts and the screen. `test/fixtures/` holds recognized text of real captures, with names replaced. |

## Rules

1. **Coverage is 100 %**: lines, branches, functions and statements of `src/` (less `bin.ts`). `make cov`
   is the gate. Reach the machine only through `Runner`, and test through fakes.
2. **Never send a print to test anything.** The tests never touch the printer. `make live` is read-only.
   A real send needs the person's go for that print, and their word that the bed is clear.
3. **No screenshots in git.** Captures of a real machine show printer names and camera frames. They live
   in `local/`, which is gitignored. Fixtures are recognized text, with personal names replaced.
4. **Address Bambu Studio by pid.** It runs one process per project, all named `BambuStudio`.
   - In JXA, a list of processes or windows (`SE.processes.whose(...)()`, `proc.windows()`) holds
     references by name, which resolve to the first instance.
   - Read collection properties instead (`.unixId()`, `.windows.name()`), and reach elements by index or
     by `whose({ unixId })`.
5. **Click only what was just read.** `click.js` refuses if the window moved. Points come from recognized
   text inside a verified window, never from constants.
6. **Arguments, not interpolation.** Values go to `run(argv)`, never into script source.

## Commands

`make check` (all of CI's Linux gate), `make fmt`, `make cov`, `make jxa` (osacompile every script),
`make live` (read-only against the real app), `make inspect` (MCP Inspector).
