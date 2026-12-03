# Security policy

## Supported versions

bambu-studio-mcp is pre-release (0.x). Security fixes are made on `main` and released in the next version. Only the latest release receives them.

## Reporting a vulnerability

Please do not open a public issue. Report vulnerabilities privately through GitHub's [private vulnerability reporting](https://github.com/alexnodeland/bambu-studio-mcp/security/advisories/new).

Include what you can of:

- the version or commit, and your macOS and Bambu Studio versions (`doctor` shows them);
- a description of the issue and its impact;
- steps to reproduce, or a proof of concept. Never one that sends a print: stop at the point where a send would go ahead.

Once a fix is available, an advisory will be published crediting you, unless you prefer otherwise.

## What this can do

It controls Bambu Studio on your Mac. It presses Bambu Studio's ⌘R, clicks inside Bambu Studio's windows, closes its Send print job dialog, and takes screenshots of its windows. To do that, the app that runs it needs macOS's Accessibility and Screen Recording permissions.

It runs macOS's own programs (`osascript`, `screencapture`, `sips`, `open`, `sw_vers`, `defaults`, `stat`, `ps`, `find` and, for `camera`, `security` and `/usr/bin/openssl`) and, for `camera` only, ffmpeg, each with arguments and never through a shell. Its only network connections are ffmpeg's to the printer's own camera stream, for `camera`, once a person sets it up; then it reads the printer's access code from the macOS Keychain, and passes it to nothing but ffmpeg (see [docs/safety.md](docs/safety.md#the-printers-camera-on-your-network)). Otherwise it makes no network connections of its own and keeps no credentials. Print jobs leave through Bambu Studio, which you are signed in to.

Screenshots and previews are kept in `$TMPDIR/bambu-studio-mcp`. As an MCP server, it returns the screenshots to your client, and so to its model: they show your printer's name, your projects and your camera's picture.

## Scope notes

Sending a print is the one action that reaches the physical world. [docs/safety.md](docs/safety.md) describes the checks before it, and what they don't cover. These are vulnerabilities:

- any way for a send to go ahead without a person's confirmation, or past one of the checks: a preview that found the printer free, the dialog unchanged since it, what the caller expected, no notice in the dialog, Send enabled;
- any way for an MCP tool call to turn the confirmation off, which only the server's environment or the CLI's `--yes` may do;
- a click outside the Bambu Studio window it was meant for, or after that window moved, which `click.js` checks for;
- a value that reaches an `osascript` script's source, or a program's command line other than as its own argument;
- a screenshot the tool returns that shows another app's ordinary window over Bambu Studio's, which `reveal.js` checks for. Menus, the Dock and the menu bar sit on higher layers, and can appear in one.

The checks hold for what goes through this tool. An agent that can already run any command on your Mac doesn't need it to drive Bambu Studio, so that is not a vulnerability here.

Vulnerabilities in Bambu Studio, Bambu Cloud or the printer's firmware belong with Bambu Lab. Tell us as well when this tool makes one worse.
