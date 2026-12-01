// Every Bambu Studio process, with its windows. Read-only.
function run() {
  return emit(
    studioPids().map((pid) => {
      let p = studioProcess(pid);
      return { pid: pid, frontmost: p.frontmost(), windows: windowList(p) };
    }),
  );
}
