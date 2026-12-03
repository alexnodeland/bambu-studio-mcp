# Getting started

This page sets bambu-studio-mcp up on a Mac, adds it to an MCP client, and walks through a first print, from an agent and from the shell.

## Requirements

- **macOS**, with **Bambu Studio** installed at `/Applications/BambuStudio.app`, signed in, and showing your printer on its Device tab.
- **Bambu Studio in English.** The tool finds what it reads by its English labels.
- **Node.js 20 or later**, for `npx`.
- **Two permissions** for the app that runs the tool: Accessibility and Screen & System Audio Recording ([step 2](#2-allow-the-app-that-runs-it)).
- The Mac awake, with Bambu Studio's window on a display that is on. The tool reads the screen.

It was tested on Bambu Studio 02.09.02.62 and macOS 27.2.1, with one Bambu Lab X2D. Other versions and printers may work: `doctor` warns when yours differ.

## 1. Check the Mac

```sh
npx -y bambu-studio-mcp doctor
```

`doctor` changes nothing. It answers with what it found:

```json
{
  "macos": "27.2.1",
  "studio": { "installed": true, "version": "02.09.02.62" },
  "permissions": { "accessibility": false, "screenRecording": false },
  "instances": [],
  "tested": {
    "studio": ["02.09.02.62"],
    "macos": ["27.2.1"],
    "printers": ["Bambu Lab X2D"]
  },
  "warnings": [
    "Accessibility is not allowed for this app: it cannot drive Bambu Studio.",
    "Screen Recording is not allowed for this app: it cannot read Bambu Studio."
  ]
}
```

The permissions it reports are those of the app you ran it from, here your terminal.

## 2. Allow the app that runs it

macOS gives these permissions to an app, not to a command. Allow the app that will run bambu-studio-mcp: your terminal for the CLI, or your MCP client (Claude Desktop, or the terminal you run Claude Code in) for the server.

In **System Settings > Privacy & Security**:

| Permission                          | Why                                                                                                                             |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| **Accessibility**                   | To list Bambu Studio's windows, read the text it holds in them, press its shortcut, click its buttons and close its send dialog |
| **Screen & System Audio Recording** | To take screenshots of Bambu Studio's window, which is how it reads the rest                                                    |

Quit and reopen the app after allowing it, then run `doctor` again from it. Its `warnings` should then name nothing but versions that differ from the tested ones.

## 3. Add it to your client

### Claude Code, with the fabrication plugin

The [fabrication](https://github.com/alexnodeland/fabrication) plugin marketplace bundles this server with skills for designing, slicing and printing parts, and a hook that stops an agent from skipping a confirmation. It is the easy path for Claude Code users:

```sh
claude plugin marketplace add alexnodeland/fabrication
claude plugin install fabrication@fabrication
```

Or, inside Claude Code, `/plugin marketplace add alexnodeland/fabrication`, then `/plugin install fabrication@fabrication`.

The plugin runs the server with `BAMBU_STUDIO_MCP_CONFIRM=client`, so Claude Code's own prompt is the confirmation for each send ([Safety](safety.md#a-person-confirms)).

### Claude Code, on its own

```sh
claude mcp add bambu-studio -- npx -y bambu-studio-mcp serve
```

This keeps the Mac dialog: each send asks in Claude Code, then on the Mac. To rely on Claude Code's prompt alone, add `--env BAMBU_STUDIO_MCP_CONFIRM=client` before the server's name ([Configuration](configuration.md#environment-variables)). Add `--scope user` to have it in every project.

### Claude Desktop

Claude Desktop's settings, under Developer, have Edit Config, which opens `~/Library/Application Support/Claude/claude_desktop_config.json`. Add the server, then quit and reopen Claude Desktop:

```json
{
  "mcpServers": {
    "bambu-studio": { "command": "npx", "args": ["-y", "bambu-studio-mcp", "serve"] }
  }
}
```

Leave the Mac dialog on here: it is the confirmation that doesn't depend on the client.

### Any MCP client

The server speaks MCP over stdio. Its command is `npx -y bambu-studio-mcp serve`, or `bambu-studio-mcp serve` once installed with `npm install --global bambu-studio-mcp`. Leave the Mac dialog on.

## 4. A first print, from an agent

Have a sliced project or a `.3mf` ready, say `~/prints/plate.3mf`, a clear bed, and the filament loaded. Then ask your agent to print it. A careful run goes like this:

1. **`bambu_doctor`**, to see the setup is right.
2. **`bambu_open`** with the file's absolute path: Bambu Studio opens the project in a window titled `plate`.
3. **`bambu_slice`**: the plate is sliced, and the agent gets a screenshot of the window.
4. **`bambu_preview`**: the printer is checked on the Device tab, the Send print job dialog opens, and the agent reads it back to you:

   ```json
   {
     "token": "48213-mx5dplwg",
     "pid": 48213,
     "dialog": {
       "job": "plate",
       "duration": "1h27m",
       "seconds": 5220,
       "grams": 56.5,
       "printer": "Workshop X2D",
       "model": "Bambu Lab X2D 0.4/0.4mm",
       "plate": "Textured PEI",
       "filaments": [{ "nozzle": "main", "material": "PLA", "slot": "A2" }],
       "notices": [],
       "messages": [],
       "send": { "x": 0.81, "y": 0.92, "w": 0.04, "h": 0.02 }
     },
     "image": "…/bambu-studio-mcp/5b1e0c9a-….png"
   }
   ```

   Check the printer, the plate, and which AMS slot feeds which filament. If anything is wrong, have the agent run **`bambu_cancel`**, fix it in Bambu Studio, and preview again. To be sure of a spool, have the agent pass `slots` (`["A3"]`): the preview then refuses unless the dialog maps the filament there. To get a spool mapped, give the project filament the colour **`bambu_slot_colour`** reads from that slot, and slice again.
5. **Your go.** Tell the agent to print, and that the bed is clear.
6. **`bambu_send`** with the token and `expect`, filled from the dialog. Claude Code shows you the call: check it and approve it. Unless the server relies on the client, the Mac then asks too, with Cancel as its default.
7. The tool clicks Send once, reads the Device tab, and answers `started`, `unconfirmed` or `not-sent` ([Tools](tools.md#send)).
8. **`bambu_status`** and **`bambu_snapshot`** let the agent, and you, watch the first layers.

If the printer is busy, step 4 stops with `PRINTER_BUSY` and nothing opens. [Errors](errors.md) covers each refusal.

## 5. The same, from the shell

```sh
npx bambu-studio-mcp open ~/prints/plate.3mf
npx bambu-studio-mcp slice
npx bambu-studio-mcp preview          # prints a token and the dialog's fields
npx bambu-studio-mcp send --token 48213-mx5dplwg \
  --printer "Workshop X2D" --plate "Textured PEI" --slot A2 --material PLA
npx bambu-studio-mcp status
npx bambu-studio-mcp snapshot         # prints the path of the camera's picture
```

`send` asks in the Mac dialog before it clicks. Each answer is JSON on stdout, with screenshots as PNG paths in it. With more than one project open, add `--pid` or `--project` ([Tools](tools.md#choosing-an-instance)).

## Next

- [Tools and commands](tools.md): every tool, what it reads and clicks, and its refusals.
- [Safety](safety.md): what an agent can and can't do.
- [Troubleshooting](troubleshooting.md): when something doesn't work.
