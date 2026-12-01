import { createRequire } from "node:module";

/** The package's version, from package.json beside src/ and dist/ alike. */
export const VERSION: string = (createRequire(import.meta.url)("../package.json") as { version: string })
  .version;
