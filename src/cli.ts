import { resolve } from "node:path";
import { type ParseArgsConfig, parseArgs } from "node:util";
import { BsmError } from "./errors.js";
import { type ServerOptions, serveStdio } from "./mcp.js";
import { Studio, type StudioLike } from "./studio.js";
import type { Target } from "./types.js";
import { VERSION } from "./version.js";

export const ALLOW_UNCONFIRMED_ENV = "BAMBU_STUDIO_MCP_ALLOW_UNCONFIRMED";
/**
 * "client": the MCP client's own per-call prompt confirms a send (Claude Code's, for a tool marked
 * anthropic/requiresUserInteraction), so serve skips the Mac dialog. Set by a person, in the server's config.
 */
export const CONFIRM_ENV = "BAMBU_STUDIO_MCP_CONFIRM";

export const HELP = `bambu-studio-mcp ${VERSION}: drive Bambu Studio on this Mac (unofficial).

Usage: bambu-studio-mcp <command> [options]

  serve                     Run as an MCP server over stdio.
  doctor                    Versions, permissions, instances and warnings.
  instances                 Running Bambu Studio instances and their windows.
  open <file.3mf>           Open a project and wait for its window.
  slice                     Slice the plate (⌘R) and wait until it can be printed.
  status                    The printer's state from the Device tab.
  snapshot                  The printer camera's picture from the Device tab.
  camera [--frames <n>] [--seconds <s>]
                            Live frames from the printer's own camera stream on the LAN (ffmpeg),
                            spread over the seconds. Needs BAMBU_STUDIO_MCP_CAMERA_HOST, and the
                            access code in the Keychain (docs/configuration.md).
  preview [--slot <A3> ...]  Refuse while a print runs; else open the Send print job dialog,
                            read it, and print a token. With --slot (one per filament, in the
                            dialog's order), refuse and close it unless it maps those slots.
  slot-colour <slot>        The colour (and material) that makes Bambu Studio map a project
                            filament to this AMS slot, from the Device tab's swatch.
  send --token <t>          Send the previewed job, after asking in a native dialog.
       [--printer <name>] [--plate <name>] [--job <name>]
       [--duration <3h37m>] [--grams <176.1>]
       [--slot <A1> ...] [--material <PLA> ...]    what the dialog must show
       [--yes]                                      skip the native dialog
  cancel                    Close the Send print job dialog without sending.
  close                     Close a project's window, which ends its Bambu Studio instance.
  history [--query <words>] [--limit <n>]
                            Bambu Studio's Print History, from its Home tab: every print, searchable.
  find-project <job> [--plate <plate>] [--folder <dir> ...]
                            A print's project file, by its job name, from Bambu Studio's recent
                            projects and the folders. Reads files only; open the one you choose.
  makerworld                The MakerWorld model's page open in Bambu Studio's Home tab: title,
                            designer, licence, print profiles, description and first reviews.
  download --title <t> --designer <d> --profile <p> --licence <l>
                            Download that profile with the page's Download and Open button, and
                            open it, after asking in a native dialog; refuses unless the page
                            shows exactly these.
       [--yes]                                      skip the native dialog

  --pid <n> | --project <title>   which instance, when more than one is open.

Answers are JSON on stdout; screenshots are PNG paths in them. Errors are JSON on stderr,
exit 1 (2 for usage). Sending starts a real print: only with a clear bed.`;

export interface CliDeps {
  studio: StudioLike;
  out(text: string): void;
  err(text: string): void;
  serve(options: ServerOptions): Promise<unknown>;
  /** A person allowed unconfirmed sends in the environment (BAMBU_STUDIO_MCP_ALLOW_UNCONFIRMED=1). */
  envAllowsUnconfirmed: boolean;
}

const TARGET = { pid: { type: "string" }, project: { type: "string" } } as const;
const CAMERA = { frames: { type: "string" }, seconds: { type: "string" } } as const;
const HISTORY = { ...TARGET, query: { type: "string" }, limit: { type: "string" } } as const;
const PREVIEW = { ...TARGET, slot: { type: "string", multiple: true } } as const;
const DOWNLOAD = {
  ...TARGET,
  title: { type: "string" },
  designer: { type: "string" },
  profile: { type: "string" },
  licence: { type: "string" },
  yes: { type: "boolean" },
} as const;
const FIND_PROJECT = { plate: { type: "string" }, folder: { type: "string", multiple: true } } as const;
const SEND = {
  ...TARGET,
  token: { type: "string" },
  printer: { type: "string" },
  plate: { type: "string" },
  job: { type: "string" },
  duration: { type: "string" },
  grams: { type: "string" },
  slot: { type: "string", multiple: true },
  material: { type: "string", multiple: true },
  yes: { type: "boolean" },
} as const;

function usage(message: string): BsmError {
  return new BsmError("USAGE", message, "bambu-studio-mcp help");
}

function parse<O extends NonNullable<ParseArgsConfig["options"]>>(args: readonly string[], options: O) {
  try {
    return parseArgs({ args: [...args], options, allowPositionals: true, strict: true });
  } catch (e) {
    throw usage((e as Error).message);
  }
}

function toGrams(text: string): number {
  const grams = Number(text);
  if (text.trim() === "" || !Number.isFinite(grams)) throw usage(`--grams must be a number, not "${text}"`);
  return grams;
}

function toTarget(values: { pid?: string | undefined; project?: string | undefined }): Target {
  if (values.pid !== undefined && !/^\d+$/.test(values.pid))
    throw usage(`--pid must be a number, not "${values.pid}"`);
  return { pid: values.pid === undefined ? undefined : Number(values.pid), project: values.project };
}

export async function main(argv: readonly string[], deps: CliDeps): Promise<number> {
  const [command = "help", ...rest] = argv;
  const print = (value: unknown): number => {
    deps.out(JSON.stringify(value, null, 2));
    return 0;
  };
  try {
    switch (command) {
      case "help":
      case "--help":
      case "-h":
        deps.out(HELP);
        return 0;
      case "version":
      case "--version":
      case "-v":
        deps.out(VERSION);
        return 0;
      case "serve":
        await deps.serve({ confirm: !deps.envAllowsUnconfirmed });
        return 0;
      case "doctor":
        return print(await deps.studio.doctor());
      case "instances":
        return print(await deps.studio.instances());
      case "open": {
        const file = parse(rest, {}).positionals[0];
        if (file === undefined) throw usage("open needs the path of a .3mf");
        return print(await deps.studio.open(file));
      }
      case "slice":
      case "status":
      case "snapshot":
      case "cancel":
      case "close":
        return print(await deps.studio[command](toTarget(parse(rest, TARGET).values)));
      case "preview": {
        const { values } = parse(rest, PREVIEW);
        return print(await deps.studio.preview(toTarget(values), { slots: values.slot }));
      }
      case "slot-colour": {
        const { values, positionals } = parse(rest, TARGET);
        const slot = positionals[0];
        if (slot === undefined) throw usage('slot-colour needs a slot, such as "A3"');
        return print(await deps.studio.slotColour(slot, toTarget(values)));
      }
      case "camera": {
        const { values } = parse(rest, CAMERA);
        const number = (name: string, text: string | undefined) => {
          if (text === undefined) return undefined;
          const n = Number(text);
          if (text.trim() === "" || !Number.isFinite(n))
            throw usage(`--${name} must be a number, not "${text}"`);
          return n;
        };
        return print(
          await deps.studio.camera({
            frames: number("frames", values.frames),
            seconds: number("seconds", values.seconds),
          }),
        );
      }
      case "history": {
        const { values } = parse(rest, HISTORY);
        const limit = values.limit === undefined ? undefined : Number(values.limit);
        if (limit !== undefined && !(Number.isInteger(limit) && limit > 0)) {
          throw usage("history --limit needs a whole number above 0");
        }
        return print(await deps.studio.history(toTarget(values), { query: values.query, limit }));
      }
      case "find-project": {
        const { values, positionals } = parse(rest, FIND_PROJECT);
        const job = positionals.join(" ");
        if (job.trim() === "") throw usage("find-project needs the print's job name, from history");
        // Relative to where the command runs; "~" is left for the search to expand.
        const folders = values.folder?.map((f) => (f.startsWith("~") ? f : resolve(f)));
        return print(await deps.studio.findProject({ job, plate: values.plate, folders }));
      }
      case "makerworld": {
        const { values } = parse(rest, TARGET);
        return print(await deps.studio.makerWorld(toTarget(values)));
      }
      case "download": {
        const { values } = parse(rest, DOWNLOAD);
        const { title, designer, profile, licence } = values;
        if (title === undefined || designer === undefined || profile === undefined || licence === undefined) {
          throw usage("download needs --title, --designer, --profile and --licence, as makerworld read them");
        }
        return print(
          await deps.studio.download({
            ...toTarget(values),
            expect: { title, designer, profile, licence },
            confirm: values.yes !== true,
          }),
        );
      }
      case "send": {
        const { values } = parse(rest, SEND);
        if (values.token === undefined) throw usage("send needs --token, from preview");
        return print(
          await deps.studio.send({
            token: values.token,
            expect: {
              job: values.job,
              printer: values.printer,
              plate: values.plate,
              duration: values.duration,
              grams: values.grams === undefined ? undefined : toGrams(values.grams),
              slots: values.slot,
              materials: values.material,
            },
            confirm: values.yes !== true,
          }),
        );
      }
      default:
        throw usage(`unknown command "${command}"`);
    }
  } catch (e) {
    if (!(e instanceof BsmError)) throw e;
    deps.err(JSON.stringify(e.toJSON(), null, 2));
    return e.code === "USAGE" ? 2 : 1;
  }
}

/** The real thing: a Studio on this Mac, stdout and stderr, and stdio for the MCP server. */
export function defaultDeps(
  argv: readonly string[],
  env: Readonly<Record<string, string | undefined>> = process.env,
): CliDeps {
  const envAllowsUnconfirmed = env[ALLOW_UNCONFIRMED_ENV] === "1" || env[CONFIRM_ENV] === "client";
  const studio = Studio.create({ allowUnconfirmed: envAllowsUnconfirmed || argv.includes("--yes") });
  return {
    studio,
    out: (text) => process.stdout.write(`${text}\n`),
    err: (text) => process.stderr.write(`${text}\n`),
    serve: (options) => serveStdio(studio, options),
    envAllowsUnconfirmed,
  };
}
