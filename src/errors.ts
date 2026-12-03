export type ErrorCode =
  // Raised inside the JXA scripts (as "BSM_<CODE>: message").
  | "NO_PROCESS"
  | "WINDOWS"
  | "FOCUS"
  | "MOVED"
  | "OUTSIDE"
  | "OCR"
  | "IMAGE"
  // Raised here.
  | "PERMISSION_ACCESSIBILITY"
  | "PERMISSION_SCREEN"
  | "OSASCRIPT"
  | "EXEC"
  | "NO_INSTANCE"
  | "AMBIGUOUS"
  | "NOT_FOUND"
  | "TIMEOUT"
  | "NOT_READY"
  | "PRINTER_BUSY"
  | "HIDDEN"
  | "MISMATCH"
  | "STALE"
  | "DECLINED"
  | "DIALOG"
  | "USAGE"
  // The printer's own camera stream (src/camera.ts).
  | "CAMERA_NOT_CONFIGURED"
  | "CAMERA_NO_ACCESS_CODE"
  | "CAMERA_UNSUPPORTED"
  | "CAMERA_UNREACHABLE"
  | "CAMERA_AUTH"
  | "CAMERA_NO_FFMPEG"
  | "CAMERA_NO_LIBRESSL"
  | "CAMERA_FAILED";

const SCRIPT_CODES: ReadonlySet<string> = new Set([
  "NO_PROCESS",
  "WINDOWS",
  "FOCUS",
  "MOVED",
  "OUTSIDE",
  "OCR",
  "IMAGE",
]);

export class BsmError extends Error {
  override readonly name = "BsmError";

  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly hint?: string,
  ) {
    super(message);
  }

  toJSON(): { code: ErrorCode; message: string; hint?: string } {
    return this.hint === undefined
      ? { code: this.code, message: this.message }
      : { code: this.code, message: this.message, hint: this.hint };
  }
}

const ACCESSIBILITY_HINT =
  "System Settings > Privacy & Security > Accessibility: allow the app that runs this tool (your terminal, or your MCP client).";

/** Turn osascript's stderr into a BsmError: the scripts' own codes, missing permissions, or the first line as is. */
export function fromOsascript(stderr: string): BsmError {
  const m = /BSM_([A-Z_]+): ([^\n(]*)/.exec(stderr);
  if (m !== null && SCRIPT_CODES.has(m[1] as string)) {
    return new BsmError(m[1] as ErrorCode, (m[2] as string).trim());
  }
  if (/-1719|-25211|-1743|assistive access|not allowed to send keystrokes|not authorized/i.test(stderr)) {
    return new BsmError(
      "PERMISSION_ACCESSIBILITY",
      "macOS has not allowed this app to control other apps",
      ACCESSIBILITY_HINT,
    );
  }
  const [first] = stderr.trim().split("\n") as [string];
  return new BsmError("OSASCRIPT", first === "" ? "osascript failed" : first);
}
