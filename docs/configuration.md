# Configuration

There is little to configure, on purpose. Two environment variables decide who confirms a send in the MCP server, and the CLI has one flag for the same. A third says where `find-project` looks for project files, and a few set up `camera`, the printer's own camera stream. Everything else is fixed.

## Environment variables

The first two change only `bambu-studio-mcp serve`. Both do the same thing: the server sends without its own Mac dialog, and the MCP client's prompt is the confirmation. Set them in the server's config, where only a person edits them. No tool call can set them.

| Variable                             | Value that counts | Effect                                                                                                                                                                                                                          |
| ------------------------------------ | ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `BAMBU_STUDIO_MCP_CONFIRM`           | `client`          | `bambu_send` and `bambu_makerworld_download` don't open the Mac dialog. The person's approval in the client is the confirmation. Meant for Claude Code, which asks on every call to either ([Safety](safety.md#in-claude-code)) |
| `BAMBU_STUDIO_MCP_ALLOW_UNCONFIRMED` | `1`               | The same. Kept for configs that already use it                                                                                                                                                                                  |

Any other value, or none, leaves the Mac dialog on. `bambu_send`'s description tells the client which way the server was started.

Use `client` only where every call reaches a person: Claude Code, with someone at it. With any other client, leave both unset. The [workshop plugin](https://github.com/alexnodeland/workshop) sets `BAMBU_STUDIO_MCP_CONFIRM=client`, since it runs only in Claude Code.

The CLI ignores both. A CLI `send` asks in the Mac dialog unless a person passes `--yes`.

The third, for the CLI and the server alike:

| Variable                        | Value                                              | Effect                                                                                                                                                                                          |
| ------------------------------- | -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `BAMBU_STUDIO_MCP_PROJECT_DIRS` | Folders, separated by `:` (`~/prints:/Volumes/3d`) | Where `find-project` searches when it's given no `folders`. Unset, it searches the folders that hold Bambu Studio's recent projects and its last-opened folder ([Tools](tools.md#find-project)) |

Each folder must be an absolute path (`~` counts as your home folder) and must be there, or `find-project` refuses.

### The printer's camera

`camera` reads the printer's own camera stream on your network ([Tools](tools.md#camera)). It needs the printer's address in the environment, and its access code in the macOS Keychain. **The code itself is never in the environment, an argument or a file**: only the name of the Keychain item that holds it.

| Variable                                | Value                                                  | Effect                                                                   |
| --------------------------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------ |
| `BAMBU_STUDIO_MCP_CAMERA_HOST`          | The printer's IP address or host name (`192.168.1.50`) | Turns `camera` on. Unset, it refuses with `CAMERA_NOT_CONFIGURED`        |
| `BAMBU_STUDIO_MCP_ACCESS_CODE_KEYCHAIN` | A Keychain service name                                | Where the access code is stored. Default: `bambu-studio-mcp.access-code` |
| `BAMBU_STUDIO_MCP_CAMERA_PORT`          | A port                                                 | The stream's port. Default: `322`. `6000` (P1, A1) is refused            |
| `BAMBU_STUDIO_MCP_CAMERA_PATH`          | A path                                                 | The stream's path. Default: `/streaming/live/1`                          |

To set it up:

1. On the printer, turn on **LAN Only Liveview** (in its network or LAN settings), and note its IP address and **access code**, which its screen shows there.
2. Store the access code in your login Keychain. `security` asks for it, so it never sits on a command line or in your shell's history:

   ```sh
   security add-generic-password -s bambu-studio-mcp.access-code -a "$USER" -w
   ```

   To change it later, add `-U` to update the item. If the printer makes a new code, store the new one.
3. Install ffmpeg: `brew install ffmpeg`.
4. Set `BAMBU_STUDIO_MCP_CAMERA_HOST` where the server or the CLI runs, for example `claude mcp add --env BAMBU_STUDIO_MCP_CAMERA_HOST=192.168.1.50 …`.

The first time `camera` reads the item, macOS may ask whether `security` may use it: that is the Keychain's own prompt, for the person at the Mac. [Safety](safety.md#the-printers-camera-on-your-network) says what the code gives access to.

### In Claude Code

```sh
claude mcp add --env BAMBU_STUDIO_MCP_CONFIRM=client bambu-studio -- npx -y bambu-studio-mcp serve
```

### In a JSON config

```json
{
  "mcpServers": {
    "bambu-studio": {
      "command": "npx",
      "args": ["-y", "bambu-studio-mcp", "serve"],
      "env": { "BAMBU_STUDIO_MCP_CONFIRM": "client" }
    }
  }
}
```

To pin a version, name it in the arguments: `bambu-studio-mcp@0.3.0`.

## Choosing an instance

Bambu Studio runs one process per open project. With more than one open, name the one you mean:

|            | MCP                                         | CLI               |
| ---------- | ------------------------------------------- | ----------------- |
| By process | `pid`                                       | `--pid 48213`     |
| By project | `project`, the project window's exact title | `--project plate` |

`instances` lists both. A project's window title is its file's name less `.3mf`.

## Where files go

Screenshots and previews are kept in one folder: `bambu-studio-mcp` inside macOS's per-user temporary folder (`$TMPDIR`, as Node's `os.tmpdir()` reads it).

| File                   | What it is                                              | Removed                                                                                         |
| ---------------------- | ------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `<uuid>.png`           | A screenshot of Bambu Studio's window, or a crop of one | Never by the tool. The MCP server also sends each to the client                                 |
| `preview-<token>.json` | What `preview` read, for `send` to compare              | When it is sent, when it is found over ten minutes old, or when it didn't find the printer free |

The folder holds pictures of your window and camera. Delete it whenever nothing is running.

## Fixed values

These aren't settable from the CLI or the MCP server.

| What                                                                                                       | Value                                                                                      |
| ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Where Bambu Studio is                                                                                      | `/Applications/BambuStudio.app`                                                            |
| How long a preview stays good for `send`                                                                   | 10 minutes                                                                                 |
| How long `slice` waits for the plate                                                                       | 10 minutes, looking every 2 seconds                                                        |
| How long `open` waits for the project's window                                                             | 2 minutes                                                                                  |
| How long `preview` waits for the Send print job dialog                                                     | 15 seconds                                                                                 |
| How long `send` waits for the dialog to close after its click, and for a job it shows downloading to start | 90 seconds, looking every 2 seconds                                                        |
| How long the Mac dialog waits for an answer                                                                | 120 seconds, then it counts as no                                                          |
| How long bringing a window forward may take                                                                | 3 seconds                                                                                  |
| How deep `find-project` searches each folder                                                               | 4 levels                                                                                   |
| How long `find-project` may take to list the folders                                                       | 60 seconds                                                                                 |
| Where Bambu Studio keeps its recent projects                                                               | `~/Library/Application Support/BambuStudio/BambuStudio.conf`, read only                    |
| How long `camera` waits on the stream, and for one frame in all                                            | 5 seconds without data, 20 seconds per frame                                               |
| How long `camera`'s relay keeps a silent connection, and lasts in all                                      | 10 seconds, 30 seconds                                                                     |
| Which TLS `camera` uses                                                                                    | `/usr/bin/openssl`, macOS's LibreSSL ([How it works](how-it-works.md#the-printers-camera)) |
| How many frames `camera` takes, and over how long                                                          | Up to 10, over up to 300 seconds                                                           |

Code that uses the package as a library can pass some of them to `Studio.create()`: `sliceTimeoutMs`, `pollMs`, `previewTtlMs`, `stateDir` and `studioApp`. See `StudioOptions` in [`src/studio.ts`](../src/studio.ts).
