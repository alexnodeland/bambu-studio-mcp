import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

export interface ExecFailure {
  code: number | string | null;
  stdout: string;
  stderr: string;
}

export class ExecError extends Error {
  override readonly name = "ExecError";

  constructor(
    readonly cmd: string,
    readonly failure: ExecFailure,
  ) {
    const detail = failure.stderr.trim();
    super(`${cmd} failed: ${detail === "" ? String(failure.code) : detail}`);
  }
}

/**
 * Everything this tool does to the machine goes through here: running a program, files, the clock.
 * The tests replace it, which is how every line of src/ is covered without a Mac or a printer.
 */
export interface Runner {
  /** Run a program with arguments (never through a shell) and return its stdout. */
  exec(cmd: string, args: readonly string[], timeoutMs?: number): Promise<string>;
  readText(path: string): Promise<string>;
  readBytes(path: string): Promise<Uint8Array>;
  writeText(path: string, text: string): Promise<void>;
  remove(path: string): Promise<void>;
  exists(path: string): boolean;
  /** A new path in this tool's temporary directory, which exists by the time it is returned. */
  tempFile(ext: string): string;
  sleep(ms: number): Promise<void>;
  now(): number;
  env(name: string): string | undefined;
}

export function defaultStateDir(): string {
  return join(tmpdir(), "bambu-studio-mcp");
}

export function nodeRunner(dir: string = defaultStateDir()): Runner {
  return {
    exec: (cmd, args, timeoutMs = 120_000) =>
      new Promise((resolve, reject) => {
        execFile(
          cmd,
          [...args],
          { timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024, encoding: "utf8" },
          (err, stdout, stderr) => {
            if (err === null) {
              resolve(stdout);
              return;
            }
            const code = (err as { code?: number | string }).code ?? null;
            reject(new ExecError(cmd, { code, stdout, stderr }));
          },
        );
      }),
    readText: (path) => readFile(path, "utf8"),
    readBytes: async (path) => new Uint8Array(await readFile(path)),
    writeText: async (path, text) => {
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, text);
    },
    remove: (path) => rm(path, { force: true }),
    exists: (path) => existsSync(path),
    tempFile: (ext) => {
      mkdirSync(dir, { recursive: true });
      return join(dir, `${randomUUID()}${ext}`);
    },
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    now: () => Date.now(),
    env: (name) => process.env[name],
  };
}
