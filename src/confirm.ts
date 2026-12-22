import { ExecError, type Runner } from "./runner.js";

/**
 * Ask the person at the Mac, in a native dialog whose default is Cancel. A tool argument can't stand
 * in for this: a model can pass any argument, so the question goes to the screen. It gives up, as a
 * no, after `timeoutS` seconds.
 */
export async function askToSend(runner: Runner, message: string, timeoutS = 120): Promise<boolean> {
  return (await askTo(runner, message, "Send", timeoutS)) === "yes";
}

/** What the person did with the question: pressed its button, said no, or let it give up unanswered. */
export type Answer = "yes" | "no" | "unanswered";

/** The same question with its own button, "Send" or "Download": the label is this code's, never an argument's. */
export async function askTo(
  runner: Runner,
  message: string,
  button: "Send" | "Download",
  timeoutS = 120,
): Promise<Answer> {
  const script = [
    "on run argv",
    `display dialog (item 1 of argv) with title "bambu-studio-mcp" buttons {"Cancel", "${button}"} default button "Cancel" cancel button "Cancel" with icon caution giving up after ${timeoutS}`,
    "end run",
  ];
  try {
    const out = await runner.exec(
      "osascript",
      [...script.flatMap((line) => ["-e", line]), message],
      (timeoutS + 10) * 1000,
    );
    if (/gave up:true/.test(out)) return "unanswered";
    return out.includes(`button returned:${button}`) ? "yes" : "no";
  } catch (e) {
    // -128 is "User canceled".
    if (e instanceof ExecError && /-128/.test(e.failure.stderr)) return "no";
    throw e;
  }
}
