# Safety

Sending a job starts a real machine: it heats, moves and lays down plastic, on whatever is on the bed. This page says what an agent can and can't do through bambu-studio-mcp, which checks stand between a tool call and a print, and where those checks end.

## What an agent can do

Through the sixteen tools, an agent can:

- read Bambu Studio's state, versions and windows (`doctor`, `instances`);
- open a `.3mf` and slice it (`open`, `slice`), which may click the Prepare tab, and close a project's window (`close`, and `open` for an older copy of the same project), which stops at any question such as whether to save;
- read the printer's state and its camera (`status`, `snapshot`), which may click the Device tab, its Status page and the camera's play button (only where the guard below allows), and an AMS slot's colour (`slot-colour`), which reads the Device tab as `status` does;
- read the print history (`history`), which clicks the Home tab, its Print History and a print page's return button;
- take live frames from the printer's own camera on your network (`camera`), once a person has set it up, which reads the access code from the Keychain and touches neither Bambu Studio nor the printer's controls;
- read the MakerWorld model's page open in Bambu Studio (`makerworld`), which clicks the Home tab and its Online Models, and download one of its print profiles and open it (`download`), which only goes ahead once a person says yes, and clicks only the profile's name and the page's **Download and Open** button;
- find a print's project file to open it again (`find-project`), which reads Bambu Studio's settings file and lists folders, and touches neither Bambu Studio's window nor the printer's storage;
- open, read and close the Send print job dialog (`preview`, `cancel`); `preview` with `slots` closes the dialog and makes no token unless it maps the filaments to those AMS slots;
- ask to send a previewed job (`send`), which only goes ahead once a person says yes.

Every tool that reads Bambu Studio takes screenshots of its window. As an MCP server, it returns them to the client, and so to the model: they show your printer's name, your projects and your camera's picture.

### The camera's play button

The camera's play button is drawn just above the print's own pause and stop controls, and a click lands wherever it is sent. `snapshot` clicks it only when Bambu Studio's own words say the view is closed or a still, the Camera, Control and Printing Progress labels are all read, the button's dark disc and white triangle are found by their pixels at the camera picture's middle, the whole button lies inside the picture, and it is clear of a no-go zone: everything from 80 points above the Printing Progress header down, and 40 points around the print controls. Otherwise it clicks nothing and reports the still and its age ([Tools](tools.md#snapshot)). The guard is proven against captures only, not on a live Bambu Studio.

### The printer's camera on your network

`camera` reads the printer's RTSPS stream with its **access code**, the same code that opens the printer's other local services to anyone on your network who has it. With the code, a program on the LAN can watch the camera and connect to the printer's local services (MQTT on port 8883, FTPS on port 990): read its status and its files, and, as far as its firmware and mode allow (LAN-only or Developer mode), upload files and start, pause or stop prints. Treat it like a password. This tool uses it for the camera stream and nothing else.

- **The Keychain only.** The code is read from the macOS Keychain when a frame is taken (`security find-generic-password -s <service> -w`). It is never taken from an environment variable, an argument or a file, and the tool keeps no copy.
- **Only ffmpeg gets it**, inside its input URL, which points at a relay on this Mac's loopback. Nothing the tool returns, reports or shows contains it: ffmpeg's messages are redacted (the URL's credentials and the code, raw or encoded) before they become an error or a note.
- **Only Digest hashes travel.** The printer's server asks for Digest authentication. ffmpeg answers with a hash made from the code, never the code itself, and that hash is all that crosses the loopback, the relay, and the TLS link to the printer. The relay's `/usr/bin/openssl s_client` is given only the printer's address.
- **The process list.** While ffmpeg runs, seconds per frame, its arguments can be seen with `ps` by every user of this Mac, and the loopback URL with the code is one of them. On a Mac with one user, that is you. On a shared Mac, don't set the camera up.
- **Read-only.** Each frame is one connection that takes one frame and closes, with its relay. The tool sends the printer no command, and the MCP tool is marked read-only.

### MakerWorld

A model's page holds other people's words: its description and its reviews. `makerworld` returns them as data, marked as such, and nothing in this tool acts on them. A download goes through Bambu Studio as if you pressed **Download and Open** yourself: it is your download, on your Bambu account, of a file under the licence the page states. `download` refuses unless the page shows the title, designer, licence and profile the person approved, and asks the person first, as `send` does. What a licence allows is the person's to respect.

## What it can't do

- **Send without a person.** No tool argument skips the confirmation. Who confirms is set by the server's own environment, which a person writes ([below](#who-can-turn-the-mac-dialog-off)).
- **Send while a print runs.** `preview` refuses while the printer is printing, preparing or paused, and when it can't read the printer's state. Then it opens nothing and makes no token, and `send` takes no other kind.
- **Send something other than what was previewed.** `send` reads the dialog again and refuses if anything changed.
- **Send twice.** A token is used up by its one click, and the click is never retried.
- **Control the printer.** There are no tools to pause, stop, resume, home, move, heat, load or unload. Those stay with the person, on the printer or in Bambu Studio.

## The checks, in order

```mermaid
sequenceDiagram
    autonumber
    actor P as Person
    participant A as Agent
    participant S as bambu-studio-mcp
    participant B as Bambu Studio
    A->>S: bambu_preview
    S->>B: read the Device tab
    alt printing, preparing, paused, or state unreadable
        S-->>A: PRINTER_BUSY: nothing opened, no token
    else printer free
        S->>B: click Print plate, read the Send print job dialog
        S-->>A: token, and what the dialog says
    end
    A->>P: this job, on this printer: is the bed clear?
    P-->>A: yes
    A->>S: bambu_send(token, expect)
    Note over P,S: the client asks the person first<br/>(Claude Code on every call, showing expect)
    S->>B: read the dialog again
    Note over S: refuse if: the token is used or over 10 min old,<br/>the dialog moved or changed, it differs from expect,<br/>it shows a notice, or Send is disabled
    S->>P: Mac dialog, unless the server was set to rely on the client
    P-->>S: Send
    S->>B: click Send, once
    S->>B: read the Device tab
    S-->>A: started, unconfirmed or not-sent
```

1. **The printer is free.** `preview` reads Bambu Studio's Device tab first. It refuses with `PRINTER_BUSY` while the printer is printing, preparing or paused, and when the tab shows no state it can read: it fails closed. A printer with no job shows N/A in place of a state; `preview` counts it idle only when the tab's accessibility tree shows it plainly: the progress panel says N/A for the job and the percentage and shows no stage, no pause or resume control is enabled, the stop control is there and disabled, and every heater's target is 0. Then it opens nothing and returns no token. `send` takes only a token from a preview that found the printer idle, finished, canceled or failed.
2. **A fresh preview.** A token is good for ten minutes and one click.
3. **The same dialog.** The Send print job dialog must still be open where it was. `send` reads it again and refuses with `MISMATCH` if anything differs from the preview: job, time, grams, printer, model, plate, or which AMS slot feeds which filament.
4. **What the caller expected.** `send` refuses when the dialog falls short of `expect`: job, printer, plate, time, grams, slots and materials. The MCP tool requires all seven, so the person sees the whole job in the client's prompt.
5. **No problem shown.** It refuses when the dialog shows a notice (busy, offline, error, mismatch, insufficient and the like) or Bambu Studio has disabled its Send button.
6. **A person confirms.** See [below](#a-person-confirms).
7. **One click.** The token is used up, and Send is clicked once. A second click could send a second job, so it never retries.
8. **A report.** It reads the Device tab and reports whether the job started: `started`, `unconfirmed` or `not-sent` ([Tools](tools.md#send)).

## A person confirms

### In Claude Code

`bambu_send` and `bambu_makerworld_download` carry `_meta["anthropic/requiresUserInteraction"]: true`. Claude Code's [documentation](https://code.claude.com/docs/en/mcp#require-approval-for-a-specific-tool) says what that does:

- Claude Code shows the tool's permission prompt on every call, even in `acceptEdits`, `auto` and `bypassPermissions` modes.
- It offers no "don't ask again" for it, and allow rules that match the tool don't skip the prompt.
- In `dontAsk` mode, or in a `claude -p` run with nobody to answer, the call is denied.
- On Remote Control, it withholds the one-tap approval and shows the full prompt.
- An application built on the Agent SDK receives the call in its `canUseTool` callback, and can approve it there. That application is then responsible for showing it to a person.

The prompt shows the call's arguments, `expect` among them: the job, printer, plate, time, grams, slots and materials. `send` refuses unless Bambu Studio's dialog matches them (step 4). For a download, `expect` is the model's title, designer and licence and the print profile, and `download` refuses unless the page shows exactly those.

### On the Mac

By default the server also asks in a native macOS dialog: "Send "plate" to Workshop X2D?", with the time, grams, filaments and plate, and "Only if the bed is clear." Cancel is the default button. With no answer in 120 seconds, it counts as no. A download asks the same way, naming the model, its designer, the print profile and the licence.

This dialog doesn't depend on the client. Keep it on for every client other than Claude Code, and whenever nobody may be at Claude Code to answer.

### Who can turn the Mac dialog off

Only a person, outside any tool call:

- **For the MCP server:** `BAMBU_STUDIO_MCP_CONFIRM=client`, or `BAMBU_STUDIO_MCP_ALLOW_UNCONFIRMED=1`, in the server's config. Use it only with Claude Code, whose prompt then is the confirmation ([Configuration](configuration.md#environment-variables)). The [workshop plugin](https://github.com/alexnodeland/workshop) sets it.
- **For the CLI:** `send --yes` or `download --yes`, typed by a person. Without it, the CLI asks in the Mac dialog.

This repository's Claude Code hook (`.claude/hooks/guard-send.sh`) refuses an agent's shell command that runs `send --yes` or `download --yes`, or names either variable. The workshop plugin has a hook of its own that does the same for `send` and the variables.

## Where the checks end

The checks cover what goes through this tool. They don't cover:

- **The bed.** Nothing here can tell whether the bed is clear, or whether the plate on it is the one the dialog names. That is the person's word, which is why the skills and the prompt ask for it.
- **The printer between preview and send.** `send` doesn't read the Device tab again before its click. It relies on the preview's reading, up to ten minutes old, and on Bambu Studio, which shows a notice or greys out Send when the printer can't take the job.
- **Reading the screen.** Fields are read by text recognition from screenshots. A misread that is the same in the preview and in the send passes the comparison. `expect` narrows it: `job`, `printer` and `plate` match as text the dialog contains, ignoring case, so a short or empty value matches more than it names; `duration` must be equal, ignoring spaces; `grams` within half a gram; `slots` and `materials` are compared as lists, in any order.
- **Everything else on the Mac.** An agent that can run any command on your Mac can drive Bambu Studio without this tool. Keep such commands behind your client's permission prompts.
- **Bambu Studio itself.** Once Send is clicked, the job goes out through Bambu Studio and Bambu Cloud, as it does when you click it.

A preview token is a file in `$TMPDIR/bambu-studio-mcp`. One written by hand gets no further than the checks that follow it: the dialog must be open where the token says, it is read again, and a person confirms.

## Reporting a problem

A way for a send to go ahead without one of these checks, or without a person, is a vulnerability. Report it privately, as [SECURITY.md](../SECURITY.md) describes.
