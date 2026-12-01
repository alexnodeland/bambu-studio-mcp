# Security

## What this can do

It controls Bambu Studio on your Mac: it presses keys, clicks inside Bambu Studio's windows, and takes
screenshots of them. To do that, the app that runs it needs macOS Accessibility and Screen Recording.

It makes no network connections of its own and keeps no credentials. Print jobs leave through Bambu
Studio, which you are signed in to. Screenshots go to a temporary folder
(`$TMPDIR/bambu-studio-mcp`), and as an MCP server it returns them to your client.

## What stops a wrong print

Sending is the one action that reaches the physical world. It needs all of these:

- a fresh preview;
- the dialog unchanged since that preview;
- what the caller expected;
- no warning in the dialog, and Send enabled;
- a person clicking Send in a native macOS dialog.

That dialog can only be turned off by a person, through the CLI's `--yes` or the server's environment,
never by an MCP tool call.

## Reporting

Please report vulnerabilities privately through GitHub's "Report a vulnerability" (Security tab), not in
an issue.
