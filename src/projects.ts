import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { BsmError } from "./errors.js";
import { ExecError, type Runner } from "./runner.js";

/**
 * Finding a print's project file on this Mac, so a print from the history can be opened again and sliced, previewed
 * and sent the usual way. Only files are read: Bambu Studio's settings file, folder listings and file times. Bambu
 * Studio's window and the printer, whose storage has Delete and Print buttons, are never touched.
 */

/** Folders to search when the caller names none, separated by ":" like PATH. Set by a person, in the environment. */
export const PROJECT_DIRS_ENV = "BAMBU_STUDIO_MCP_PROJECT_DIRS";
/** How many levels below each folder the search looks. */
const SEARCH_DEPTH = 4;
const FIND_TIMEOUT_MS = 60_000;

/**
 * How a file's name matched the job: `exact`, the same text; `name`, the same words, ignoring case and what is
 * between them ("Desk Clip" and "desk_clip", or "Desk+Clip" as a download names it); `suffix`, the same words once a
 * trailing count ("-x2") or plate ("_plate_2", or the plate's own name) is taken off either.
 */
export type MatchKind = "exact" | "name" | "suffix";

export interface ProjectQuery {
  /** The print's job name: its title in the history. */
  job: string;
  /** Its plate as the history shows it, "Plate 2 - 1x2": a job named after its plate's name still finds its project. */
  plate?: string | undefined;
  /** Absolute folders to search, instead of the defaults. */
  folders?: string[] | undefined;
}

export interface ProjectCandidate {
  file: string;
  match: MatchKind;
  /** When the file last changed, ISO 8601. */
  modified: string;
  /** Listed in Bambu Studio's recent projects. */
  recent: boolean;
}

export interface ProjectMatches {
  job: string;
  /** Best match first, then newest first. More than one is for the caller to choose between. */
  candidates: ProjectCandidate[];
  /** Recent projects that match but are no longer on disk. */
  missing: string[];
  searched: {
    /** Bambu Studio's settings file, whose recent projects were read; null when it couldn't be read. */
    recent: string | null;
    folders: string[];
  };
}

/** What BambuStudio.conf (JSON) says about projects: its recent projects, newest first, and its last-opened folder. */
export function parseConf(text: string): { recent: string[]; lastFolder: string | null } | null {
  let conf: unknown;
  try {
    // On Windows, Bambu Studio ends the file with a "# MD5 checksum" line after the JSON.
    conf = JSON.parse(text.replace(/(?:\n#[^\n]*)+\s*$/, ""));
  } catch {
    return null;
  }
  const section = (key: string): Record<string, unknown> => {
    const value = (conf as Record<string, unknown> | null)?.[key];
    return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
  };
  // "001" is the newest: Bambu Studio writes its file history in order, most recent first.
  const recent = Object.entries(section("recent_projects"))
    .filter((e): e is [string, string] => /^\d+$/.test(e[0]) && typeof e[1] === "string" && e[1] !== "")
    .sort(([a], [b]) => Number(a) - Number(b))
    .map(([, path]) => path);
  const last = section("recent")["last_opened_folder"];
  return { recent, lastFolder: typeof last === "string" && last !== "" ? last : null };
}

/** A project file: a .3mf, but not a sliced plate exported as .gcode.3mf, which has no project to slice. */
function isProject(file: string): boolean {
  return /\.3mf$/i.test(file) && !/\.gcode\.3mf$/i.test(file);
}

/** A name's words: its letters and digits, lowercased ("PCIE+Holder+-+Improved" → pcie, holder, improved). */
function words(name: string): string[] {
  return name
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w !== "");
}

function same(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((w, i) => w === b[i]);
}

/** The words of a plate's own name: "Plate 2 - 1x2" → 1x2; "Plate 1" → none. */
function plateName(plate: string | undefined): string[] {
  return words((plate ?? "").replace(/^\s*plate\s+\d+\s*(?:-\s*)?/i, ""));
}

/**
 * The words less what a job or a file adds at the end: a count ("x2"), a plate ("plate 3", "plate3") or the plate's
 * own name, as often as they end in one. Only whole trailing words, so "3x1x3u" stays; never all of them.
 */
function core(name: readonly string[], plate: readonly string[]): string[] {
  const out = [...name];
  for (;;) {
    const n = out.length;
    const last = out[n - 1] as string;
    let cut = 0;
    if (/^(?:x|plate)\d+$/.test(last)) cut = 1;
    else if (out[n - 2] === "plate" && /^\d+$/.test(last)) cut = 2;
    else if (plate.length > 0 && same(out.slice(n - plate.length), plate)) cut = plate.length;
    if (cut === 0 || cut >= n) return out;
    out.splice(n - cut);
  }
}

/** How a project file's name matches a print's job name, or null. */
export function matchKind(job: string, file: string, plate?: string): MatchKind | null {
  const name = basename(file).replace(/\.3mf$/i, "");
  if (name === job) return "exact";
  const a = words(job);
  const b = words(name);
  if (a.length === 0 || b.length === 0) return null;
  if (same(a, b)) return "name";
  const p = plateName(plate);
  return same(core(a, p), core(b, p)) ? "suffix" : null;
}

const RANK: Record<MatchKind, number> = { exact: 0, name: 1, suffix: 2 };

/** The folders a caller or the environment named: "~" expanded, absolute, there. */
function namedFolders(runner: Runner, list: readonly string[], home: string): string[] {
  return list
    .map((f) => f.trim())
    .filter((f) => f !== "")
    .map((f) => (f === "~" ? home : f.startsWith("~/") ? join(home, f.slice(2)) : f))
    .map((f) => {
      if (!isAbsolute(f)) {
        throw new BsmError(
          "USAGE",
          `folders must be absolute paths, not "${f}"`,
          "Pass /Users/…/prints or ~/prints.",
        );
      }
      const folder = resolve(f);
      if (!runner.exists(folder)) throw new BsmError("NOT_FOUND", `no such folder: ${folder}`);
      return folder;
    });
}

/** Each folder once, less those inside another: one search covers them. */
function outermost(folders: readonly string[]): string[] {
  const unique = [...new Set(folders)];
  return unique.filter((f) => !unique.some((g) => g !== f && f.startsWith(join(g, "/"))));
}

/** Every .3mf below the folders, up to SEARCH_DEPTH levels, less hidden folders and node_modules. */
async function scan(runner: Runner, folders: readonly string[]): Promise<string[]> {
  if (folders.length === 0) return [];
  // The folders are absolute, so none reads as an option. The job's name is never part of the command: names
  // carry "+", "." and spaces, so every .3mf is listed and matched here.
  const args = [
    ...folders,
    "-mindepth",
    "1",
    "-maxdepth",
    String(SEARCH_DEPTH),
    "(",
    "-name",
    ".*",
    "-o",
    "-name",
    "node_modules",
    ")",
    "-prune",
    "-o",
    "-type",
    "f",
    "-iname",
    "*.3mf",
    "-print",
  ];
  let out: string;
  try {
    out = await runner.exec("find", args, FIND_TIMEOUT_MS);
  } catch (e) {
    // A folder it may not read ("Permission denied") makes find fail after listing everything else.
    if (!(e instanceof ExecError)) throw e;
    out = e.failure.stdout;
  }
  return out.split("\n").filter((line) => line !== "");
}

/** When a file last changed, in ms; null when it can't be read (it went away). */
async function modified(runner: Runner, file: string): Promise<number | null> {
  try {
    const seconds = Number((await runner.exec("stat", ["-f", "%m", file])).trim());
    return Number.isFinite(seconds) ? seconds * 1000 : null;
  } catch {
    return null;
  }
}

/**
 * The project files that may be a print's, from Bambu Studio's recent projects and a search of folders: the ones
 * given, else those in BAMBU_STUDIO_MCP_PROJECT_DIRS, else the folders of the recent projects and Bambu Studio's
 * last-opened folder. Every candidate is returned; none is picked. None is a NOT_FOUND that says where it looked.
 */
export async function findProjects(runner: Runner, query: ProjectQuery): Promise<ProjectMatches> {
  const job = query.job.trim().replace(/\.(?:gcode\.)?3mf$|\.gcode$/i, "");
  if (job === "") {
    throw new BsmError(
      "USAGE",
      "finding a project needs the print's job name",
      "Take it from history: its title.",
    );
  }
  const home = runner.env("HOME") ?? homedir();
  const confPath = join(home, "Library", "Application Support", "BambuStudio", "BambuStudio.conf");
  let conf: ReturnType<typeof parseConf> = null;
  try {
    conf = parseConf(await runner.readText(confPath));
  } catch {
    conf = null;
  }
  const recent = conf?.recent ?? [];

  const env = (runner.env(PROJECT_DIRS_ENV) ?? "").split(":");
  const named = [query.folders ?? [], env].find((list) => list.some((f) => f.trim() !== ""));
  const folders = outermost(
    named !== undefined
      ? namedFolders(runner, named, home)
      : [...recent.map((f) => dirname(f)), conf?.lastFolder ?? ""]
          .filter((f) => isAbsolute(f) && f !== "/" && resolve(f) !== resolve(home) && runner.exists(f))
          .map((f) => resolve(f)),
  );

  const files = new Map<string, boolean>();
  const missing: string[] = [];
  for (const file of recent.filter(isProject)) {
    if (matchKind(job, file, query.plate) === null) continue;
    if (runner.exists(file)) files.set(file, true);
    else missing.push(file);
  }
  for (const file of (await scan(runner, folders)).filter(isProject)) {
    if (!files.has(file)) files.set(file, false);
  }

  const found: Array<ProjectCandidate & { at: number }> = [];
  for (const [file, isRecent] of files) {
    const match = matchKind(job, file, query.plate);
    if (match === null) continue;
    const at = await modified(runner, file);
    if (at === null) continue;
    found.push({ file, match, modified: new Date(at).toISOString(), recent: isRecent, at });
  }
  found.sort((a, b) => RANK[a.match] - RANK[b.match] || b.at - a.at || a.file.localeCompare(b.file));

  if (found.length === 0) {
    const where = [
      conf === null
        ? `Bambu Studio's recent projects (${confPath} couldn't be read)`
        : `Bambu Studio's ${recent.length} recent projects (${confPath})`,
      folders.length === 0 ? "no folders" : `${folders.join(", ")}, ${SEARCH_DEPTH} levels down`,
    ].join(" and in ");
    const gone =
      missing.length > 0 ? `. The recent projects list ${missing.join(", ")}, no longer on disk` : "";
    throw new BsmError(
      "NOT_FOUND",
      `no project file matches "${job}": looked in ${where}${gone}`,
      `Pass the folders to search (folders), or set ${PROJECT_DIRS_ENV}. A MakerWorld print may have no project on this Mac: download the model again.`,
    );
  }
  return {
    job,
    candidates: found.map(({ at: _, ...c }) => c),
    missing,
    searched: { recent: conf === null ? null : confPath, folders },
  };
}
