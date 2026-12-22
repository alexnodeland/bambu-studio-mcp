#!/usr/bin/env bash
# PreToolUse (Bash): an agent may not skip the person's confirmation of a print or a MakerWorld download. A plain `send` still
# runs, and asks the person at the Mac in a native dialog; `--yes` and the environment switch that turn
# that dialog off are for a person to type. Exit 2 sends the message back to Claude.
set -u
cmd="$(python3 -I -c 'import json, sys; print(json.load(sys.stdin).get("tool_input", {}).get("command", ""))')"
if printf '%s' "$cmd" | grep -Eq 'BAMBU_STUDIO_MCP_(ALLOW_UNCONFIRMED|CONFIRM)|(bambu-studio-mcp|bin\.(js|ts))[^|;&]*\b(send|download)\b[^|;&]*--yes'; then
  echo "Sending without the native confirmation is a person's choice, not an agent's: run send without --yes (the person at the Mac clicks Send), or ask them to run it." >&2
  exit 2
fi
exit 0
