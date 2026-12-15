# Troubleshooting

Start with `doctor`: it says what the tool sees. Then find the symptom below. [Errors](errors.md) lists every code.

## Permissions

### `PERMISSION_ACCESSIBILITY` or `PERMISSION_SCREEN`, though I allowed them

macOS gives the permissions to the app that runs the tool, which isn't always the one you think:

- For the CLI, it is your terminal app: Terminal, iTerm, or the terminal in your editor, which is your editor.
- For the MCP server, it is the client that starts it: Claude Desktop, or the terminal app you run Claude Code in.

Allow that app in System Settings > Privacy & Security, under both Accessibility and Screen & System Audio Recording. Quit it and open it again, then run `doctor` from it.

### `doctor` shows no instances, though Bambu Studio is open

It lists instances only once Accessibility is allowed. Its warnings say so.

## The window

### `HIDDEN`

The tool brings Bambu Studio's window forward before each screenshot, but it can't un-minimize it or wake a display. Un-minimize the window, wake the display, and try again.

### Stage Manager, and windows under other apps

These are handled: a window in Stage Manager's side strip, or under another app, is brought forward first ([How it works](how-it-works.md#reveal-before-every-screenshot)). The tool then leaves Bambu Studio in front.

### Don't move the window during an operation

Clicks are checked against where the window was when it was read. A window moved or resized in between makes the click refuse with `MOVED`, and a send dialog moved after `preview` makes `send` refuse with `STALE`. Run the operation again.

### `WINDOWS` from `slice`

`slice` and `close` click only when the project's instance shows its project window alone. Close any dialog it has open: `cancel` closes the Send print job dialog. Then slice again.

## Several projects

Bambu Studio runs one process per open project. With more than one open, the tools refuse with `AMBIGUOUS` until you name one. Run `instances`, then pass its `pid` (`--pid`) or its window title (`--project`) to each command. `open` names the instance it opened in its answer. Close the projects you're done with (`close`): each is a process of its own, and their windows stack at one spot, where another app's window or a focus change can catch a click. `open` uses an instance that already shows the project instead of starting another.

## Language

The tool reads Bambu Studio's English labels: "Print plate", "Device", "Printing Progress", "Send print job" and the rest. In another language, it can't find them, which shows as `NOT_FOUND`, `DIALOG`, `PRINTER_BUSY` (the printer's state can't be read) or fields left `null`. Set Bambu Studio's language to English in its preferences.

## The printer

### `PRINTER_BUSY`, but nothing is printing

`preview` refuses unless it can read the printer as idle, finished, canceled or failed. Its message says which:

- "the printer is printing (…)": the Device tab shows a job in progress. Look at the printer.
- "can't confirm the printer is free: its Device tab shows no state": the tool read no state. Look at the Device tab: the printer may be offline, or the tab may not show its Printing Progress panel. A printer with no job (N/A in the panel) reads as idle when the tab's accessibility tree shows the stop control disabled and every heater's target at 0; a printer heating with no job, or a tree that can't be read (see `doctor`), still reads no state.

There is no switch to skip this: the tool sends nothing to a printer it can't see is free. If you know the printer is free, send the job from Bambu Studio yourself.

### `NOT_READY`: "the Send button is disabled", or a notice

Bambu Studio says the printer can't take this job now, and the notice says why: the printer is busy or offline, a filament doesn't match, and the like. Fix it in Bambu Studio, then `preview` again.

### `send` answered `unconfirmed`

The dialog closed, but the Device tab didn't show the job running, or still showed it downloading 90 seconds after the click. It may still be starting. Run `status`, and look at the printer.

### `send` answered `not-sent`

The dialog was still open 90 seconds after the click. Its `notices` and `image` show what it said. Look at Bambu Studio before trying again.

## The camera

### The picture is old

Bambu Studio stops the live view after a while and shows a still. `snapshot` presses play when Bambu Studio says so and its guard finds the button (`play.why` says why it didn't), and reads again six seconds later, but the stream may not be back yet. `camera.note` says plainly whether the picture is live and, for a still, when it was taken and how long ago. `capturedAt` of `null` doesn't mean live: `camera.live` does. Take another snapshot, or press play in Bambu Studio's Device tab.

### `camera` refuses

- **`CAMERA_NOT_CONFIGURED`:** set `BAMBU_STUDIO_MCP_CAMERA_HOST` where the server runs: in the MCP server's config, not just your shell ([Configuration](configuration.md#the-printers-camera)).
- **`CAMERA_NO_ACCESS_CODE`:** store the code with `security add-generic-password -s bambu-studio-mcp.access-code -a "$USER" -w`. It asks for the code. Piping it in can store an empty item. If you named another service in `BAMBU_STUDIO_MCP_ACCESS_CODE_KEYCHAIN`, use that one. A locked Keychain or a refused prompt reads the same: unlock it, and allow `security` when macOS asks.
- **`CAMERA_AUTH`:** the code is wrong, or the printer changed it. Read it again on the printer's screen and store it with `-U`.
- **`CAMERA_UNREACHABLE`:** check that the printer is on and on this network, that its address is right, and that LAN Only Liveview is on. A P1 or A1 has no stream on port 322.
- **`CAMERA_NO_FFMPEG`:** `brew install ffmpeg`. An MCP client may run the server with a short `PATH`: the tool also looks in Homebrew's and MacPorts' folders.
- **`CAMERA_NO_LIBRESSL`:** the camera's TLS goes through macOS's own `/usr/bin/openssl`, which is LibreSSL. The printer doesn't answer OpenSSL, so Homebrew's `openssl` can't stand in for it ([How it works](how-it-works.md#the-printers-camera)).
- **`CAMERA_UNREACHABLE` with "no TLS answer":** `s_client` couldn't reach the printer, or the printer didn't answer its TLS. The words in brackets are `s_client`'s own.

### `camera` stopped partway

`stopped` says why a later frame failed. The frames before it are there. Another viewer of the stream, or the network, can drop one connection: take the rest again.

## Projects

### `TIMEOUT` from `open`

No window for the project appeared in two minutes. Bambu Studio may be asking something about the file. Answer it, then carry on: `slice` works on the open project.

### `find-project` finds nothing

It looks in Bambu Studio's recent projects (the ones it opened last) and in folders. Its message names every place it looked. Pass the folder that holds your projects (`folders`, or `--folder`), or set `BAMBU_STUDIO_MCP_PROJECT_DIRS` to it ([Configuration](configuration.md#environment-variables)). A job renamed in the Send print job dialog may show in the history under a name no file has: search with the file's name. A MakerWorld print may have no project on the Mac at all: download the model again from MakerWorld.

macOS may ask once whether the app that runs the tool may read Desktop, Documents or Downloads, when a recent project is there. Without that, those folders find nothing.

### A project sliced by the command-line slicer opens on stock settings

Bambu Studio loads a project's own settings only when the file names them as changes from a stock preset, in `different_settings_to_system`. Bambu Studio's command-line slicer leaves that list empty, so the app opens the file on stock settings and quietly drops yours. The workshop plugin's [keep-project-settings](https://github.com/alexnodeland/workshop/tree/main/plugins/workshop/skills/keep-project-settings) skill rewrites the list. Check the Send print job dialog's time and grams against what you expect before sending.

## The server

### A new version doesn't show up

A running MCP server keeps the version it started with. Restart it from your client: in Claude Code, `/mcp`, then the server, then Reconnect. To run a given version, name it in the server's arguments: `bambu-studio-mcp@0.3.0`.

### Something else

Run `doctor`, then [open an issue](https://github.com/alexnodeland/bambu-studio-mcp/issues/new/choose) with its output, your versions and what the tool answered. Replace your printer's name and project names first if you'd rather keep them private.
