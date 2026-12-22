<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/hero-dark.svg">
  <img alt="bambu-studio-mcp: drive Bambu Studio on macOS from a CLI or an MCP client. A terminal, Bambu Studio's window read from screenshots, a person's check, and a printer." src="docs/assets/readme/hero-light.svg" width="100%">
</picture>

<p align="center">
  <a href="https://github.com/alexnodeland/bambu-studio-mcp/actions/workflows/ci.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/alexnodeland/bambu-studio-mcp/ci.yml?branch=main&label=CI&logo=githubactions&logoColor=white"></a>
  <a href="https://github.com/alexnodeland/bambu-studio-mcp/actions/workflows/codeql.yml"><img alt="CodeQL" src="https://img.shields.io/github/actions/workflow/status/alexnodeland/bambu-studio-mcp/codeql.yml?branch=main&label=CodeQL&logo=github&logoColor=white"></a>
  <a href="https://scorecard.dev/viewer/?uri=github.com/alexnodeland/bambu-studio-mcp"><img alt="OpenSSF Scorecard" src="https://api.scorecard.dev/projects/github.com/alexnodeland/bambu-studio-mcp/badge"></a>
  <a href="https://www.npmjs.com/package/bambu-studio-mcp"><img alt="npm" src="https://img.shields.io/npm/v/bambu-studio-mcp?logo=npm&logoColor=white&color=1F6FB2"></a>
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/github/license/alexnodeland/bambu-studio-mcp?color=1F6FB2"></a>
</p>
<p align="center">
  <img alt="Node.js 20 or later" src="https://img.shields.io/node/v/bambu-studio-mcp?logo=nodedotjs&logoColor=white&color=1F6FB2">
  <img alt="Platform: macOS" src="https://img.shields.io/badge/platform-macOS-1F6FB2">
  <img alt="Coverage: 100%" src="https://img.shields.io/badge/coverage-100%25-1F6FB2">
  <img alt="Types: TypeScript strict" src="https://img.shields.io/badge/types-TypeScript%20strict-1F6FB2?logo=typescript&logoColor=white">
  <a href="https://www.conventionalcommits.org"><img alt="Conventional Commits" src="https://img.shields.io/badge/commits-conventional-FE5196?logo=conventionalcommits&logoColor=white"></a>
</p>

<p align="center">
  <b><a href="#-quick-start">Quick start</a></b> ·
  <b><a href="#-the-tools">Tools</a></b> ·
  <b><a href="#-how-it-works">How it works</a></b> ·
  <b><a href="#-safety">Safety</a></b> ·
  <b><a href="docs/README.md">Docs</a></b> ·
  <b><a href="#-how-its-built">How it's built</a></b> ·
  <b><a href="CONTRIBUTING.md">Contributing</a></b>
</p>

---

**bambu-studio-mcp** drives **Bambu Studio on macOS** from a CLI or an MCP client, such as Claude Code or Claude Desktop. It works the way you do, through Bambu Studio's own window.

- 📂 **Opens and slices** a `.3mf`, and waits until the plate can be printed.
- 🧾 **Previews the print job.** It reads Bambu Studio's Send print job dialog back to you: job, time, grams, printer, plate, and which AMS slot feeds each filament.
- 🖨️ **Sends it**, after reading the dialog again and asking a person, then reports from the Device tab whether the job started.
- 📊 **Reads the printer:** its state (a pause too), progress, layer and finish time, its AMS slots with their materials and colours, and 📷 its camera's picture, from Bambu Studio or, once set up, live from the printer's own stream on your network.
- ☁️ **Keeps your printer on Bambu Cloud.** No LAN-only mode, no Developer Mode. Only the optional live camera needs the access code, kept in the Keychain.
- 🛑 **Won't prepare a send while a print runs**, and never sends without a person's yes.
- 🩺 **`doctor` says what it sees:** versions, permissions and open projects.

> [!NOTE]
> **Early.** bambu-studio-mcp is 0.x and a personal project. It runs one printer every day, and anything may change between releases. It was tested on Bambu Studio 02.09.02.62 and macOS 27.2.1, with one Bambu Lab X2D, and reads Bambu Studio in English only.
>
> **Unofficial.** Not made by, affiliated with or endorsed by Bambu Lab. "Bambu Lab" and "Bambu Studio" are their trademarks.

## 🧭 How it works

```mermaid
flowchart LR
    you["you, or an agent"]
    tool["bambu-studio-mcp"]
    app["Bambu Studio's window"]
    printer["your printer"]
    you -->|"CLI or MCP"| tool
    tool -->|"accessibility, and screenshots<br/>read by macOS text recognition"| app
    tool -->|"⌘R, and clicks at<br/>points just read"| app
    app -->|"Bambu Studio's own channel,<br/>through Bambu Cloud"| printer
```

The tool runs on the Mac beside Bambu Studio. It reads Bambu Studio's window through macOS's accessibility interface where that holds the text (the Device tab's progress, AMS slots and temperatures, and the Home tab), and otherwise from screenshots, with macOS's built-in text recognition (Vision). It acts with Bambu Studio's own shortcut, ⌘R to slice, and with clicks at points worked out from what it has just read, in a window it has just checked. Before each screenshot it makes sure the window is shown whole, and brings it to the front if it's hidden, in Stage Manager's side strip or under another app. Jobs leave through Bambu Studio, as when you click Send yourself.

<details>
<summary><b>☁️ Why through the window</b></summary>

<br>

Since Bambu Lab's firmware with [authorization control](https://wiki.bambulab.com/en/software/third-party-integration) ([announced in January 2025](https://blog.bambulab.com/firmware-update-introducing-new-authorization-control-system-2/)), software other than Bambu Studio starts a print through Bambu Connect, Bambu Lab's go-between app, or straight over the network with the printer in Developer Mode, which works only in LAN mode and keeps it off Bambu Cloud. Software makers can also apply to Bambu Lab for its Local Server SDK. This tool takes none of these paths. It drives Bambu Studio, which starts prints itself.

The window is how, for two reasons:

- Bambu Studio has no scripting interface.
- Much of its window is drawn by the app itself, so macOS's accessibility interface can't read it there.

So the tool reads screenshots, and accessibility where it holds the text, and clicks where it has just read. [How it works](docs/how-it-works.md) covers the scripts, the reading and the clicks.

</details>

<details>
<summary><b>🔁 Follow one send through its checks</b></summary>

<br>

```mermaid
sequenceDiagram
    autonumber
    actor P as Person
    participant A as Agent
    participant S as bambu-studio-mcp
    participant B as Bambu Studio
    A->>S: bambu_preview
    S->>B: read the Device tab
    Note over S: printing, preparing, paused or unreadable:<br/>PRINTER_BUSY, and nothing opens
    S->>B: click Print plate, read the Send print job dialog
    S-->>A: a token, and what the dialog says
    A->>P: this job, on this printer: is the bed clear?
    P-->>A: yes
    A->>S: bambu_send(token, expect)
    Note over P,S: Claude Code asks the person,<br/>showing the whole job
    S->>B: read the dialog again
    Note over S: refuse if the token is used or old, the dialog moved or changed,<br/>it differs from expect, it shows a notice, or Send is disabled
    S->>P: the Mac dialog, unless set to rely on the client
    P-->>S: Send
    S->>B: click Send, once
    S->>B: read the Device tab
    S-->>A: started, unconfirmed or not-sent
```

[Safety](docs/safety.md) goes through each check, and where they end.

</details>

## 🧰 The tools

| MCP tool                    | CLI                  | What it does                                                                                                                                                              |
| --------------------------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bambu_doctor`              | `doctor`             | Versions, permissions, open instances and warnings. Read-only                                                                                                             |
| `bambu_instances`           | `instances`          | Running Bambu Studio instances (one per open project) and their windows. Read-only                                                                                        |
| `bambu_open`                | `open <file.3mf>`    | Opens a project and waits for its window, or uses an instance that already shows it                                                                                       |
| `bambu_slice`               | `slice`              | Slices the plate (⌘R) and waits until it can be printed. Returns a screenshot                                                                                             |
| `bambu_status`              | `status`             | The printer's state, job, progress, layer and finish time, the AMS's slots and the temperatures, from the Device tab, and where each field was read                       |
| `bambu_snapshot`            | `snapshot`           | The printer camera's picture. It presses play when Bambu Studio has paused the live view, only on the button it finds by its pixels, clear of the print controls          |
| `bambu_camera`              | `camera`             | Live frames from the printer's own camera stream on your network, with ffmpeg; up to 10, spread over seconds. Clicks nothing                                              |
| `bambu_slot_colour`         | `slot-colour <slot>` | The colour to give a project filament so Bambu Studio maps it to that AMS slot, from the slot's swatch                                                                    |
| `bambu_preview`             | `preview`            | Refuses while a print runs. Otherwise opens and reads the Send print job dialog, and returns a token. With `slots`, refuses unless it maps those AMS slots. Sends nothing |
| `bambu_send`                | `send --token <t>`   | Sends the previewed job, after the checks and a person's yes                                                                                                              |
| `bambu_cancel`              | `cancel`             | Closes the Send print job dialog without sending                                                                                                                          |
| `bambu_close`               | `close`              | Closes a project's window, which ends its Bambu Studio instance. Stops at any question, such as whether to save                                                           |
| `bambu_history`             | `history`            | Every print on the Bambu account, from the Home tab's Print History, read exactly; `query` searches them                                                                  |
| `bambu_find_project`        | `find-project <job>` | A print's project file, to open and print again: from Bambu Studio's recent projects and your folders. Reads files only                                                   |
| `bambu_makerworld`          | `makerworld`         | The MakerWorld model's page open in Bambu Studio: title, designer, licence, print profiles (which is selected), description and first reviews                             |
| `bambu_makerworld_download` | `download`           | Downloads a print profile with Bambu Studio's Download and Open, and opens it, after a person's yes; refuses unless the page shows what was approved                      |

`bambu-studio-mcp serve` runs the MCP server over stdio. Answers are JSON, and screenshots come back as images over MCP, or as PNG paths from the CLI. With more than one project open, name one by `pid` or `project`. [Tools and commands](docs/tools.md) has every input, answer and refusal.

## 🦺 Safety

Sending a job starts a real machine. A send goes ahead only when all of these hold, in this order:

1. **The printer is free.** `preview` reads the Device tab first. While the printer is printing, preparing or paused, or when its state can't be read, it refuses with `PRINTER_BUSY`: it fails closed, opens nothing and returns no token.
2. **A fresh preview.** `send` takes only a token from a preview that found the printer free, at most ten minutes old, and only once.
3. **The same dialog.** `send` reads the dialog again and refuses if anything changed since the preview: job, printer, plate, time, weight, or which AMS slot feeds which filament.
4. **What was expected.** It refuses when the dialog doesn't match `expect`: job, printer, plate, time, grams, slots and materials. The MCP tool requires all of them.
5. **No problem shown.** It refuses when the dialog shows a notice, or Bambu Studio has disabled Send.
6. **A person says yes.**
   - **In Claude Code,** `bambu_send` carries `_meta["anthropic/requiresUserInteraction"]`. Claude Code asks before every call, even in `acceptEdits`, `auto` and `bypassPermissions` modes, with no "don't ask again"; Remote Control shows the full prompt rather than a one-tap approval; and a `claude -p` run with nobody to answer is denied. The prompt shows the whole job.
   - **On the Mac,** by default, the server also asks in a native macOS dialog, with Cancel as the default. With no answer in 120 seconds, it counts as no.
   - **Only a person turns that dialog off:** `BAMBU_STUDIO_MCP_CONFIRM=client` in the server's config, to rely on Claude Code's prompt instead (`BAMBU_STUDIO_MCP_ALLOW_UNCONFIRMED=1` does the same), or the CLI's `--yes`.
7. **One click.** Send is clicked once, never retried. Then the tool reads the Device tab and reports whether the job started.

There are no tools to pause, stop, move, heat or load anything. And nothing here can see whether the bed is clear: that is the person's word. [Safety](docs/safety.md) covers what an agent can and can't do, and where the checks end.

## 🚀 Quick start

You need macOS, with Bambu Studio in `/Applications`, signed in, showing your printer, and set to English, and Node.js 20 or later. In System Settings > Privacy & Security, allow the app that runs the tool (your terminal, or your MCP client) under **Accessibility** and **Screen & System Audio Recording**. Then check:

```sh
npx -y bambu-studio-mcp doctor
```

**In Claude Code, the easy way:** the [workshop](https://github.com/alexnodeland/workshop) plugin marketplace bundles this server with skills for designing, slicing and printing parts, and a hook that keeps every print a person's call.

```sh
claude plugin marketplace add alexnodeland/workshop
claude plugin install workshop@workshop
```

**In Claude Code, on its own:**

```sh
claude mcp add bambu-studio -- npx -y bambu-studio-mcp serve
```

**In any MCP client,** such as Claude Desktop (`~/Library/Application Support/Claude/claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "bambu-studio": { "command": "npx", "args": ["-y", "bambu-studio-mcp", "serve"] }
  }
}
```

**From the shell:**

```sh
npx bambu-studio-mcp open ~/prints/plate.3mf
npx bambu-studio-mcp slice
npx bambu-studio-mcp preview      # prints a token and the dialog's fields
npx bambu-studio-mcp send --token <t> --printer "Workshop X2D" --plate "Textured PEI" --slot A2 --material PLA
npx bambu-studio-mcp status
```

> [!TIP]
> [Getting started](docs/getting-started.md) walks through the permissions, each client and a first print. [Troubleshooting](docs/troubleshooting.md) helps when something doesn't work.

## 🧪 How it's built

|     | What holds every change                                                                                                                                                                                               |
| :-: | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 💯  | **100% coverage** of `src/`: every line, branch, function and statement, with Vitest. Everything that touches the Mac goes through one `Runner`, which the tests replace with fakes, so the whole suite runs on Linux |
| 🔒  | **TypeScript strict**, with `noUncheckedIndexedAccess` and `exactOptionalPropertyTypes`; **Biome** for lint and formatting; **knip** for unused files, exports and dependencies                                       |
| 💨  | **A smoke test** starts the built server over stdio, as a client would, and lists its sixteen tools; **publint** and a dry-run pack check what npm would get                                                          |
| 🍎  | **The JXA scripts are compiled on macOS** in CI, the only place `osacompile` exists, and `make live` runs the read-only ones against a real Bambu Studio                                                              |
| 🧾  | **Fixtures are recognized text**, never screenshots, with names replaced. The git hooks refuse images in `test/fixtures/` and run gitleaks                                                                            |
| 🛡️  | **CodeQL** on every pull request, every push to `main` and every week; **OpenSSF Scorecard** every week; workflows with no default permissions, and actions pinned to commit digests                                  |
| 📦  | **release-please** writes the changelog from Conventional Commits, and npm's **trusted publishing** releases to npm with provenance, with no token                                                                    |

## 💻 Development

You need [proto](https://moonrepo.dev/proto), which installs the Bun this repository pins (`proto use`), [prek](https://github.com/j178/prek) for the git hooks, and Node.js, which the smoke test and the pack check run (CI uses Node 22).

```sh
make install   # dependencies, and the git hooks
make check     # lint, strict types, tests at 100 % coverage, knip, build and the MCP smoke test
make pack      # publint, and what npm would get: with make check, CI's Linux gate
make jxa       # on a Mac: compile every JXA script
make live      # on a Mac: doctor and instances against your real Bambu Studio, read-only
```

`make help` lists every target. Never test by sending a print. [CONTRIBUTING.md](CONTRIBUTING.md) has the rest.

## 📚 Documentation

The documentation is in [`docs/`](docs/README.md):

- 🚀 [Getting started](docs/getting-started.md): requirements, permissions, each client, and a first print.
- 🧰 [Tools and commands](docs/tools.md): every tool, what it reads and clicks, and when it refuses.
- 🦺 [Safety](docs/safety.md): what an agent can and can't do.
- ⚙️ [Configuration](docs/configuration.md), [Errors](docs/errors.md) and [Troubleshooting](docs/troubleshooting.md).
- 🔍 [How it works](docs/how-it-works.md): the scripts, the reading and the clicks.
- 📦 [Releasing](docs/releasing.md): from commits to npm.

## 🤝 Contributing

[CONTRIBUTING.md](CONTRIBUTING.md) covers setup, the checks and what each proves, the rules, and how a change lands and is released. Everyone taking part follows the [code of conduct](CODE_OF_CONDUCT.md).

## 🔒 Security

Report a vulnerability privately, as [SECURITY.md](SECURITY.md) describes, never in a public issue. A way to send a print without a person's yes, or past one of the checks, is one.

## 📄 License

[MIT](LICENSE).

Bambu Lab and Bambu Studio are trademarks of Bambu Lab. This project is not affiliated with or endorsed by Bambu Lab.

<p align="center"><sub>© 2026 Alex Nodeland. Made for one printer, run every day.</sub></p>
