---

name: check
description: Run the right verification for a change in bambu-studio-mcp, from one test file to the full gate. Use before committing, or when asked to verify a change.
---

# Check a change

1. `make fmt`: Biome fixes what it can.
2. While iterating, run what the change reaches: `bun x vitest run test/<area>.test.ts`.
3. Before committing, run `make check`: lint, strict types, 100 % coverage, knip, build and the MCP smoke test.
   - Coverage below 100 % fails it. Cover the new branch through the fakes in `test/helpers.ts`.
   - Don't exclude code from coverage.
4. If `jxa/` changed, run `make jxa` (osacompile) on a Mac.
5. If the Studio flow changed, run `make live` (read-only) on a Mac with Bambu Studio open.
