export {
  ACCESS_CODE_KEYCHAIN_ENV,
  ACCESS_CODE_SERVICE,
  CAMERA_HOST_ENV,
  CAMERA_PATH_ENV,
  CAMERA_PORT_ENV,
  type CameraFrame,
  type CameraRequest,
  type CameraResult,
  cameraConfig,
  grabFrames,
} from "./camera.js";
export { ALLOW_UNCONFIRMED_ENV, defaultDeps, HELP, main } from "./cli.js";
export { askToSend } from "./confirm.js";
export { BsmError, type ErrorCode } from "./errors.js";
export { createServer, type ServerOptions, serveStdio } from "./mcp.js";
export { JXA_DIR, Osa, type OsaLike } from "./osa.js";
export {
  clean,
  deriveState,
  diffDialogs,
  isReady,
  parseDevice,
  parseSendDialog,
  toSeconds,
  unmet,
} from "./parse.js";
export {
  findProjects,
  type MatchKind,
  PROJECT_DIRS_ENV,
  type ProjectCandidate,
  type ProjectMatches,
  type ProjectQuery,
} from "./projects.js";
export { ExecError, nodeRunner, type Runner } from "./runner.js";
export { isGreen, type Rgb, Screen, type ScreenLike } from "./screen.js";
export {
  DEFAULTS,
  type Doctor,
  type Preview,
  SEND_DIALOG,
  type SendRequest,
  type SendResult,
  Studio,
  type StudioLike,
  type StudioOptions,
  TESTED,
} from "./studio.js";
export type * from "./types.js";
export { VERSION } from "./version.js";
