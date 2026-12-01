import { ExecError, type Runner } from "./runner.js";

/**
 * Ask the person at the Mac, in a native dialog whose default is Cancel. A tool argument can't stand
 * in for this: a model can pass any argument, so the question goes to the screen. It gives up, as a
 * no, after `timeoutS` seconds.
 */
export async function askToSend(runner: Runner, message: string, timeoutS = 120): Promise<boolean> {
  const script = [
    "on run argv",
    `display dialog (item 1 of argv) with title "bambu-studio-mcp" buttons {"Cancel", "Send"} default button "Cancel" cancel button "Cancel" with icon caution giving up after ${timeoutS}`,
    "end run",
  ];
  try {
    const out = await runner.exec(
      "osascript",
      [...script.flatMap((line) => ["-e", line]), message],
      (timeoutS + 10) * 1000,
    );
    return /button returned:Send/.test(out) && !/gave up:true/.test(out);
  } catch (e) {
    // -128 is "User canceled".
    if (e instanceof ExecError && /-128/.test(e.failure.stderr)) return false;
    throw e;
  }
}
