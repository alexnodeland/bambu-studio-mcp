# bambu-studio-mcp documentation

bambu-studio-mcp drives Bambu Studio on macOS from a CLI or an MCP client: it opens, slices, previews and sends a plate, and reads the printer's status and camera. It works through Bambu Studio's own window, so the printer stays on Bambu Cloud. These pages are written for GitHub, and a site may be built from them later.

## Using it

| Page                                  | What's there                                                                                                                 |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| [Getting started](getting-started.md) | Requirements, macOS permissions, `doctor`, adding it to Claude Code, Claude Desktop or another MCP client, and a first print |
| [Tools and commands](tools.md)        | Every MCP tool and CLI command: what it takes and returns, what it reads and clicks, and when it refuses                     |
| [Safety](safety.md)                   | What an agent can and can't do, the checks before every send, and where they end                                             |
| [Configuration](configuration.md)     | The environment variables, choosing an instance, where files go, and the fixed timeouts                                      |
| [Errors](errors.md)                   | Every error code: what it means, its usual cause, and what to do                                                             |
| [Troubleshooting](troubleshooting.md) | Permissions, hidden windows, several projects, language, the camera, and projects sliced elsewhere                           |

## Inside it

| Page                            | What's there                                                                                                             |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| [How it works](how-it-works.md) | Why it works through the window; the JXA scripts, reading screenshots, colour, clicks; and how it's tested without a Mac |
| [Releasing](releasing.md)       | From Conventional Commits to a release pull request, a tag, and npm with provenance                                      |

## Elsewhere

- [README](../README.md): the overview and a quick start.
- [CONTRIBUTING.md](../CONTRIBUTING.md): setting up, the checks, the rules, and how a change lands.
- [SECURITY.md](../SECURITY.md): reporting a vulnerability.
- [CHANGELOG.md](../CHANGELOG.md): what changed in each release.
- [AGENTS.md](../AGENTS.md): the working rules for coding agents, and for people.
- [The README's images](assets/readme/README.md).
