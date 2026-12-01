#!/usr/bin/env node
// The process entry, and the only file the coverage gate leaves out: it is these two lines, and
// `make smoke` runs the built binary.
import { defaultDeps, main } from "./cli.js";

process.exitCode = await main(process.argv.slice(2), defaultDeps(process.argv.slice(2)));
