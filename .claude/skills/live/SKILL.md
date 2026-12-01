---

name: live
description: Drive the real Bambu Studio on this Mac with the built CLI, safely - reading status, camera, the send dialog. Use when testing against the real app, or when the person asks to print.
---

# Drive the real Bambu Studio

Build first (`make build`). Then, in order of risk:

1. **Read-only, any time:** `node dist/bin.js doctor`, then `instances`, then `status --pid N`.
   - Reading status clicks the Device tab's label if that tab isn't showing.
   - `snapshot` may click the camera's play button.
2. **Opens and slices, harmless:** `open <file.3mf>` and `slice`.
3. **Preview and cancel, harmless:** `preview` opens the Send print job dialog and reads it; `cancel`
   closes it. Look at the screenshot, and check the printer, plate and AMS slot.
4. **Send: only on the person's go for this print, and their word that the bed is clear.**
   - Run `send --token <t>` with `--slot`, `--material` and `--plate` as expected.
   - The person clicks Send in the native dialog.
   - Never `--yes`: the guard hook refuses it.

Watch a print with `status` and `snapshot`, for the first layers especially. A print isn't stopped from
here: that is the person's call, on the printer or in Bambu Studio.

Traps:

- Several instances run at once, one per project: pass `--pid`.
- A project sliced by the command-line slicer loses its custom settings in the app unless the file lists
  them as changes from a stock preset.
