import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { fromOsascript } from "./errors.js";
import { ExecError, type Runner } from "./runner.js";

/** jxa/ beside src/ and dist/ alike. */
export const JXA_DIR = fileURLToPath(new URL("../jxa/", import.meta.url));

export interface OsaLike {
  /** Run jxa/<name>.js (after jxa/prelude.js) with these arguments, and parse its JSON answer. */
  call<T>(name: string, args?: ReadonlyArray<string | number>, timeoutMs?: number): Promise<T>;
}

export class Osa implements OsaLike {
  private readonly sources = new Map<string, string>();

  constructor(
    private readonly runner: Runner,
    private readonly dir: string = JXA_DIR,
  ) {}

  private async source(name: string): Promise<string> {
    const cached = this.sources.get(name);
    if (cached !== undefined) return cached;
    const prelude = await this.runner.readText(join(this.dir, "prelude.js"));
    const body = await this.runner.readText(join(this.dir, `${name}.js`));
    const text = `${prelude}\n${body}`;
    this.sources.set(name, text);
    return text;
  }

  async call<T>(name: string, args: ReadonlyArray<string | number> = [], timeoutMs?: number): Promise<T> {
    const source = await this.source(name);
    let out: string;
    try {
      // Arguments go to the script's run(argv), never into its source.
      out = await this.runner.exec(
        "osascript",
        ["-l", "JavaScript", "-e", source, ...args.map(String)],
        timeoutMs,
      );
    } catch (e) {
      if (e instanceof ExecError) throw fromOsascript(e.failure.stderr);
      throw e;
    }
    return JSON.parse(out) as T;
  }
}
