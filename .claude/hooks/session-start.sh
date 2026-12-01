#!/usr/bin/env bash
# SessionStart: the three rules that matter most here, and where the tree stands.
set -u
cd "$CLAUDE_PROJECT_DIR" || exit 0
cat <<'MSG'
bambu-studio-mcp: `make check` is the gate (100 % coverage). Never send a print to test anything:
`make live` is read-only, and a real send needs the person's go and a clear bed. Captures of a real
machine stay in local/ (gitignored); fixtures are recognized text with names replaced. See AGENTS.md.
MSG
git status --short --branch 2>/dev/null | head -10
exit 0
