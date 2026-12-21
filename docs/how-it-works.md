# How it works

bambu-studio-mcp works Bambu Studio the way a person does: it looks at the window, reads it, and presses its keys and buttons. This page covers why, and how each part is done.

## Why through the window

Since Bambu Lab's firmware with [authorization control](https://wiki.bambulab.com/en/software/third-party-integration) ([announced in January 2025](https://blog.bambulab.com/firmware-update-introducing-new-authorization-control-system-2/)), software other than Bambu Studio starts a print:

- through **Bambu Connect**, Bambu Lab's go-between app, which other software hands a file to;
- or straight over the network, with the printer in **Developer Mode**, which works only in LAN mode and keeps the printer off Bambu Cloud;
- or, for software makers Bambu Lab accepts, through its **Local Server SDK**.

This tool takes none of these paths. It drives Bambu Studio, which starts prints itself, through its own window. The printer stays on Bambu Cloud as it was, and needs no LAN-only mode, no Developer Mode and no access code. The job goes out the way it does when you click Send.

It works through the window, and reads it from screenshots, for two reasons:

- Bambu Studio has no scripting interface.
- Much of its window is drawn by the app itself, so macOS's accessibility interface can't read what it shows there: the printer's name, the camera's picture and its caption, the plate, the colours.

So the tool reads screenshots, with macOS's own text recognition, and presses keys and clicks at points it has just read. Where accessibility does hold the text, as on the Device tab's progress panel and AMS, and the Home tab, the tool reads it there first, since it is exact ([below](#text-read-from-accessibility)).

## The parts

```mermaid
flowchart LR
    client["MCP client or shell"]
    front["src/mcp.ts · src/cli.ts"]
    studio["src/studio.ts<br/>the operations, the send contract"]
    parse["src/parse.ts · src/ax.ts<br/>reading the dialog and the Device tab"]
    screen["src/screen.ts<br/>capture · text · colour · crop"]
    runner["src/runner.ts<br/>the only door to the machine"]
    jxa["jxa/*.js<br/>in osascript"]
    progs["screencapture · sips · open<br/>sw_vers · defaults<br/>stat · ps · find"]
    app["Bambu Studio"]

    client --> front
    front --> studio
    studio --> parse
    studio --> screen
    studio --> runner
    screen --> runner
    runner --> jxa
    runner --> progs
    jxa --> app
```

| Path                       | What it is                                                                                                                                |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `src/runner.ts`            | Everything that touches the machine: running a program (never through a shell), files, the clock. The tests replace it                    |
| `src/osa.ts`               | Runs `jxa/<name>.js` after `jxa/prelude.js` in `osascript -l JavaScript`. Arguments go to the script's `run(argv)`, never into its source |
| `jxa/`                     | The JXA (JavaScript for Automation) scripts, one per operation                                                                            |
| `src/screen.ts`            | Screenshots (`screencapture`), text recognition and colour (through `jxa/`), crops (`sips`)                                               |
| `src/parse.ts`             | Pure functions that pick fields out of recognized text                                                                                    |
| `src/ax.ts`                | Pure functions that pick the Device tab's fields out of its accessibility tree, and merge them with the recognized text's, field by field |
| `src/studio.ts`            | The operations, and the checks before a send                                                                                              |
| `src/projects.ts`          | Finding a print's project file on disk, for `find-project`. Files only                                                                    |
| `src/confirm.ts`           | The Mac dialog, in AppleScript's `display dialog`                                                                                         |
| `src/mcp.ts`, `src/cli.ts` | The MCP server and the CLI                                                                                                                |

The programs it runs are `osascript`, `screencapture`, `sips`, `open`, `sw_vers`, `defaults`, `stat`, `ps` and `find`, all part of macOS. For `camera` only, it also runs `security` (macOS's Keychain), `/usr/bin/openssl` (macOS's LibreSSL) and ffmpeg. Its only network connections are those of `camera`, to the printer's camera stream, when a person has set that up ([below](#the-printers-camera)).

## The JXA scripts

| Script            | What it does                                                                | Changes anything?                                               |
| ----------------- | --------------------------------------------------------------------------- | --------------------------------------------------------------- |
| `instances.js`    | Every Bambu Studio process, with its windows' titles and places             | No                                                              |
| `permissions.js`  | Whether this app has Accessibility and Screen Recording                     | No                                                              |
| `reveal.js`       | Whether a window is shown whole, and brings it forward if not               | Which window is in front                                        |
| `wait-window.js`  | Waits for a window to open or close                                         | No                                                              |
| `ocr.js`          | The text in a PNG, with each line's box                                     | No                                                              |
| `colour.js`       | The average colour of each of several boxes in a PNG, reading it once       | No                                                              |
| `keystroke.js`    | Presses one shortcut in one instance                                        | Yes: ⌘R, to slice                                               |
| `click.js`        | One mouse click inside a window                                             | Yes                                                             |
| `close-window.js` | Closes a window with its own close button                                   | Yes: the Send print job dialog, or a project's window (`close`) |
| `web-text.js`     | The text and buttons of a window's web pages, from accessibility            | No                                                              |
| `ax-text.js`      | Every text, button and field of a window, native or web, from accessibility | No                                                              |

### One process per project

Bambu Studio runs one process per open project, all named `BambuStudio`. The scripts address each by its pid. In JXA, a list of processes or windows holds references by name, which all lead to the first instance, so the scripts read properties of the whole collection instead (`.unixId()`, `.windows.name()`) and reach a window by its index.

### Text read from accessibility

Bambu Studio draws much of its window itself, so the tool reads it from screenshots. Where accessibility holds the text, it reads it there: that text is exact, where text recognition misread "Printing" as "Printind", "-0min" as "-Omin" and "A3" as "АЗ", and lost layer counts.

- **The Home tab** is a pair of web pages, the menu on the left (titled `homepage`) and the content beside it. `web-text.js` walks the window's accessibility tree, read-only, and returns each web area with its frame and the static texts and buttons in it, with theirs, in document order. A page's whole list comes at once, scrolled or not. The Device tab's Control and AMS panels are web pages too, which is why `history` looks for the `homepage` area, not for any web area, to tell whether the Home tab shows. `history` clicks at the centre of what accessibility placed, through `click.js` like every other click.
- **The Device tab**, for `status`. `ax-text.js` walks the whole window, read-only, and returns every static text, button and text field, native or in a web page, with its text, tooltip, whether it is enabled, and its frame. [`src/ax.ts`](../src/ax.ts) picks out:
  - the progress panel, which Bambu Studio builds from native text: the job (the first line under "Printing Progress", at its left), the percentage and the stage in the job's column below it, and beside them "Layer: 83/92", "-1min" and "Estimated finish time: 00:34". "N/A" there reads as nothing;
  - the pause or resume control, a button whose tooltip says "Pause" or "Resume" while it is enabled;
  - the stop control, a button whose tooltip says "Stop", and whether it is enabled. With no job, the panel reads N/A, the pause control isn't there and the stop control is disabled; with every temperature's target at 0 too, `status` and `preview` read the printer as idle (issue #29). During a print both controls are enabled;
  - in the AMS web page, each slot's swatch, a button named for the slot and its material ("A3 PLA", or "Ext" alone, read as `?`; a one-slot AMS HT's is named for its unit alone, "A ABS"), with its frame;
  - in the Control web page, each temperature: a reading, "/", and a field with its target, with "L" or "R" before a nozzle's.

  Then `status` takes each field from accessibility when it holds the field's element, and from text recognition when it doesn't, and works the state out again from what that gives. The words of a cancel or a pause count when either reading saw them. The screenshot is read either way: accessibility doesn't hold the printer's name, the camera's caption and Live mark, the finish time's "+1" badge (drawn in a box of its own, found by text recognition just right of accessibility's finish time) or the AMS's humidity figure. If the script fails, or stops before the end of a large tree, `status` reads everything from the screenshot, as before. `result.sources` says where each field came from. Found on an X2D with Bambu Studio 02.09.02.62 during a print (2026-12-02): every field of the progress panel matched the screenshot's.

## Reveal before every screenshot

A screenshot shows only what is on screen. Before each one, `reveal.js` compares two views of the window:

- System Events' view: where the window is and how large;
- the window server's (`CGWindowListCopyWindowInfo`): where it is drawn, and what is drawn over it.

The window counts as shown when the window server draws it on screen at its own place and size, and no other app's window at or below its layer overlaps it. A window in Stage Manager's side strip is drawn as a small thumbnail, so it doesn't count. A modal dialog, such as Send print job, sits on a higher layer than ordinary windows, and counts as shown there. Menus, the Dock and the menu bar sit higher still, and don't count as covering it, so they can appear in a screenshot.

If the window isn't shown, the script brings Bambu Studio to the front and raises the window (`AXRaise`), then looks again for up to three seconds. If it still isn't shown, the tool refuses with `HIDDEN`: the window may be minimized, or on a display that is off or asleep.

## Reading

- **Screenshots.** `screencapture -x -R x,y,w,h` takes the window's rectangle, in points, from the main display's top left.
- **Text.** `ocr.js` runs Vision's `VNRecognizeTextRequest` at its accurate level, without language correction. Each line comes back with its box, normalized to the image (0 to 1, from the top left). Vision sometimes finds no text at all in a whole window that has plenty (the Device tab, once its camera showed parts on the bed): an image that reads as nothing is read again as two overlapping halves, 0 to 60 % and 40 to 100 % of its width, and each half keeps the lines centred on its side.
- **Cleaning.** Before matching, each line loses the icons and bullets read in front of a label ("• > Workshop X2D" becomes "Workshop X2D"), and Cyrillic letters that look Latin are turned back into Latin ones ("Х2D" becomes "X2D"), Ze into the 3 it looks like (the Send dialog's "A3" chip read as "АЗ~"). In the print time, a letter O read beside a unit counts as a zero ("25mOs" is read as "25m0s"), but only in a word that has a real digit.
- **Fields.** [`src/parse.ts`](../src/parse.ts) finds each field by its label and its place. On the Device tab, these are `status`'s fallback, field by field, where accessibility doesn't hold the field ([above](#text-read-from-accessibility)); `preview` and `send` read the printer's state from them alone. In the Send print job dialog: the job, time and grams in the header; the printer and its model under "Printer"; the plate on the right; each filament's material with its AMS slot below it, between the nozzle labels and the line under them; lines that read like a problem, less the dialog's usual hints; and its notes, the lines between the print options and the Send button, joined where one wraps. On the Device tab: the percentage (or the N/A shown while a job downloads), the stage under it and the job beside the plate's picture in the Printing Progress panel; the layer, time left, finish time (and the "+1" badge beside it) and camera time by their labels; and the camera's Live mark. The camera time is found by "…tured at" and the date, since the start of its line, over the picture, can read as nothing.
- **Colour.** `colour.js` averages a 12 by 6 grid of pixels in each box it is given, in sRGB, reading the image once. Bambu Studio's enabled buttons are green and its disabled ones grey: a box counts as green when its green is at least 30 above both its red and its blue. The Print plate button's colour is read just right of its label, inside the button, since the white letters wash the label itself out. A disabled button's grey label isn't recognized at all.
- **The AMS panel.** When accessibility names the slots, their names and materials come from it, and so do the places sampled: as from a word 3 points above the middle of each swatch's frame, which is where text recognition read the words, within a point. The panel is still read on its own for its humidity, whose figure accessibility doesn't hold, and for the slots when accessibility has none: `status` crops the panel (from 30 points left of its Auto-refill button to the window's right, and from 260 points above that button to just under it) and reads it again: in the whole window, text recognition missed "PETG" and "?". Each slot's word sits on its swatch: its material, "?", or "Empty" when nothing is loaded, which still counts as a slot. Words more than three and a half slot pitches (63 points each) right of the first are another unit's, such as the AMS HT an X2D can show in its auxiliary nozzle's panel; their labels aren't read, so they are left out. Around each word, in points from the word's middle, `status` samples three boxes. The swatch's body, from 25 points above. Its path to the nozzle, 46 points below. The panel just right of that path. The swatch gives the slot's colour. A bold path is drawn in its filament's colour and a thin one in grey, so a sample over a bold path is about half the filament's colour and half the panel's. Sizes are from Bambu Studio 02.09.02.62 on an X2D.
- **The print controls.** Right of the progress bar's end (the right end of the percentage's line), at the bar's height, `status` samples 22 boxes 6 points wide. A box counts as orange (the pause bars, #FF6F00) when its hue is 15° to 45°. It counts as green (the resume triangle, #00AE42) at 90° to 170°. Either way it must have a saturation above 0.25 and a brightest channel of 90 or more. The parts skip icon is grey. A box counts as red (the stop square) below 15°. Only the eight boxes just left of the first red box count, which is where the pause or resume control sits. Orange there means the print runs. Green there without orange means the resume control shows, and the print is paused. Accessibility gives the same control as a button whose tooltip is "Pause" or "Resume" while it is enabled: the green triangle or a "Resume" tooltip, either, makes a running print `paused`. Only the "Pause" tooltip has been seen live; "Resume" is from Bambu Studio's source. Without a red box, nothing is said. When the time left isn't read, the strip starts on the progress bar, whose filled part is green, and doesn't reach the stop square. All grey (while a job downloads, the controls are disabled) means neither. Without the line's right half, the bar's end is unknown and nothing is sampled, since the bar's own filled part is green.
- **Crops.** `sips` reads a screenshot's size and crops a box out of it: the camera view, or a half for text. `sips` centres a crop given the offset 0 0 (any other offset counts from the top left), so a box at the image's corner starts one pixel in.

Labels are read in English. Bambu Studio in another language reads as missing labels: `NOT_FOUND`, `DIALOG`, or fields left `null`.

## Acting

- **Keys.** `slice` is the only keystroke: Bambu Studio's ⌘R. `keystroke.js` sends it only when the instance shows exactly its project window, and only once the instance is in front.
- **Clicks.** Each click is at a point worked out from a screenshot just read, inside a window just checked: the centre of a label, or the middle of the camera view. `click.js` takes the window's place and size as the caller saw them, and refuses with `MOVED` if the window has since moved or changed size, and with `OUTSIDE` if the point isn't inside it. It brings Bambu Studio to the front, then posts a real mouse move, press and release through Quartz (`CGEventPost`). Bambu Studio draws its own controls, which don't take accessibility's press action.
- **Tabs.** A tab is shown by clicking its label, read in the strip at the top of the window, so nothing else is clicked. `status` and `snapshot` show the Device tab (and its Status page, from the tab's own menu, when the tab was left on Storage, Update or Assistant), `preview` the Preview tab when the Print plate button isn't in the strip, and `slice` the Prepare tab when the Slice plate button isn't: ⌘R from the Device tab leaves no Print plate button to wait for. Text recognition sometimes reads neighbouring tabs as one item, such as "• Preview Pà Device E Profect Calibratio"; the label's box is then cut out of that item in proportion to where the word sits in its text. Tabs are wide, so the click lands on the right one. Over the Home tab, the strip alone has read as noise ("Sà ovia E moget ® Canben" for Device, Project and Calibration): when the strip has no such label, the whole window is read and only the labels at the top count. The Home tab itself is a house icon with no label: `history` clicks 40 % of the way from the window's left edge to Prepare's label, on its line.
- **The camera.** The play button is clicked only at its own centre, found by its pixels, inside the camera picture and clear of the print controls ([Tools](tools.md#snapshot) has every condition). The picture is placed from the Camera, Control and Printing Progress labels; without any of them, nothing is clicked. The crop `snapshot` returns still falls back to fixed proportions of the window for edges whose labels aren't read.

## Finding a print's project

The history says what was printed, not where its file is. Bambu Studio can't help through its window: a MakerWorld print's **Open Model** button did nothing, and the printer's storage page, whose files these are, has Delete and Print buttons next to them that nothing here should ever be near. So `find-project` works from files alone, in [`src/projects.ts`](../src/projects.ts), through the same `Runner`:

- **Bambu Studio's recent projects.** Its settings file, `~/Library/Application Support/BambuStudio/BambuStudio.conf`, is JSON. Its `recent_projects` section maps `"001"`, `"002"` and so on, newest first, to project paths: the projects last opened. The file is read, never written; it holds much else, such as printer access codes, of which nothing is kept or returned.
- **A search.** `find <folders> -mindepth 1 -maxdepth 4 \( -name '.*' -o -name node_modules \) -prune -o -type f -iname '*.3mf' -print` lists every project below the folders. The job's name is never part of the command: names are matched in TypeScript, so `+`, `.` and spaces mean nothing to a shell or to `find`. A folder find may not read makes it fail after it listed the rest, and what it listed is kept.
- **Times.** `stat -f %m` on each candidate, as `open` does.

Several candidates come back as they are, best match first: choosing between two plates or two copies of a project is the person's call, not a guess made here. [Tools](tools.md#find-project) has the matching rules.

## The printer's camera

`camera` ([Tools](tools.md#camera)) reads the printer's own RTSPS stream. ffmpeg can't reach it alone, for two reasons found against a real X2D on 2026-12-02:

- **The printer's TLS answers only macOS's own stacks.** On ports 322 and 8883 it never answers a ClientHello from current OpenSSL: Homebrew ffmpeg's OpenSSL 4 and Node's OpenSSL 3 both stall at "write client hello", with TLS 1.2 only, X25519 or P-256 only, or ChaCha only. macOS's `/usr/bin/openssl` (LibreSSL) and Apple's curl complete it, at TLS 1.3 with ChaCha20-Poly1305.
- **Its server, LIVE555, redirects `rtsp://` request lines.** A request line addressed `rtsp://…` gets a 301 to `rtsps://`. One addressed `rtsps://…` gets the usual 401 with Digest authentication.

So each frame goes through a relay in this process (`src/relay.ts`):

```mermaid
flowchart LR
    ffmpeg["ffmpeg<br/>rtsp://bblp:…@127.0.0.1:port"]
    relay["relay on 127.0.0.1<br/>rewrites request lines only"]
    sclient["/usr/bin/openssl s_client<br/>(LibreSSL)"]
    printer["printer<br/>LIVE555, rtsps on 322"]
    ffmpeg -->|"plain RTSP over TCP"| relay
    relay -->|"stdin and stdout"| sclient
    sclient -->|"TLS"| printer
```

- ffmpeg reads plain RTSP over TCP from `rtsp://bblp:<code>@127.0.0.1:<port>/streaming/live/1`.
- For each connection, the relay starts `/usr/bin/openssl s_client -quiet -connect <host>:322` and carries the bytes both ways over its stdin and stdout.
- From ffmpeg to the printer, it rewrites each **request line's** URL from the loopback address to `rtsps://<host>:322`, and nothing else. Headers pass untouched. Among them is the Digest `Authorization`, whose `uri` LIVE555 checks as it was sent.
- The rewriter follows the stream's framing. A request's head is held until its empty line has come, however the chunks fall. A body passes through by its `Content-Length`. Interleaved binary frames (`$`, a channel, a length) pass through unread.
- The relay closes a connection with no data for 10 seconds, closes itself after 30 seconds, and is closed after each frame with its `s_client`.
- If `s_client` exits before the printer has said anything, that is reported as `CAMERA_UNREACHABLE`, in `s_client`'s last words.

P1 and A1-class printers stream on port 6000 in Bambu Lab's own format, which this X2D answers with an error. Port 6000 is refused as unsupported.

## Between preview and send

The CLI runs `preview` and `send` as two processes, so a preview is saved to a file: `$TMPDIR/bambu-studio-mcp/preview-<token>.json`, with the dialog's place, what it said, when, and the printer's state. `send` loads it, checks it, and deletes it just before its one click. [Configuration](configuration.md#where-files-go) has the details.

## Testing it without a Mac

Every effect on the machine goes through the `Runner`, so the tests swap it for a fake: scripted answers for each program, an in-memory file system, a clock that sleeps instantly. The JXA scripts and the screen are faked the same way. The parsers are tested against the recognized text of real captures (`test/fixtures/*.ocr.json`) and what accessibility held at one of them (`*.ax.json`), with names replaced. That is how every line and branch of `src/` is covered on Linux, without Bambu Studio or a printer. The JXA scripts themselves run only in `osascript`: CI compiles them on macOS, and `make live` runs the read-only ones against a real Bambu Studio. [CONTRIBUTING.md](../CONTRIBUTING.md) has the commands.
