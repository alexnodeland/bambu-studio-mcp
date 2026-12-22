import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, test } from "vitest";
import { BsmError } from "../src/errors.js";
import { createServer, type ServerOptions, serveStdio } from "../src/mcp.js";
import { FakeStudio } from "./fake-studio.js";

async function connect(studio: FakeStudio, options?: ServerOptions) {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const server = createServer(studio, options);
  await server.connect(serverSide);
  const client = new Client({ name: "test", version: "0" });
  await client.connect(clientSide);
  return client;
}

type Result = {
  content: Array<{ type: string; text?: string; data?: string; mimeType?: string }>;
  isError?: boolean;
};

describe("the MCP server", () => {
  test("offers every tool, and marks which only read and which send", async () => {
    const { tools } = await (await connect(new FakeStudio())).listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([
      "bambu_camera",
      "bambu_cancel",
      "bambu_close",
      "bambu_doctor",
      "bambu_find_project",
      "bambu_history",
      "bambu_instances",
      "bambu_makerworld",
      "bambu_makerworld_download",
      "bambu_open",
      "bambu_preview",
      "bambu_send",
      "bambu_slice",
      "bambu_slot_colour",
      "bambu_snapshot",
      "bambu_status",
    ]);
    const send = tools.find((t) => t.name === "bambu_send");
    expect(send?.annotations?.destructiveHint).toBe(true);
    // find_project reads files only: never Bambu Studio's window.
    for (const name of ["bambu_doctor", "bambu_instances", "bambu_find_project", "bambu_camera"]) {
      expect(tools.find((t) => t.name === name)?.annotations?.readOnlyHint).toBe(true);
    }
    // status, snapshot and slot_colour may click the Device tab (and the camera's play button): not read-only.
    for (const name of ["bambu_status", "bambu_snapshot", "bambu_slot_colour"]) {
      expect(tools.find((t) => t.name === name)?.annotations?.readOnlyHint).toBe(false);
    }
  });

  test("bambu_send and the MakerWorld download alone require the person's interaction in the client", async () => {
    const { tools } = await (await connect(new FakeStudio())).listTools();
    const flagged = tools
      .filter((t) => t._meta?.["anthropic/requiresUserInteraction"] === true)
      .map((t) => t.name);
    expect(flagged.sort()).toEqual(["bambu_makerworld_download", "bambu_send"]);
    const download = tools.find((t) => t.name === "bambu_makerworld_download");
    expect(download?.inputSchema.required).toEqual(["expect"]);
    const send = tools.find((t) => t.name === "bambu_send");
    expect(send?.inputSchema.required).toEqual(["token", "expect"]);
    expect(send?.description).toContain("native dialog");
    const quiet = await (await connect(new FakeStudio(), { confirm: false })).listTools();
    expect(quiet.tools.find((t) => t.name === "bambu_send")?.description).toContain("without the Mac dialog");
  });

  test.each([
    ["bambu_doctor", {}, "doctor", undefined, false],
    ["bambu_instances", {}, "instances", undefined, false],
    ["bambu_open", { file: "/p/a.3mf" }, "open", "/p/a.3mf", false],
    ["bambu_slice", { pid: 11 }, "slice", { pid: 11 }, true],
    ["bambu_status", { project: "plate" }, "status", { project: "plate" }, true],
    ["bambu_snapshot", {}, "snapshot", {}, true],
    [
      "bambu_preview",
      {},
      "preview",
      { target: { pid: undefined, project: undefined }, options: { slots: undefined } },
      true,
    ],
    [
      "bambu_preview",
      { pid: 11, slots: ["A3"] },
      "preview",
      { target: { pid: 11, project: undefined }, options: { slots: ["A3"] } },
      true,
    ],
    [
      "bambu_slot_colour",
      { slot: "A3" },
      "slotColour",
      { slot: "A3", target: { pid: undefined, project: undefined } },
      false,
    ],
    ["bambu_cancel", {}, "cancel", {}, false],
    ["bambu_camera", { frames: 2, seconds: 30 }, "camera", { frames: 2, seconds: 30 }, true],
    ["bambu_close", { pid: 11 }, "close", { pid: 11 }, false],
    [
      "bambu_history",
      { pid: 11, query: "bin", limit: 3 },
      "history",
      { target: { pid: 11, project: undefined }, query: { query: "bin", limit: 3 } },
      false,
    ],
    [
      "bambu_find_project",
      { job: "bins_1x2", plate: "Plate 2 - 1x2", folders: ["~/prints"] },
      "findProject",
      { job: "bins_1x2", plate: "Plate 2 - 1x2", folders: ["~/prints"] },
      false,
    ],
    ["bambu_find_project", { job: "bin" }, "findProject", { job: "bin" }, false],
    ["bambu_makerworld", { pid: 11 }, "makerWorld", { pid: 11 }, true],
    [
      "bambu_makerworld_download",
      { expect: { title: "Reel", designer: "ann", profile: "2.1", licence: "CC0" } },
      "download",
      {
        pid: undefined,
        project: undefined,
        expect: { title: "Reel", designer: "ann", profile: "2.1", licence: "CC0" },
        confirm: true,
      },
      true,
    ],
  ])("%s calls %s", async (tool, args, method, arg, image) => {
    const studio = new FakeStudio();
    const r = (await (await connect(studio)).callTool({ name: tool, arguments: args })) as Result;
    expect(studio.calls).toEqual([{ method, arg }]);
    expect(r.isError).toBeUndefined();
    expect(r.content[0]?.type).toBe("text");
    expect(r.content.some((c) => c.type === "image")).toBe(image);
  });

  const job = {
    job: "plate",
    printer: "Workshop X2D",
    plate: "Textured PEI",
    duration: "3h37m",
    grams: 176.1,
    slots: ["A1"],
    materials: ["PLA"],
  };

  test("bambu_send asks the person at the Mac unless the server was started otherwise", async () => {
    const studio = new FakeStudio();
    await (await connect(studio)).callTool({ name: "bambu_send", arguments: { token: "t", expect: job } });
    expect(studio.calls[0]?.arg).toEqual({ token: "t", expect: job, confirm: true });
    const quiet = new FakeStudio();
    await (await connect(quiet, { confirm: false })).callTool({
      name: "bambu_send",
      arguments: { token: "t", expect: job },
    });
    expect(quiet.calls[0]?.arg).toEqual({ token: "t", expect: job, confirm: false });
  });

  test("bambu_send needs the whole job spelled out, so the person's prompt shows it", async () => {
    const studio = new FakeStudio();
    const client = await connect(studio);
    for (const args of [{ token: "t" }, { token: "t", expect: { ...job, grams: undefined } }]) {
      const r = (await client.callTool({ name: "bambu_send", arguments: args })) as Result;
      expect(r.isError).toBe(true);
    }
    expect(studio.calls).toEqual([]);
  });

  test("bambu_camera sends every frame as a JPEG, and refuses frames it can't take", async () => {
    const studio = new FakeStudio();
    const client = await connect(studio);
    const r = (await client.callTool({ name: "bambu_camera", arguments: {} })) as Result;
    expect(r.content.filter((c) => c.type === "image").map((c) => c.mimeType)).toEqual([
      "image/jpeg",
      "image/jpeg",
    ]);
    for (const args of [{ frames: 11 }, { frames: 0 }, { seconds: 301 }]) {
      expect(((await client.callTool({ name: "bambu_camera", arguments: args })) as Result).isError).toBe(
        true,
      );
    }
    expect(studio.calls).toEqual([{ method: "camera", arg: { frames: undefined, seconds: undefined } }]);
  });

  test("answers an error as an error result, with its code", async () => {
    const studio = new FakeStudio();
    studio.failWith = new BsmError("NOT_READY", "busy", "wait");
    const r = (await (await connect(studio)).callTool({ name: "bambu_status", arguments: {} })) as Result;
    expect(r.isError).toBe(true);
    expect(JSON.parse(r.content[0]?.text ?? "")).toEqual({
      code: "NOT_READY",
      message: "busy",
      hint: "wait",
    });
    studio.failWith = new Error("boom");
    const u = (await (await connect(studio)).callTool({ name: "bambu_doctor", arguments: {} })) as Result;
    expect(JSON.parse(u.content[0]?.text ?? "")).toEqual({ code: "UNEXPECTED", message: "Error: boom" });
  });

  test("serves over any transport, and over stdio by default", async () => {
    const [, serverSide] = InMemoryTransport.createLinkedPair();
    const server = await serveStdio(new FakeStudio(), { confirm: true }, serverSide);
    expect(server.isConnected()).toBe(true);
    await server.close();
    const stdio = await serveStdio(new FakeStudio());
    expect(stdio.isConnected()).toBe(true);
    await stdio.close();
  });
});
