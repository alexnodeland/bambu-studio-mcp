# Tools and commands

bambu-studio-mcp has two front doors over one set of operations: sixteen MCP tools, served by `bambu-studio-mcp serve`, and the same operations as CLI commands. This page covers each one: what it takes, what it returns, what it reads and clicks in Bambu Studio, and when it refuses.

| MCP tool                                 | CLI command                                                       | Changes anything?                                                         |
| ---------------------------------------- | ----------------------------------------------------------------- | ------------------------------------------------------------------------- |
| [`bambu_doctor`](#doctor)                | `doctor`                                                          | No                                                                        |
| [`bambu_instances`](#instances)          | `instances`                                                       | No                                                                        |
| [`bambu_open`](#open)                    | `open <file.3mf>`                                                 | Opens a project in Bambu Studio                                           |
| [`bambu_slice`](#slice)                  | `slice`                                                           | Presses ⌘R in Bambu Studio                                                |
| [`bambu_status`](#status)                | `status`                                                          | May click the Device tab's label                                          |
| [`bambu_snapshot`](#snapshot)            | `snapshot`                                                        | May click the camera's play button                                        |
| [`bambu_camera`](#camera)                | `camera`                                                          | No: reads the printer's own camera stream, never Bambu Studio's window    |
| [`bambu_slot_colour`](#slot-colour)      | `slot-colour <slot>`                                              | May click the Device tab's label                                          |
| [`bambu_preview`](#preview)              | `preview`                                                         | Switches tabs and opens the Send print job dialog                         |
| [`bambu_send`](#send)                    | `send --token <t>`                                                | **Starts a print**                                                        |
| [`bambu_cancel`](#cancel)                | `cancel`                                                          | Closes the Send print job dialog                                          |
| [`bambu_close`](#close)                  | `close`                                                           | Closes a project's window, ending its instance                            |
| [`bambu_history`](#history)              | `history`                                                         | Clicks the Home tab and its Print History                                 |
| [`bambu_find_project`](#find-project)    | `find-project <job>`                                              | No: reads files only, never Bambu Studio's window                         |
| [`bambu_makerworld`](#makerworld)        | `makerworld`                                                      | Clicks the Home tab, and its Online Models when no MakerWorld page shows  |
| [`bambu_makerworld_download`](#download) | `download --title <t> --designer <d> --profile <p> --licence <l>` | **Downloads a MakerWorld model** and opens it; may click a profile's name |

Every tool that reads Bambu Studio takes a screenshot of its window first. If the window isn't shown whole (in Stage Manager's side strip, behind another app, or hidden), the tool brings it to the front before the screenshot. [How it works](how-it-works.md#reveal-before-every-screenshot) explains how.

## Answers and errors

**MCP.** Each tool answers with its result as JSON text. A tool whose result has an `image` also sends that PNG as an image block, so the client can show it to the model. A failure is an error result whose text is `{ "code", "message", "hint" }` ([Errors](errors.md)).

**CLI.** Each command prints its result as JSON on stdout. Screenshots are PNG paths in it, under `$TMPDIR/bambu-studio-mcp/`. A failure prints `{ "code", "message", "hint" }` on stderr and exits 1, or 2 for a usage error.

```text
bambu-studio-mcp <command> [options]

  serve                     Run as an MCP server over stdio.
  doctor                    Versions, permissions, instances and warnings.
  instances                 Running Bambu Studio instances and their windows.
  open <file.3mf>           Open a project and wait for its window.
  slice                     Slice the plate (⌘R) and wait until it can be printed.
  status                    The printer's state from the Device tab.
  snapshot                  The printer camera's picture from the Device tab.
  camera [--frames <n>] [--seconds <s>]
                            Live frames from the printer's own camera stream on the LAN (ffmpeg),
                            spread over the seconds. Needs BAMBU_STUDIO_MCP_CAMERA_HOST, and the
                            access code in the Keychain (docs/configuration.md).
  preview [--slot <A3> ...]  Refuse while a print runs; else open the Send print job dialog,
                            read it, and print a token. With --slot (one per filament, in the
                            dialog's order), refuse and close it unless it maps those slots.
  slot-colour <slot>        The colour (and material) that makes Bambu Studio map a project
                            filament to this AMS slot, from the Device tab's swatch.
  send --token <t>          Send the previewed job, after asking in a native dialog.
  cancel                    Close the Send print job dialog without sending.
  close                     Close a project's window, which ends its Bambu Studio instance.
  history [--query <words>] [--limit <n>]
                            Bambu Studio's Print History, from its Home tab: every print, searchable.
  find-project <job> [--plate <plate>] [--folder <dir> ...]
                            A print's project file, by its job name, from Bambu Studio's recent
                            projects and the folders. Reads files only; open the one you choose.
  help, version

  --pid <n> | --project <title>   which instance, when more than one is open.
```

## Choosing an instance

Bambu Studio runs one process per open project. `slice`, `status`, `snapshot`, `slot-colour`, `preview`, `cancel`, `close` and `history` act on one of them:

- with one instance running, that one;
- otherwise the one you name, by `pid` (`--pid`) or by its project window's exact title (`--project`), both as `instances` lists them.

With none running they refuse with `NO_INSTANCE`, and with several and no choice, with `AMBIGUOUS`. `send` needs no choice: its token names the instance. `find-project` needs no instance at all: it reads files only.

## doctor

What this Mac has, and what it lacks. Read-only.

- **Takes:** nothing.
- **Reads:** the macOS version (`sw_vers`), Bambu Studio's version from `/Applications/BambuStudio.app` (`defaults read` on its `Info.plist`), whether the app that runs this tool has Accessibility and Screen Recording, and the running instances (only with Accessibility allowed).
- **Returns:**

  ```json
  {
    "macos": "27.2.1",
    "studio": { "installed": true, "version": "02.09.02.62" },
    "permissions": { "accessibility": true, "screenRecording": true },
    "instances": [{ "pid": 48213, "windows": ["plate"] }],
    "tested": {
      "studio": ["02.09.02.62"],
      "macos": ["27.2.1"],
      "printers": ["Bambu Lab X2D"]
    },
    "warnings": []
  }
  ```

- **Warns** when Bambu Studio isn't installed there, when its version or macOS's isn't one this was tested on, when a permission is missing, and when several instances are open.

`doctor` doesn't check Bambu Studio's language. It reads labels in English, so set Bambu Studio to English.

## instances

Every running Bambu Studio process and its windows. Read-only.

- **Takes:** nothing.
- **Returns:** each instance's `pid`, whether it is `frontmost`, and its `windows`, each with its `name` (the title) and its place on screen (`x`, `y`, `w`, `h`, in points). The MCP tool wraps the list as `{ "instances": [...] }`; the CLI prints the list.

## open

Open a project and wait for its window.

- **Takes:** the path of a `.3mf`. Give the MCP tool's `file` as an absolute path: the server's working directory isn't yours.
- **Does:** first looks for an instance that already shows a window titled with the file's name, less `.3mf`. If that instance started after the file last changed (its age from `ps`, the file's time from `stat`), it is used again and nothing opens. If it is older than the file, it shows an earlier version, so it is closed first, as `close` does. Otherwise, and after that close, `open -a /Applications/BambuStudio.app <file>`, then it waits up to two minutes for the window.
- **Returns:** the instance's `pid`, that `window`, and `reused`: `true` when an open instance was used again.
- **Refuses:** `NOT_FOUND` when the file doesn't exist; `TIMEOUT` when no such window appeared, often because Bambu Studio is asking something about the file; any of `close`'s refusals when an older instance of the project couldn't be closed.

A window is matched by its title, so two files of the same name in different folders count as one project.

## slice

Slice the plate and wait until it can be printed.

- **Takes:** an instance (see [Choosing an instance](#choosing-an-instance)).
- **Does:** reads the strip at the top of the window first. Unless it shows the Slice plate button, as on the Device tab where `status`, `snapshot` and `preview` leave the window, it clicks the Prepare tab's label. Then it brings the instance to the front and presses ⌘R, Bambu Studio's own shortcut. Every two seconds it then reads the strip at the top of the window, and stops when the Print plate button is enabled (its label is there, and the button beside it is green). It gives up after ten minutes.
- **Returns:** `pid`, `window` and `image`, a screenshot of the whole window.
- **Refuses:** `WINDOWS` when the instance shows any window besides its project window, such as an open dialog, before it clicks or presses anything; `FOCUS` when it can't bring the instance to the front; `TIMEOUT` when the plate didn't become printable, which often means slicing failed.

## status

The printer's state, read from Bambu Studio's Device tab.

- **Takes:** an instance.
- **Does:** reads the window. If the Device tab isn't showing, it clicks the tab's label in the tab strip, waits a moment and reads again. Then it reads the window's accessibility tree, read-only, which holds the progress panel's text, the AMS's slots and the temperatures exactly ([How it works](how-it-works.md#text-read-from-accessibility)). Each field comes from there when the tree holds it, and from text recognition of the screenshot when it doesn't, or when the tree can't be read. It reads the AMS panel again on its own (text recognition reads its small labels much better there, and the humidity is only there), and samples colours in the screenshot: each AMS slot's swatch and its path to the nozzle, and the print controls beside the progress bar. Nothing else is clicked, and nothing on the printer changes. The MCP tool isn't marked read-only, since it may click the tab.
- **Returns:** `pid`, `image` (the window), `camera` (see [snapshot](#snapshot)), `ams` (below), `temperatures` (below), `sources` (below) and `status`:

  | Field              | What it is                                                                                                                                                              |
  | ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
  | `printer`          | The printer's name, as the Device tab shows it at its top left                                                                                                          |
  | `state`            | `printing`, `preparing`, `paused`, `finished`, `canceled`, `failed`, `idle` or `unknown`                                                                                |
  | `job`              | The job's name, or `null` with no job                                                                                                                                   |
  | `stage`            | The stage Bambu Studio shows under the percentage, as it says it (for example "Homing toolhead", or "Downloading...(100%)" while the printer fetches a job it was sent) |
  | `percent`          | Progress, 0 to 100; `null` while the printer downloads a job (Bambu Studio shows N/A)                                                                                   |
  | `layer`            | `{ "current", "total" }`                                                                                                                                                |
  | `remaining`        | Time left, as Bambu Studio shows it (for example `1h26min`)                                                                                                             |
  | `finish`           | The estimated finish time, as Bambu Studio shows it: `00:34`, or `00:34 +1` when its green badge says it falls on the next day                                          |
  | `cameraLive`       | `true` when the camera shows its Live mark, `false` when it shows an older still or its view is closed, `null` when it shows neither                                    |
  | `cameraCapturedAt` | When the camera's still was taken (`2026-12-02 17:36:22`, the app's local time), when Bambu Studio shows a still rather than live video                                 |
  | `pauseReason`      | What the Device tab says paused the print, such as "Paused (filament ran out)", when it says; otherwise `null`                                                          |

  Accessibility holds `job`, `stage`, `percent`, `layer`, `remaining`, `finish` (but not its "+1" badge) and `pauseReason`. `printer`, `cameraLive` and `cameraCapturedAt` always come from text recognition: the tree doesn't hold them.

  `state` comes from the stage's words where it has any (finished, paused, canceled, failed, idle, or a preparing step such as downloading, homing, heating or levelling). Without them, a percentage below 100 means `printing`. Without a stage or a percentage it is `idle` when the accessibility tree shows a printer with no job, as after the printer powers on or a job is cleared: the progress panel says N/A for the job and the percentage and shows no stage, no pause or resume control is enabled, the stop control is there and disabled, and every heater's target is 0 (sources: `ax`). Otherwise, or without the Printing Progress panel, it is `unknown`. Any field it can't read is `null`.

  **A pause** is `paused`, from either of two things. Its words: a stage such as "Paused (filament ran out)", "Paused by the user" or "M400 pause", or "Paused", "Pause" or "Filament runout" elsewhere in the progress panel (never in the job's name). Or its control: Bambu Studio draws a green resume triangle where the orange pause bars usually are, right of the progress bar and just left of the red stop square, and gives that button the tooltip "Resume"; while a job shows, either makes the state `paused` even when the words don't say so. **Unproven live:** no paused Device tab has been captured yet. The words come from Bambu Studio's own stage list, and the control from its icons (`print_control_resume`, #00AE42; `print_control_pause`, #FF6F00), tested on the printing capture with a green triangle painted over its pause bars.

  `ams` is `null` when the Device tab shows no AMS panel (its Auto-refill button isn't read). Otherwise:

  | Field      | What it is                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
  | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
  | `slots`    | Each slot read, left to right, then `Ext`: its `slot` (`A1` to `A4`, another unit's letter when the panel shows another, a lone letter such as `A` for a one-slot AMS HT, or `Ext`), its `material` as written on it (`PLA`, `PETG`, `?` when Bambu Studio doesn't know it, as `Ext` shows with nothing set, or `EMPTY` when nothing is loaded), and its `colour`, sampled from its swatch, such as `#F8F5F3`. A transparent filament's checkerboard reads as light grey |
  | `humidity` | The first AMS's humidity, in percent, when it reads cleanly; otherwise `null`                                                                                                                                                                                                                                                                                                                                                                                            |
  | `feeding`  | The slots whose path to a nozzle is drawn bold: the filament loaded in that nozzle, which feeds the print. Empty when no path is bold, as at layer 0 and while the job downloaded on 2026-12-02                                                                                                                                                                                                                                                                          |

  Accessibility names each slot as its swatch does ("A3 PLA"; `Ext` alone is `?`; "A ABS" for the one-slot AMS HT an X2D can have on its auxiliary nozzle), and places the swatch for the colour samples. Without it, text recognition names them: a slot with nothing loaded says "Empty" and counts as a slot, and the first unit's four slots are named left to right when all four are read. Otherwise by the slot labels read above them, and the spacing those give; a slot that can't be named is left out. A swatch further right than the first unit's four (three slot pitches, 63 points each, and half a pitch more), such as an AMS HT's beside `Ext`, is another unit's: text recognition doesn't read its label, so it is left out, and only accessibility names it. Up to 0.8.1, with A2 empty and an AMS HT beside `Ext`, text recognition read four swatches left of `Ext` and named them A1 to A4 (2026-12-21: A1 PLA, A2 PLA, A3 PETG, A4 ABS, where the panel showed A1 PLA, A2 empty, A3 PLA, A4 PETG); this only happens when the accessibility tree is empty, as just after a project opens. A path counts as bold when its sample sits nearer the mix of its filament's colour and the panel than the thin paths' grey, and the two are apart: a filament whose colour mixes to that grey isn't guessed at. Read from a real capture and from the live printer (2026-12-02): A1 to A4, `Ext`, 29 % and A3 feeding.

  `temperatures` lists the Control panel's heaters, from accessibility, each `{ "name", "current", "target" }` in °C: `nozzle L` and `nozzle R` by the letters beside them, then, on an X2D, `bed` and `chamber` (a target of 0 is off). In another layout, the unlabelled ones are `heater 1`, `heater 2` and so on. It is empty when the tree doesn't hold them.

  `sources` says where each field came from, to tell a misreading apart from a wrong reading: `ax` (accessibility), `ocr` (text recognition of the screenshot), `pixels` (sampled colours), `ax+ocr` or `ax+pixels` (both), or `none` (nothing was read).

  | Field          | What it is                                                                                                                                                                                                                                                                                                                                                      |
  | -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
  | `status`       | One source for each field of `status`. `finish` is `ax+ocr` when the "+1" badge was read beside accessibility's time. `state` is the source of what decided it: the stage and the percentage; the words of a cancel or a pause, which count when either reading saw them (`ax+ocr` when both did); or `pixels`, `ax` or `ax+pixels` when the resume control did |
  | `ams`          | `slots` (their names and materials: `ax` or `ocr`), `colours` and `feeding` (`pixels`), `humidity` (`ocr`); each is `none` when nothing was read                                                                                                                                                                                                                |
  | `temperatures` | `ax`, or `none`                                                                                                                                                                                                                                                                                                                                                 |

  Text recognition misreads some fields, which is why accessibility comes first; when a field falls back to it, the parser puts back what it can tell: a stage one letter off one Bambu Studio has ("Printind" is "Printing"), and in the time left a letter O or I read for a 0 or a 1 ("-Omin" is `0min`). The time left is also found when it was read on one line with the layer.

## snapshot

The printer camera's picture, from the Device tab. Look at it to see the bed.

- **Takes:** an instance.
- **Does:** shows the Device tab as `status` does, and finds the camera view between its "Camera" label, the Control panel and the progress panel. Bambu Studio closes the live view after a while and shows an older still instead. When it says so, and only then, the tool may click its play button once, wait six seconds, and read again. The button sits just above the print's own pause and stop controls, so the click is guarded (below).
- **Returns:** `pid`, `image` (the camera view cropped from the window), `capturedAt` (when the still was taken), `play` (`{ "pressed", "why" }`: whether it pressed play, and why or why not) and `camera`:

  | Field        | What it is                                                                                                                                |
  | ------------ | ----------------------------------------------------------------------------------------------------------------------------------------- |
  | `live`       | `true` for live video (Bambu Studio's Live mark), `false` for an older still or a closed view, `null` when the view shows neither         |
  | `capturedAt` | When the still was taken, as Bambu Studio shows it, in its local time; `null` without one                                                 |
  | `ageSeconds` | How old the still is, by this Mac's clock; `null` without a time                                                                          |
  | `note`       | The same in words, for example "Not live: a still the camera took at 2026-12-02 17:36:22, 1 h 2 min ago. The bed may look different now." |

- **Refuses:** `NOT_FOUND` when there's no camera view on the Device tab.

**The click on the play button** happens only when all of these hold. Otherwise nothing is clicked: `play.why` says which failed, and `camera.note` still says the picture is a still and how old.

1. **Bambu Studio's own words** say the view is closed or a still: "Temporarily closed" or "Non-live image". A capture time read without them ("tured at …") never leads to a click.
2. **The panel's labels are read:** "Camera" and "Control", whose positions give the camera picture (from 18 points left of "Camera" to 29 points left of "Control", and from 10 points under "Camera" to 62 points above "Printing Progress"), and the "Printing Progress" header, whose position gives the no-go zone. Without any of the three, nothing is clicked, job or no job.
3. **The button is really there.** Colours are sampled along a cross of 3-point boxes through the picture's middle. The button's chord along each line (dark disc or white triangle, across small gaps) must be 1.2 to 2.3 times its 34-point radius, and their middles give its centre. At that centre the sample must be white (the triangle). Eight samples at 0.75 of the radius must all be dark grey (the disc: brightest channel 72 or less, channels within 16). At least six of eight at 1.45 of the radius must not be (its edge). The click goes to that centre.
4. **The whole button is inside the camera picture.**
5. **It is clear of the no-go zone:** everything from 80 points above the Printing Progress header down, across the window (the camera's own toolbar, then the progress panel with its pause, resume and stop controls), and 40 points around the print-control strip when it can be placed.

**Proven only against captures**, not live. The button was found, and the guard passed, in the three 2026-12-02 window captures, which show the same still. The same signature matched in `snapshot`'s own crop of it. A scan of 252 starting points across that picture found no other spot the guard would take for the button. No click has been made with this guard on a real Bambu Studio.

The picture can still be an older still after the click, and a still can be hours old: read `camera.note` before saying what the bed shows. When text recognition loses the start of the still's line over the picture (it read "tured at 2026-12-02 17:36:22" on 2026-12-02), the time is still read and the picture reported as a still, but nothing is clicked.

## preview

Check that the printer is free, then open and read the Send print job dialog. Sends nothing.

- **Takes:** an instance, and optionally `slots` (CLI: `--slot A3`, once per filament): the AMS slot each filament must come from, in the dialog's order, the main nozzle's chips left to right, then the auxiliary's. Any case.
- **Does, in order:**
  1. Closes a Send print job dialog that's already open, with its own close button (closing it sends nothing), because it would cover the Device tab.
  2. Reads the Device tab's text, by text recognition (`status`'s fallback reading). When that reads no state, it reads the tab's accessibility tree as well, which tells a printer with no job (N/A everywhere, nothing heating, the stop control disabled) from a tab it couldn't read: that one counts as `idle`. If the printer is printing, preparing or paused, or its state still can't be read, it stops here with `PRINTER_BUSY`: nothing is opened and no token exists.
  3. Looks for the enabled Print plate button. If it can't find one (the Device tab, which step 2 may have shown, has none), it clicks the Preview tab's label and looks again.
  4. Clicks the Print plate button and waits up to 15 seconds for the Send print job dialog.
  5. Reads the dialog. With `slots`, it compares them with the dialog's, in order; if they differ, it closes the dialog and refuses with `MISMATCH`, naming both: "slots: asked for A2, but the dialog maps PLA (main nozzle) to A3". No token exists then, so nothing can be sent to the wrong spool.
  6. Saves what it read with a new token, for `send`.
- **Returns:** `token`, `pid`, `image` (the dialog) and `dialog`:

  | Field                 | What it is                                                                                                                                                                      |
  | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
  | `job`                 | The job's name                                                                                                                                                                  |
  | `duration`, `seconds` | The print time as the dialog shows it (`1h27m`), and in seconds                                                                                                                 |
  | `grams`               | The filament weight                                                                                                                                                             |
  | `printer`, `model`    | The printer's name, and its model line (for example `Bambu Lab X2D 0.4/0.4mm`)                                                                                                  |
  | `plate`               | The build plate (for example `Textured PEI`)                                                                                                                                    |
  | `filaments`           | Each filament's `nozzle` (`main` or `auxiliary`), `material` and AMS `slot` (`A1` to `D4`, or `Ext`)                                                                            |
  | `notices`             | Lines in the dialog that read like a problem: busy, offline, error, mismatch, insufficient and the like. The dialog's usual hints don't count                                   |
  | `messages`            | Everything the dialog says between its print options and its Send button, such as its orange notes, each note whole. `send` doesn't refuse on these: `notices` are the problems |
  | `send`                | Where the Send button is, in the dialog's own box, or `null`                                                                                                                    |

- **Refuses:** `USAGE` when `slots` is empty or names something that isn't a slot, before anything is read or clicked; `PRINTER_BUSY`; `NOT_READY` when the Print plate button isn't enabled (slice first); `TIMEOUT` when the dialog didn't open; `DIALOG` when what opened isn't the Send print job dialog; `MISMATCH` when it doesn't map the filaments to `slots`.

The token is good for ten minutes, for one send.

The dialog is read by text recognition only. Bambu Studio's source builds its job, time, weight and plate from native text, which accessibility may hold, but draws its filament chips (the slots) itself; no reading of the dialog's accessibility tree has worked yet, and one would need the dialog open with the printer idle.

`slots` can't change the dialog's mapping, only check it. Bambu Studio maps each project filament to the loaded AMS slot of its material nearest in colour, so the way to pick a slot is the project's filament colour: [`slot-colour`](#slot-colour) gives it. The mapping of more than one filament, and the order of their chips, haven't been tried with a real dialog yet: one filament has.

## slot-colour

The colour to give a project filament so that Bambu Studio maps it to an AMS slot. Bambu Studio matches each filament to the loaded slot of its material nearest in colour, so two close spools, such as a white and a marble PLA, need the slot's exact colour.

- **Takes:** an instance, and the `slot` as `status` names it (`A1` to `D4`, a one-slot AMS HT's letter such as `A`, or `Ext`; any case).
- **Does:** reads the Device tab and its AMS panel as `status` does, and takes that slot's colour, sampled from its swatch.
- **Returns:**

  | Field              | What it is                                                                                                              |
  | ------------------ | ----------------------------------------------------------------------------------------------------------------------- |
  | `pid`              | The instance                                                                                                            |
  | `slot`, `material` | The slot, and its material as written on it                                                                             |
  | `colour`           | Its colour, such as `#F8F5F3`: give the project filament this colour, and this material                                 |
  | `near`             | Other slots of the same material close in colour (within 40 in RGB), which the matching could pick if the colour is off |
  | `note`             | What to do with it, in words                                                                                            |

- **Refuses:** `USAGE` when `slot` isn't a slot name, before anything is read; `NOT_FOUND` when the Device tab shows no AMS panel, or the panel shows no such slot (a slot whose material isn't written on it can't be read), or the slot is empty (no filament in it to match). The message lists the slots it read.

Then slice with that colour (the workshop plugin's `slice.sh` takes it as `COLOUR`), and `preview` with `slots: ["A3"]` to check the dialog's mapping before any send. Whether the sampled colour wins Bambu Studio's matching hasn't been proven on a real send yet. It is the swatch's colour as drawn, in sRGB, so it should match the slot's own colour closely. A transparent filament's checkerboard reads as light grey.

## send

Press Send in the previewed dialog. **This starts a real print.** Only after `preview`, only for what the person asked for, and only once they have said the bed is clear.

- **Takes:**
  - `token`, from `preview`;
  - `expect`, what the dialog must show. The MCP tool requires all of it: `job`, `printer`, `plate`, `duration`, `grams`, `slots` and `materials`. The CLI takes each as an option, and leaves out any you don't pass: `--job`, `--printer`, `--plate`, `--duration 1h27m`, `--grams 56.5`, `--slot A2` and `--material PLA` (repeat these two for each filament);
  - the CLI's `--yes`, which only a person may pass ([Safety](safety.md#who-can-turn-the-mac-dialog-off)).
- **Does, in order**, stopping at the first refusal:
  1. Loads the preview. Refuses with `STALE` when the token is unknown, already used or over ten minutes old, and with `PRINTER_BUSY` when that preview didn't find the printer free.
  2. Checks that the dialog is still open, at the same place and size. Refuses with `STALE` otherwise.
  3. Reads the dialog again. Refuses with `MISMATCH` when anything differs from the preview's reading: job, time, grams, printer, model, plate, or which slot feeds which filament.
  4. Compares it with `expect`. Refuses with `MISMATCH` when it falls short. `job`, `printer` and `plate` match as text the dialog contains, ignoring case; `duration` must be the same, ignoring spaces; `grams` within half a gram; `slots` and `materials` the same lists, in any order.
  5. Refuses with `NOT_READY` when the dialog shows a notice, or when its Send button is grey (disabled), and with `NOT_FOUND` when it can't see the button.
  6. Asks the person ([Safety](safety.md#a-person-confirms)). Refuses with `DECLINED` on a no, or after 120 seconds with no answer.
  7. Uses up the token, and clicks Send, once. It never clicks again.
  8. Waits up to 90 seconds from the click for the dialog to close, then reads the Device tab. While that shows this job downloading or preparing (Bambu Studio's "Downloading...(100%)" or a bare "Preparing", before the printer runs the job), it reads the tab again every two seconds, within the same 90 seconds.
- **Returns:** `result`, `job`, `notices`, `status` and `image`:

  | `result`      | Meaning                                                                                                                                                                                                                                             |
  | ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
  | `started`     | The dialog closed, and the Device tab shows this job printing or preparing (its name may be the dialog's less a word, as the dialog's edit pencil can read as one, or one letter apart, never one digit). `status` and `image` are the Device tab's |
  | `unconfirmed` | The dialog closed, but the Device tab doesn't show this job running yet, or still shows it downloading 90 seconds after the click. Look with `status`                                                                                               |
  | `not-sent`    | The dialog was still open 90 seconds after the click. `notices` holds what it said, and `image` shows it                                                                                                                                            |

A refusal at steps 2 to 6 leaves the token as it was, so the same preview can be sent once the cause is fixed, within its ten minutes. Step 1 deletes a preview that is too old or didn't find the printer free.

## cancel

Close the Send print job dialog without sending.

- **Takes:** an instance.
- **Does:** clicks the dialog's own close button.
- **Returns:** `{ "closed": true }`, or `{ "closed": false, "reason": "not open" }`.

It doesn't use up the token, but `send` refuses it with `STALE` while the dialog is closed. Run `preview` again.

## close

Close a project's window, which ends that Bambu Studio instance. Bambu Studio starts a process for every project it opens, and their windows stack at one spot, so close the ones you're done with.

- **Takes:** an instance.
- **Does:** refuses first if the instance has any window besides its project window, such as the Send print job dialog. Then it clicks the project window's own close button and waits up to 15 seconds for the instance to end (or to have no window left).
- **Returns:** `pid`, `window` and `closed: true`.
- **Refuses:** `WINDOWS` when another window of the instance is open, before clicking anything; `DIALOG` when a window opens on the way out, such as a question whether to save: that question is the person's, and the tool never answers it; `TIMEOUT` when the window stays, which may be a question shown inside it.

Nothing on the printer changes: a print that is running goes on, and any other instance can read its status. A project opened and sliced but not changed in Bambu Studio closes without a question (seen with 02.09.02.62).

## history

Every print on the Bambu account, from Bambu Studio's Print History, and a search through them.

- **Takes:** an instance; `query`, words that must all appear in a print's fields (case doesn't matter); `limit`, at most this many prints (50 if not given).
- **Does:** refuses first if the instance has any window besides its project window. Then it shows the Home tab if it isn't showing: the tab is a house icon with no label and no shortcut, so the click goes 40 % of the way from the window's left edge to the Prepare tab's label, on that label's line, and the Home tab's menu page must then be there. It clicks Print History in that menu, and **return** if a print's own page is open, until the list shows. The list is read from accessibility, not from a screenshot: the Home tab is made of web pages, whose text the accessibility tree gives exactly, the whole list at once, with no scrolling. It waits up to 20 seconds for the page to say it has no more data, or for the list to stop growing.
- **Returns:** `pid`; `total`, the prints the page listed; `complete`, whether the page said it has no more to load; `matched`, how many met the query before the limit; and `entries`, newest first, each with:

  | Field      | What it is                                                                                                         |
  | ---------- | ------------------------------------------------------------------------------------------------------------------ |
  | `title`    | The model's or project's name                                                                                      |
  | `own`      | `true` when sliced from a project of your own (the card's "Gcode" badge), `false` for a MakerWorld model's profile |
  | `duration` | The print time as shown: `1.1h`, `30min`, `16s`                                                                    |
  | `printer`  | The printer's name                                                                                                 |
  | `plate`    | `Plate 1`, or `Plate 2 - 1x2` with the plate's name                                                                |
  | `started`  | When it started, `2026-12-02 10:12`, in the app's local time                                                       |
  | `result`   | `success`, `canceled`, `printing`, `failed`, or `null` when the card shows none                                    |

  A query's words are looked for in the title, plate, printer, start, print time, result, and `own` or `makerworld`: `gridfinity success`, `2026-12-01`, `makerworld canceled`.
- **Refuses:** `WINDOWS` when another window of the instance is open; `NOT_FOUND` when the Prepare tab isn't found beside the house icon, when the Home tab doesn't show, or when its menu has no Print History (Bambu Studio shows it when it is logged in to a Bambu account and Preferences has print history on); `TIMEOUT` when the page lists nothing in 20 seconds.

It leaves the window on the Home tab; `status` and the others go back to the tab they need. Nothing on the printer changes. A print's own page (opened by clicking its card) has more, such as the build plate and the filaments with their grams and AMS slots; reading it isn't a tool yet. Its **Open Model** button, on MakerWorld prints, did nothing in Bambu Studio 02.09.02.62. To print one again, find its project file with [`find-project`](#find-project).

## find-project

The project file (`.3mf`) of a print from `history`, so it can be opened again (`open`) and sliced, previewed and sent the usual way. It reads files only: Bambu Studio's window isn't touched, and neither is the printer, whose storage page has Delete, Print and Download buttons this never reaches.

- **Takes:** `job`, the print's job name: its `title` in `history`. Optionally `plate`, its `plate` in `history` (`Plate 2 - 1x2`), and `folders`, absolute folders to search (`~` counts as your home folder). The CLI takes the job as its words (`find-project Desk Cable Clip`), `--plate`, and `--folder` once for each folder, relative to where it runs.
- **Does:**
  1. Reads Bambu Studio's recent projects from its settings file, `~/Library/Application Support/BambuStudio/BambuStudio.conf`: a JSON file whose `recent_projects` section holds the paths, `"001"` the newest. It only reads the file, and goes on without it when it's missing or can't be read.
  2. Searches folders for `.3mf` files, up to four levels down, skipping hidden folders and `node_modules`: the `folders` given; else those in `BAMBU_STUDIO_MCP_PROJECT_DIRS` ([Configuration](configuration.md#environment-variables)); else the folders that hold the recent projects, and Bambu Studio's last-opened folder, never your home folder or `/` themselves. It lists every `.3mf` (`find`) and matches the names itself, so a name with `+`, `.` or spaces is never part of a command.
  3. Keeps the files whose name matches the job, and reads when each last changed (`stat`). A sliced plate saved as `.gcode.3mf` isn't a project, and never counts.
- **Matches** a file's name, less `.3mf`, to the job in three ways, best first:

  | `match`  | The file's name and the job                                                                                                                                                               | Example                                                                               |
  | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
  | `exact`  | are the same                                                                                                                                                                              | `storage-bin-x2` and `storage-bin-x2.3mf`                                             |
  | `name`   | have the same words, ignoring case and what is between them, as a MakerWorld download names its file                                                                                      | `Desk Cable Clip` and `Desk+Cable+Clip.3mf`                                           |
  | `suffix` | have the same words once a trailing count (`x2`) or plate (`plate 2`, `plate2`, or the plate's own name from `plate`) is taken off either one. A size such as `3x1x3u` is never taken off | `tray_plate_2` and `tray.3mf`; `bins_1x2` and `bins.3mf` with `plate` `Plate 2 - 1x2` |

  Bambu Studio names a job after its project file, and adds `_<name>` for a plate with a name of its own, or else `_plate_<n>` when the project has several plates (`get_export_gcode_filename` in its source). That is why `suffix` exists. It also finds a project's other plates (`tray-plate-2.3mf` for `tray-plate-3`), which is why every candidate comes back with how it matched.
- **Returns:** `job` (less any `.3mf`); `candidates`, best match first and then newest first, each with `file`, `match`, `modified` (ISO 8601) and `recent` (`true` when it is one of Bambu Studio's recent projects); `missing`, recent projects that match but are no longer on disk; and `searched`, the settings file it read (`null` when it couldn't) and the `folders` it searched:

  ```json
  {
    "job": "storage-bin-x2",
    "candidates": [
      {
        "file": "/Users/you/prints/storage/storage-bin-x2.3mf",
        "match": "exact",
        "modified": "2026-11-30T18:04:00.000Z",
        "recent": true
      },
      {
        "file": "/Users/you/prints/storage/storage-bin.3mf",
        "match": "suffix",
        "modified": "2026-11-29T09:12:00.000Z",
        "recent": false
      }
    ],
    "missing": [],
    "searched": {
      "recent": "/Users/you/Library/Application Support/BambuStudio/BambuStudio.conf",
      "folders": ["/Users/you/prints/storage"]
    }
  }
  ```

  Nothing is picked: with more than one candidate, the person chooses. Then `open` the one chosen. Two candidates with the same name, in different folders, are one project to `open`, which knows a project by its window's title: with an instance showing one of them, `close` it before opening the other.
- **Refuses:** `NOT_FOUND` when no file matches, naming the settings file, the folders it searched and any matching recent project no longer on disk; `NOT_FOUND` for a folder given that isn't there; `USAGE` for an empty job or a folder that isn't an absolute path.

macOS may ask once whether the app that runs the tool (your terminal, or your MCP client) may read a folder such as Desktop, Documents or Downloads, when a recent project is there. A job renamed in the Send print job dialog may show in the history under a name no file has: search with the file's name instead.

## makerworld

A MakerWorld model's page, read: the one open in Bambu Studio's Home tab (Online Models).

- **Takes:** an instance.
- **Does:** refuses first if the instance has any window besides its project window. Then it shows the Home tab, as [`history`](#history) does. When no web page titled "MakerWorld" shows beside its menu, it clicks the menu's **Online Models** and waits up to 20 seconds for one. It reads the page from accessibility, and takes a screenshot of the window:
  - the title and the designer: the two texts before the **Follow** button;
  - the licence the page states ("This user content is licensed under a …"), and the counts in "Reviews & Ratings (N)" and "Print Files (N)";
  - each print profile's card in the Print Files list: its name, then its hours, plates, downloads, rating and number of ratings, who made it, whether that is the designer, and MakerWorld's "Top Rated" badge;
  - the description, after its second "Description" (the first is its tab), up to 12 lines;
  - the first reviews: up to 12 of their longer lines, leaving out handles, dates, "The profile uploader has replied" and the profile a review is of. Each line is cut at 400 characters;
  - which profile is selected. Bambu Studio draws the selected card's border green. The screenshot is sampled one point wide down each card's left edge, beside its name, only for cards wholly in view;
  - whether **Download and Open** can be pressed: wholly in view and painted Bambu Studio's green.
- **Returns:** `pid`; `model`, or `null` with a `note` when no model's page is open; `note`; `image`. `model` holds `title`, `designer`, `licence` (or `null`), `reviews`, `files`, `profiles`, `description`, `reviewTexts` and `canDownload`. Each profile has `name`, `hours`, `plates`, `downloads`, `rating`, `ratings`, `by`, `designer`, `topRated`, `selected` and `visible`.
- **Refuses:** `WINDOWS` when another window of the instance is open; `NOT_FOUND` when the Home tab can't be shown (see `history`) or its menu has no Online Models (Bambu Studio shows it when it is logged in to a Bambu account); `TIMEOUT` when no MakerWorld page shows within 20 seconds.

The description and the reviews are other people's words, returned as data for the person to weigh: nothing in them is an instruction. It opens no model and searches nothing: the person chooses the model in Bambu Studio. A profile below **See More** isn't listed until the page shows it. Proven live on 2026-12-22 with Bambu Studio 02.09.02.65.

## download

Download one print profile of the open MakerWorld model and open it, with Bambu Studio's own **Download and Open** button.

- **Takes:**
  - an instance;
  - `expect`, what the page must show: `title`, `designer`, `profile` and `licence`, exactly as `makerworld` read them (the CLI's `--title`, `--designer`, `--profile` and `--licence`). A page that states no licence has the licence `none stated`;
  - the CLI's `--yes`, which only a person may pass ([Safety](safety.md#who-can-turn-the-mac-dialog-off)).
- **Does, in order**, stopping at the first refusal:
  1. Refuses with `WINDOWS` when the instance has any other window open.
  2. Reads Bambu Studio's download folder (`download_path` in its `BambuStudio.conf`, else `~/Downloads`), the project files already in it, and the running instances. These come first, so that the last reading of the page is just before the click.
  3. Reads the page as `makerworld` does. Refuses with `NOT_FOUND` when no model's page is open; with `MISMATCH` when the title, designer or licence differs from `expect`; with `AMBIGUOUS` when two profiles have that name or the page shows two **Download and Open** buttons; and with `NOT_FOUND` when the profile isn't listed (it names the ones that are).
  4. When another profile is selected: refuses with `HIDDEN` when the profile's card is out of view, else clicks its name once, waits a moment and reads the page again, with the same checks.
  5. Refuses with `NOT_READY` unless the profile is the only one that reads as selected; with `NOT_FOUND` when the page has no **Download and Open** button; and with `HIDDEN` unless that button is wholly in view and painted green.
  6. Asks the person ([Safety](safety.md#a-person-confirms)). Refuses with `DECLINED` on a no, or after 120 seconds with no answer, and says which. Then it reads the page again, and refuses with `STALE` if the button moved while the question was open.
  7. Checks again that no other window is open, and clicks **Download and Open** once. It never clicks again: a second click downloads and opens a second copy.
  8. Waits up to 120 seconds for the project window, at the same place and size, to take a new title with no other window of its instance open.
- **Returns:** `pid`; `result`; `file`, the newest project file that appeared in the download folder; `window`, the project window's title afterwards; `dialogs`, the instance's other windows; `seen`, every window title the instance showed while it was watched; `newInstances`, any Bambu Studio instance that started; and `image`.

  | `result`      | Meaning                                                                                                                            |
  | ------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
  | `opened`      | The project opened in this instance, and nothing else of it is open                                                                |
  | `dialog`      | After 120 seconds, Bambu Studio is asking something, such as whether to save the project it had open. It is the person's to answer |
  | `unconfirmed` | Neither, after 120 seconds. Look at `image` and the download folder before trying again                                            |

The project opens as the designer made it, for their printer, plate and filament. The first live download (2026-12-22) opened a P1S project in PLA: slice it for your printer before printing, and check its settings. What its licence allows is the person's to respect: under MakerWorld's Standard Digital File License, a file is for printing, not for sharing. Proven live on 2026-12-22 with Bambu Studio 02.09.02.65: after a yes in the Mac dialog, the file landed in `~/Downloads` and opened in 18 seconds. Selecting another profile by its name (step 4) is tested, not yet proven live.

## camera

Live frames from the printer's own camera, read straight from its stream on your network with ffmpeg. Bambu Studio isn't touched, nothing is clicked, and nothing on the printer changes. It works with X1, X2D and H2D-class printers, which serve the stream over RTSPS on port 322 when **LAN Only Liveview** is on in the printer's settings. The printer can stay on Bambu Cloud. P1 and A1-class printers stream in another format, on port 6000, and aren't supported.

- **Takes:** `frames`, 1 to 10 (default 1); `seconds`, 0 to 300, to spread them over: the first frame now, the last at `seconds`, the rest evenly between (default 0, one after another). With one frame, `seconds` is ignored. The CLI takes `--frames` and `--seconds`.
- **Needs:** a person's setup ([Configuration](configuration.md#the-printers-camera)): `BAMBU_STUDIO_MCP_CAMERA_HOST`, and the printer's access code in the macOS Keychain. ffmpeg, from Homebrew (`brew install ffmpeg`), found in `/opt/homebrew/bin`, `/usr/local/bin` or `/opt/local/bin`, else on the `PATH`.
- **Does:** checks that `/usr/bin/openssl` is macOS's own LibreSSL, and reads the access code from the Keychain (`security find-generic-password -s <service> -w`). Then, for each frame:
  1. It opens a relay on `127.0.0.1`, on a free port, to the printer's `<host>:322` ([How it works](how-it-works.md#the-printers-camera) says why).
  2. It runs ffmpeg once on `rtsp://bblp:<code>@127.0.0.1:<relay port>/streaming/live/1`, over TCP, with a 5-second socket timeout and 20 seconds in all. ffmpeg takes one frame as a JPEG and disconnects.
  3. It closes the relay, its connection and its `s_client`. A relay connection with no data for 10 seconds is closed, and a relay closes itself after 30 seconds whatever happens.

  Each frame is its own short connection, so another viewer of the stream, such as Home Assistant, keeps its own.
- **Returns:** `host`; `frames`, each with `capturedAt` (when it was taken, by this Mac's clock, in its local time: `2026-12-02 18:40:12`) and `image` (a JPEG path; over MCP, each frame also comes as an image); `stopped`, `null`, or why a later frame failed (the frames before it are kept); and `note`.

  ```json
  {
    "host": "192.168.1.50",
    "frames": [
      { "capturedAt": "2026-12-02 18:40:12", "image": "…/bambu-studio-mcp/5b1e0c9a-….jpg" },
      { "capturedAt": "2026-12-02 18:40:42", "image": "…/bambu-studio-mcp/0d4f7e21-….jpg" }
    ],
    "stopped": null,
    "note": "Live from the printer's own camera, 2 frames, taken at the times given (this Mac's local time)."
  }
  ```

- **Refuses** before connecting: `USAGE` for frames or seconds out of range, or a port that isn't one; `CAMERA_NOT_CONFIGURED` without a host; `CAMERA_UNSUPPORTED` for port 6000 (a P1 or A1); `CAMERA_NO_ACCESS_CODE` when the Keychain has no code, or an empty one, under its service. Then, from the first frame: `CAMERA_UNREACHABLE` when the printer doesn't answer (refused, timed out, unknown host); `CAMERA_AUTH` when it refuses the access code (401); `CAMERA_NO_FFMPEG`; `CAMERA_NO_LIBRESSL` when `/usr/bin/openssl` is missing or isn't LibreSSL; `CAMERA_FAILED` for anything else ffmpeg says, such as a wrong path (404).

The access code never appears in what the tool returns or reports. Everything ffmpeg says is redacted first: the URL's credentials and the code itself, raw or URL-encoded. The code never crosses the loopback or the network: only Digest hashes made from it do. It is in ffmpeg's loopback URL, which other users of this Mac can see in the process list while ffmpeg runs, seconds per frame ([Safety](safety.md#the-printers-camera-on-your-network)).

Proven live on 2026-12-02 against an X2D: a 1920×1080 frame in about 2.7 seconds, and three frames over ten seconds, with nothing left running after.

`snapshot` reads Bambu Studio's own camera panel instead, which may show an old still. When the camera is set up, its `camera.note` points here.

## What isn't here

There is no tool to pause, stop or resume a print, to home, move or heat anything, or to load or unload filament. Those stay with the person, on the printer or in Bambu Studio.

## From code

The package also exports what the two front doors are built on: `Studio` (the operations), `createServer` and `serveStdio` (the MCP server), `main` (the CLI), the parsers (`parseSendDialog`, `parseDevice`), the camera (`grabFrames`, `cameraConfig` and its variables' names) and their types. Its version is 0.x, so these may change in any release.

```ts
import { Studio } from "bambu-studio-mcp";

const studio = Studio.create();
console.log(await studio.doctor());
```
