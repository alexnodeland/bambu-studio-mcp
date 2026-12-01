#!/usr/bin/env bash
# PostToolUse (Edit|Write|MultiEdit): format the file just edited, so formatting never reaches `make check`.
set -u
file="$(python3 -I -c 'import json, sys; print(json.load(sys.stdin).get("tool_input", {}).get("file_path", ""))')"
case "$file" in
  *.ts|*.js|*.mjs|*.json) cd "$CLAUDE_PROJECT_DIR" && bun x --bun --no-install biome check --write --no-errors-on-unmatched "$file" >/dev/null 2>&1 || true ;;
esac
exit 0
