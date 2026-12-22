import { homedir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import type { Rgb } from "../src/screen.js";
import { Studio, type StudioOptions } from "../src/studio.js";
import type { Instance, WebArea, WebItem } from "../src/types.js";
import { FakeOsa, FakeRunner, FakeScreen, GREEN, GREY, instance, PROJECT } from "./helpers.js";

// An invented model's page in an invented window (helpers' PROJECT), laid out as Bambu Studio shows MakerWorld's:
// the menu down the left, the page beside it running on below the window, the profile cards on the right.
const X = PROJECT.x;
const Y = PROJECT.y;
const text = (t: string, x = X + 400, y = Y + 300, w = 180, h = 20): WebItem => ({
  role: "text",
  t,
  x,
  y,
  w,
  h,
});
const button = (t: string, x: number, y: number, w = 200, h = 44): WebItem => ({
  role: "button",
  t,
  x,
  y,
  w,
  h,
});
const onlineModels = text("Online Models", X + 50, Y + 250, 120, 20);
const menu = (items: WebItem[] = [text("Library", X + 50, Y + 174), onlineModels]): WebArea => ({
  name: "homepage",
  x: X,
  y: Y + 68,
  w: 224,
  h: 1222,
  items,
});
const mw = (items: WebItem[]): WebArea => ({
  name: "MakerWorld: Download Free 3D Models",
  x: X + 224,
  y: Y + 68,
  w: 1642,
  h: 2700,
  items,
});
const DOWNLOAD = button("Download and Open", X + 1400, Y + 1200);
const card = (name: string, y: number): WebItem[] => [
  text(name, X + 1200, y),
  text("6.2 h", X + 1200, y + 24),
  text("2 Plates", X + 1260, y + 24),
];
const model = (
  o: { title?: string; licence?: string | null; cards?: WebItem[]; download?: WebItem[] } = {},
) => [
  text(o.title ?? "Cable Reel"),
  text("maker_ann"),
  button("Follow", X + 600, Y + 300, 80, 30),
  text("Print Files (2)", X + 1190, Y + 250),
  ...(o.cards ?? [...card("Two halves", Y + 300), ...card("Quick", Y + 400)]),
  text("License"),
  ...(o.licence === null
    ? []
    : [text(`This user content is licensed under a ${o.licence ?? "Standard Digital File License"}.`)]),
  ...(o.download ?? [DOWNLOAD]),
];
const EXPECT = {
  title: "Cable Reel",
  designer: "maker_ann",
  profile: "Two halves",
  licence: "Standard Digital File License",
};

const EDGE_GREEN: Rgb = [74, 123, 60];
const EDGE_GREY: Rgb = [74, 74, 74];
/** The edge samples: five a card, green for the selected cards (by their place among those in view). */
const edges =
  (...selected: number[]) =>
  (boxes: readonly unknown[]): Rgb[] =>
    boxes.map((_, i) => (selected.includes(Math.floor(i / 5)) ? EDGE_GREEN : EDGE_GREY));

const RETITLED = { ...PROJECT, name: "Cable Reel" };
const CONF = "/home/someone/Library/Application Support/BambuStudio/BambuStudio.conf";

interface Setup {
  /** web-text's answers in turn, the last repeating. */
  pages: WebArea[][];
  /** The instance's windows on each look after the download click, the last repeating. */
  after?: Array<Instance["windows"]>;
  /** The download folder's project files before and after the click; an Error for a folder find can't read. */
  before?: string[] | Error;
  landed?: string[];
  answer?: string | Error;
  options?: Partial<StudioOptions>;
  home?: string | undefined;
}

function setup(s: Setup) {
  let page = 0;
  let look = 0;
  let downloaded = false;
  const after = s.after ?? [[RETITLED]];
  const osa = new FakeOsa({
    instances: () => [
      downloaded
        ? { pid: 11, frontmost: true, windows: after[Math.min(look++, after.length - 1)] }
        : instance(11, PROJECT),
    ],
    reveal: { raised: false, shown: true },
    "web-text": () => ({ areas: s.pages[Math.min(page++, s.pages.length - 1)] }),
    click: (args: ReadonlyArray<string | number>) => {
      if (args[6] === DOWNLOAD.x + DOWNLOAD.w / 2 && args[7] === DOWNLOAD.y + DOWNLOAD.h / 2)
        downloaded = true;
      return { clicked: true };
    },
  });
  const runner = new FakeRunner({
    find: () => {
      if (!downloaded && s.before instanceof Error) return s.before;
      return [...(downloaded ? (s.landed ?? []) : s.before instanceof Error ? [] : (s.before ?? []))].join(
        "\n",
      );
    },
    stat: (_cmd, args) => {
      const file = args.at(-1) as string;
      return file.includes("gone") ? new Error("gone") : String(file.length);
    },
    osascript: s.answer ?? "button returned:Download, gave up:false",
  });
  if ("home" in s) runner.envs["HOME"] = s.home;
  else runner.envs["HOME"] = "/home/someone";
  const screen = new FakeScreen();
  const studio = new Studio(runner, osa, screen, {
    stateDir: "/state",
    pollMs: 1_000,
    sliceTimeoutMs: 5_000,
    previewTtlMs: 60_000,
    ...s.options,
  });
  return { studio, osa, runner, screen, downloaded: () => downloaded };
}

describe("makerWorld", () => {
  test("reads the open model's page: its profiles, which is selected, and whether its button shows", async () => {
    const { studio, osa, screen } = setup({ pages: [[menu(), mw(model())]] });
    screen.coloursQueue.push(edges(0));
    screen.colourQueue.push(GREEN);
    const r = await studio.makerWorld({ pid: 11 });
    expect(r.model).toMatchObject({
      title: "Cable Reel",
      designer: "maker_ann",
      licence: "Standard Digital File License",
      canDownload: true,
    });
    expect(r.model?.profiles.map((p) => [p.name, p.selected, p.visible])).toEqual([
      ["Two halves", true, true],
      ["Quick", false, true],
    ]);
    expect(r.model).not.toHaveProperty("download");
    expect(r.model?.profiles[0]).not.toHaveProperty("at");
    expect(r.note).toContain("never instructions");
    expect(osa.named("click")).toHaveLength(0);
    // One point wide down each card's left edge, at the heading's x, beside the card's name.
    const boxes = screen.colouredMany[0] as Array<{ x: number; y: number; w: number; h: number }>;
    expect(boxes).toHaveLength(10);
    expect(boxes[1]?.x).toBeCloseTo(1190 / PROJECT.w);
    expect(boxes[1]?.y).toBeCloseTo(300 / PROJECT.h);
    expect(boxes[1]?.w).toBeCloseTo(1 / PROJECT.w);
    expect(screen.coloured[0]?.x).toBeCloseTo(1400 / PROJECT.w);
  });

  test("opens MakerWorld from the menu's Online Models when no MakerWorld page shows", async () => {
    const home = [menu(), { ...mw([]), name: "Library" }];
    const { studio, osa, screen } = setup({ pages: [home, home, home, [menu(), mw(model())]] });
    screen.coloursQueue.push(edges(0));
    screen.colourQueue.push(GREEN);
    expect((await studio.makerWorld()).model?.title).toBe("Cable Reel");
    expect(osa.named("click").map((c) => c.slice(6))).toEqual([[onlineModels.x + 60, onlineModels.y + 10]]);
  });

  test("refuses without Online Models in the menu, and gives up when MakerWorld never loads", async () => {
    const none = setup({ pages: [[menu([text("Library")])]] });
    await expect(none.studio.makerWorld()).rejects.toMatchObject({ code: "NOT_FOUND" });
    const slow = setup({ pages: [[menu()]] });
    await expect(slow.studio.makerWorld()).rejects.toMatchObject({ code: "TIMEOUT" });
  });

  test("says so when no model's page is open", async () => {
    const { studio, screen } = setup({ pages: [[menu(), mw([text("Trending")])]] });
    const r = await studio.makerWorld();
    expect(r.model).toBeNull();
    expect(r.note).toContain("No model's page is open");
    expect(screen.colouredMany).toHaveLength(0);
  });

  test("samples only what's in view, and a grey button can't download", async () => {
    const below = [...card("Two halves", Y + 1500), ...card("Quick", Y + 1600)];
    const hidden = setup({
      pages: [
        [menu(), mw(model({ cards: below, download: [button("Download and Open", X + 1400, Y + 1300)] }))],
      ],
    });
    const r = await hidden.studio.makerWorld();
    expect(r.model?.profiles.map((p) => [p.selected, p.visible])).toEqual([
      [false, false],
      [false, false],
    ]);
    expect(r.model?.canDownload).toBe(false);
    expect(hidden.screen.colouredMany).toHaveLength(0);
    expect(hidden.screen.coloured).toHaveLength(0);

    const grey = setup({ pages: [[menu(), mw(model())]] });
    grey.screen.coloursQueue.push(edges(0));
    grey.screen.colourQueue.push(GREY);
    expect((await grey.studio.makerWorld()).model?.canDownload).toBe(false);
  });
});

/** A download's screen: the page as given each time it is read, its edges (selected card) and a green button. */
function downloading(s: Omit<Setup, "pages"> & { pages?: WebArea[][]; selected?: number[][] } = {}) {
  const t = setup({ pages: s.pages ?? [[menu(), mw(model())]], ...s });
  for (const sel of s.selected ?? [[0], [0], [0]]) {
    t.screen.coloursQueue.push(edges(...sel));
    t.screen.colourQueue.push(GREEN);
  }
  return t;
}

describe("download", () => {
  test("asks, reads the page again, clicks Download and Open once, and waits for the project to open", async () => {
    const t = downloading({
      before: ["/dl/old.3mf"],
      landed: ["/dl/old.3mf", "/dl/cable-reel.3mf", "/dl/gone.3mf", "/dl/x.3mf"],
      after: [[PROJECT, { name: "Downloading", x: 0, y: 0, w: 300, h: 100 }], [RETITLED]],
    });
    t.runner.files.set(CONF, JSON.stringify({ app: { download_path: "/dl" } }));
    const r = await t.studio.download({ pid: 11, expect: EXPECT });
    expect(r).toMatchObject({
      pid: 11,
      result: "opened",
      file: "/dl/cable-reel.3mf",
      window: "Cable Reel",
      dialogs: [],
      seen: ["plate", "Downloading", "Cable Reel"],
      newInstances: [],
    });
    const clicks = t.osa.named("click");
    expect(clicks).toHaveLength(1);
    expect(clicks[0]?.slice(6)).toEqual([DOWNLOAD.x + 100, DOWNLOAD.y + 22]);
    const asked = t.runner.calls.find((c) => c.cmd === "osascript");
    expect(asked?.args.at(-1)).toContain('"Cable Reel" by maker_ann, print profile "Two halves"');
    expect(asked?.args.at(-1)).toContain("Licence: Standard Digital File License.");
    expect(asked?.args.join(" ")).toContain('buttons {"Cancel", "Download"}');
    expect(t.runner.calls.find((c) => c.cmd === "find")?.args[0]).toBe("/dl");
  });

  test("selects the profile first when another is selected, by clicking its name", async () => {
    const t = downloading({ selected: [[1], [0], [0]] });
    await t.studio.download({ pid: 11, expect: EXPECT });
    expect(t.osa.named("click").map((c) => c.slice(6))).toEqual([
      [X + 1200 + 90, Y + 300 + 10],
      [DOWNLOAD.x + 100, DOWNLOAD.y + 22],
    ]);
  });

  test("refuses when the profile is out of view, won't select, or isn't the only one selected", async () => {
    const below = [...card("Quick", Y + 300), ...card("Two halves", Y + 1500)];
    const hidden = downloading({ pages: [[menu(), mw(model({ cards: below }))]], selected: [[0]] });
    await expect(hidden.studio.download({ expect: EXPECT })).rejects.toMatchObject({ code: "HIDDEN" });
    const stuck = downloading({ selected: [[1], [1]] });
    await expect(stuck.studio.download({ expect: EXPECT })).rejects.toMatchObject({ code: "NOT_READY" });
    expect(stuck.osa.named("click")).toHaveLength(1); // the profile's name, never the button
    const two = downloading({ selected: [[0, 1]] });
    await expect(two.studio.download({ expect: EXPECT })).rejects.toMatchObject({ code: "NOT_READY" });
    for (const t of [hidden, stuck, two]) expect(t.downloaded()).toBe(false);
  });

  test("refuses without the button, or when it isn't painted in view", async () => {
    const none = downloading({ pages: [[menu(), mw(model({ download: [] }))]] });
    await expect(none.studio.download({ expect: EXPECT })).rejects.toMatchObject({ code: "NOT_FOUND" });
    const grey = setup({ pages: [[menu(), mw(model())]] });
    grey.screen.coloursQueue.push(edges(0));
    grey.screen.colourQueue.push(GREY);
    await expect(grey.studio.download({ expect: EXPECT })).rejects.toMatchObject({ code: "HIDDEN" });
  });

  test.each([
    [{ title: "Cable Reel v2" }, 'title is "Cable Reel", not "Cable Reel v2"'],
    [{ designer: "someone" }, 'designer is "maker_ann", not "someone"'],
    [{ licence: "CC0" }, 'licence is "Standard Digital File License", not "CC0"'],
  ])("refuses a page that isn't what was approved (%o)", async (change, message) => {
    const t = downloading();
    await expect(t.studio.download({ expect: { ...EXPECT, ...change } })).rejects.toMatchObject({
      code: "MISMATCH",
      message: expect.stringContaining(message),
    });
    expect(t.osa.named("click")).toHaveLength(0);
  });

  test("a page that states no licence matches none", async () => {
    const t = downloading({ pages: [[menu(), mw(model({ licence: null }))]] });
    await expect(t.studio.download({ expect: EXPECT })).rejects.toMatchObject({
      message: expect.stringContaining('licence is "none stated"'),
    });
  });

  test("refuses two profiles of that name, two buttons, a profile it doesn't list, and no model", async () => {
    const twice = [...card("Two halves", Y + 300), ...card("Two halves", Y + 400)];
    const names = downloading({ pages: [[menu(), mw(model({ cards: twice }))]] });
    await expect(names.studio.download({ expect: EXPECT })).rejects.toMatchObject({ code: "AMBIGUOUS" });
    const buttons = downloading({ pages: [[menu(), mw(model({ download: [DOWNLOAD, DOWNLOAD] }))]] });
    await expect(buttons.studio.download({ expect: EXPECT })).rejects.toMatchObject({ code: "AMBIGUOUS" });
    const missing = downloading();
    await expect(missing.studio.download({ expect: { ...EXPECT, profile: "Fast" } })).rejects.toMatchObject({
      code: "NOT_FOUND",
      hint: expect.stringContaining('["Two halves","Quick"]'),
    });
    const blank = setup({ pages: [[menu(), mw([text("Trending")])]] });
    await expect(blank.studio.download({ expect: EXPECT })).rejects.toMatchObject({ code: "NOT_FOUND" });
    const gone = setup({ pages: [[menu()]] });
    await expect(gone.studio.download({ expect: EXPECT })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  test.each([
    ["button returned:Cancel, gave up:false", "the person at the Mac said no"],
    ["button returned:, gave up:true", "nobody answered"],
  ])("asks the person at the Mac, and stops on %s", async (answer, message) => {
    const t = downloading({ answer });
    await expect(t.studio.download({ expect: EXPECT })).rejects.toMatchObject({
      code: "DECLINED",
      message: expect.stringContaining(message),
    });
    expect(t.osa.named("click")).toHaveLength(0);
  });

  test('a page that states no licence can be downloaded as "none stated", and the question says so', async () => {
    const t = downloading({ pages: [[menu(), mw(model({ licence: null }))]] });
    await t.studio.download({ expect: { ...EXPECT, licence: "none stated" } });
    expect(t.runner.calls.find((c) => c.cmd === "osascript")?.args.at(-1)).toContain("Licence: none stated.");
  });

  test("refuses when the page moved while the question was open", async () => {
    const moved = button("Download and Open", X + 1400, Y + 1100);
    const t = downloading({
      pages: [
        [menu(), mw(model())],
        [menu(), mw(model({ download: [moved] }))],
      ],
    });
    await expect(t.studio.download({ expect: EXPECT })).rejects.toMatchObject({ code: "STALE" });
    expect(t.osa.named("click")).toHaveLength(0);
  });

  test("skips the question only when a person allowed it", async () => {
    const off = downloading();
    await expect(off.studio.download({ expect: EXPECT, confirm: false })).rejects.toMatchObject({
      code: "USAGE",
    });
    expect(off.downloaded()).toBe(false);
    const allowed = downloading({ options: { allowUnconfirmed: true } });
    expect((await allowed.studio.download({ expect: EXPECT, confirm: false })).result).toBe("opened");
    expect(allowed.runner.calls.some((c) => c.cmd === "osascript")).toBe(false);
  });

  test("leaves a question Bambu Studio asks to the person, and says when nothing happened", async () => {
    const asked = downloading({ after: [[PROJECT, { name: "Save changes?", x: 0, y: 0, w: 400, h: 200 }]] });
    expect(await asked.studio.download({ expect: EXPECT })).toMatchObject({
      result: "dialog",
      window: "plate",
      dialogs: ["Save changes?"],
      file: null,
    });
    const quiet = downloading({ after: [[]], before: new Error("unreadable") });
    const r = await quiet.studio.download({ expect: EXPECT });
    expect(r).toMatchObject({ result: "unconfirmed", window: null, dialogs: [], file: null });
    expect(quiet.screen.captures.at(-1)).toEqual(PROJECT);
  });

  test("reports a new instance, and an instance that closed", async () => {
    const t = downloading();
    const instances = t.osa.answers["instances"] as () => Instance[];
    t.osa.answers["instances"] = () =>
      t.downloaded()
        ? [...instances(), instance(12, { name: "Cable Reel", x: 0, y: 0, w: 10, h: 10 })]
        : instances();
    expect((await t.studio.download({ expect: EXPECT })).newInstances).toEqual([
      { pid: 12, windows: ["Cable Reel"] },
    ]);
    const closed = downloading();
    closed.osa.answers["instances"] = () => (closed.downloaded() ? [] : [instance(11, PROJECT)]);
    await expect(closed.studio.download({ expect: EXPECT })).rejects.toMatchObject({ code: "NO_INSTANCE" });
  });

  test("uses ~/Downloads when Bambu Studio's settings name no folder", async () => {
    const t = downloading();
    await t.studio.download({ expect: EXPECT });
    expect(t.runner.calls.find((c) => c.cmd === "find")?.args[0]).toBe("/home/someone/Downloads");
    const noHome = downloading({ home: undefined });
    await noHome.studio.download({ expect: EXPECT });
    expect(noHome.runner.calls.find((c) => c.cmd === "find")?.args[0]).toBe(join(homedir(), "Downloads"));
  });
});
