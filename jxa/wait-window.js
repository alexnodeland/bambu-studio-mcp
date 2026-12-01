// argv: pid, window name, "appear" | "vanish", timeout in seconds.
// Waits for a window to open or close. Read-only.
function run(argv) {
  let proc = studioProcess(parseInt(argv[0], 10));
  let name = argv[1];
  let appear = argv[2] === "appear";
  let tries = Math.max(1, Math.round(parseFloat(argv[3]) * 4));
  for (let i = 0; i < tries; i++) {
    let w = findWindow(proc, name);
    if (appear && w) return emit({ done: true, window: windowInfo(w) });
    if (!appear && !w) return emit({ done: true, window: null });
    delay(0.25);
  }
  return emit({ done: false, windows: windowList(proc) });
}
