# Configuration

There is little to configure, on purpose. Two environment variables decide who confirms a send in the MCP server, and the CLI has one flag for the same. A third says where `find-project` looks for project files. Everything else is fixed.

## Environment variables

The first two change only `bambu-studio-mcp serve`. Both do the same thing: the server sends without its own Mac dialog, and the MCP client's prompt is the confirmation. Set them in the server's config, where only a person edits them. No tool call can set them.

| Variable                             | Value that counts | Effect                                                                                                                                                                                                  |
| ------------------------------------ | ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `BAMBU_STUDIO_MCP_CONFIRM`           | `client`          | `bambu_send` doesn't open the Mac dialog. The person's approval in the client is the confirmation. Meant for Claude Code, which asks on every call to `bambu_send` ([Safety](safety.md#in-claude-code)) |
| `BAMBU_STUDIO_MCP_ALLOW_UNCONFIRMED` | `1`               | The same. Kept for configs that already use it                                                                                                                                                          |

Any other value, or none, leaves the Mac dialog on. `bambu_send`'s description tells the client which way the server was started.

Use `client` only where every call reaches a person: Claude Code, with someone at it. With any other client, leave both unset. The [fabrication plugin](https://github.com/alexnodeland/fabrication) sets `BAMBU_STUDIO_MCP_CONFIRM=client`, since it runs only in Claude Code.

The CLI ignores both. A CLI `send` asks in the Mac dialog unless a person passes `--yes`.

The third, for the CLI and the server alike:

| Variable                        | Value                                              | Effect                                                                                                                                                                                          |
| ------------------------------- | -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `BAMBU_STUDIO_MCP_PROJECT_DIRS` | Folders, separated by `:` (`~/prints:/Volumes/3d`) | Where `find-project` searches when it's given no `folders`. Unset, it searches the folders that hold Bambu Studio's recent projects and its last-opened folder ([Tools](tools.md#find-project)) |

Each folder must be an absolute path (`~` counts as your home folder) and must be there, or `find-project` refuses.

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

| What                                                                                                       | Value                                                                   |
| ---------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| Where Bambu Studio is                                                                                      | `/Applications/BambuStudio.app`                                         |
| How long a preview stays good for `send`                                                                   | 10 minutes                                                              |
| How long `slice` waits for the plate                                                                       | 10 minutes, looking every 2 seconds                                     |
| How long `open` waits for the project's window                                                             | 2 minutes                                                               |
| How long `preview` waits for the Send print job dialog                                                     | 15 seconds                                                              |
| How long `send` waits for the dialog to close after its click, and for a job it shows downloading to start | 90 seconds, looking every 2 seconds                                     |
| How long the Mac dialog waits for an answer                                                                | 120 seconds, then it counts as no                                       |
| How long bringing a window forward may take                                                                | 3 seconds                                                               |
| How deep `find-project` searches each folder                                                               | 4 levels                                                                |
| How long `find-project` may take to list the folders                                                       | 60 seconds                                                              |
| Where Bambu Studio keeps its recent projects                                                               | `~/Library/Application Support/BambuStudio/BambuStudio.conf`, read only |

Code that uses the package as a library can pass some of them to `Studio.create()`: `sliceTimeoutMs`, `pollMs`, `previewTtlMs`, `stateDir` and `studioApp`. See `StudioOptions` in [`src/studio.ts`](../src/studio.ts).
