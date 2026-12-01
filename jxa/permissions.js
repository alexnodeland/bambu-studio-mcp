// What this host app (the terminal, or the MCP client) is allowed: Accessibility, to read and drive
// windows, and Screen Recording, to read the custom-drawn parts of Bambu Studio. Read-only.
function run() {
  let accessibility = true;
  try {
    SE.processes.name();
  } catch (e) {
    accessibility = false;
  }
  return emit({ accessibility: accessibility, screenRecording: $.CGPreflightScreenCaptureAccess() === true });
}
