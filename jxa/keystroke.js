// argv: pid, window, key, modifiers (comma-separated: command,shift,option,control).
// Types one shortcut into Bambu Studio, and only when the process shows exactly the expected window
// and is frontmost.
function run(argv) {
  let proc = studioProcess(parseInt(argv[0], 10));
  expectOnly(proc, argv[1]);
  bringToFront(proc);
  let mods = (argv[3] || "")
    .split(",")
    .filter((m) => m)
    .map((m) => `${m} down`);
  SE.keystroke(argv[2], { using: mods });
  return emit({ ok: true });
}
