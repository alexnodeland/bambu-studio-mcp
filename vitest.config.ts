import { defineConfig } from "vitest/config";

// The gate is 100 % of src/, every line, branch, function and statement. Everything that touches macOS
// goes through the Runner (src/runner.ts), so the tests swap it for a fake and nothing here needs a Mac.
// The JXA scripts in jxa/ run inside osascript, out of Node's reach: `make live` exercises them,
// read-only, against a real Bambu Studio.
export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      // The two-line process entry: `make smoke` runs it, built.
      exclude: ["src/bin.ts"],
      reporter: ["text", "lcov", "json-summary"],
      thresholds: {
        lines: 100,
        branches: 100,
        functions: 100,
        statements: 100,
      },
    },
  },
});
