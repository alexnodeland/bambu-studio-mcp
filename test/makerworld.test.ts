import { describe, expect, test } from "vitest";
import {
  DOWNLOAD_BUTTON,
  downloadPath,
  isSelectedEdge,
  makerWorldPage,
  parseModel,
  within,
} from "../src/makerworld.js";
import type { WebArea, WebItem } from "../src/types.js";

// An invented model's page, in the order Bambu Studio's accessibility tree gives MakerWorld's (2026-12-22): its title
// and designer before Follow, the description after its second "Description", the reviews after their sort buttons,
// then the print profiles' cards after "Print Files (N)", the licence, and Bambu Studio's own buttons.
const t = (text: string, y = 0, x = 1200): WebItem => ({ role: "text", t: text, x, y, w: 180, h: 20 });
const b = (text: string, y = 0, x = 1200): WebItem => ({ role: "button", t: text, x, y, w: 200, h: 44 });

const head = [t("Online Models"), t("Cable Reel (Remix of a reel)"), t("maker_ann"), b("Follow")];
const description = [
  t("Description"),
  t("Comments"),
  t("Description"),
  t("A reel for 1 m of cable, in two halves that lock."),
  t("2026-01-02 Update: wider hub"),
  b("cable"),
];
const reviews = [
  t("Reviews & Ratings (321)"),
  b("Most Recent"),
  b("Most Replies"),
  t("@reel_fan"),
  t("2026-03-04 10:00"),
  t("Printed both halves in PETG and they lock together well."),
  t("Two halves, 4 walls"),
  t("The profile uploader has replied"),
  t("short"),
  t("The designer has replied"),
];
const card = (name: string, extra: WebItem[], badge = false): WebItem[] => [
  ...(badge ? [t("Top Rated")] : []),
  t(name),
  ...extra,
];
const files = [
  t("Print Files (5)", 200, 1190),
  b("X2D"),
  b("Print Colors"),
  ...card(
    "Two halves, 4 walls",
    [t("6.2 h"), t("2 Plates"), t("12.3 k"), t("4.8"), t("(1.1 k)"), t("maker_ann"), t("Designer")],
    true,
  ),
  ...card("Quick", [t("3 h"), t("1 Plate"), t("950"), t("4"), t("(12)"), t("someone_else")]),
  ...card("Bare", [t("1.5 h")]),
  ...card("Bare", [t("1.5 h")], true),
  t("See More"),
  t("License"),
  t("This user content is licensed under a Standard Digital File License."),
  b("open in browser"),
  b(DOWNLOAD_BUTTON),
];
const page = [...head, ...description, ...reviews, ...files];

describe("makerWorldPage", () => {
  test("is the web page titled MakerWorld", () => {
    const area = (name: string): WebArea => ({ name, x: 0, y: 0, w: 1, h: 1, items: [] });
    const mw = area("MakerWorld: Download Free 3D Models");
    expect(makerWorldPage([area("homepage"), mw])).toBe(mw);
    expect(makerWorldPage([area("homepage"), area("")])).toBeUndefined();
  });
});

describe("parseModel", () => {
  test("reads the title, designer, licence, counts, description, reviews, profiles and button", () => {
    const m = parseModel(page);
    expect(m).toMatchObject({
      title: "Cable Reel (Remix of a reel)",
      designer: "maker_ann",
      licence: "Standard Digital File License",
      reviews: 321,
      files: 5,
      description: ["A reel for 1 m of cable, in two halves that lock.", "2026-01-02 Update: wider hub"],
      reviewTexts: ["Printed both halves in PETG and they lock together well."],
      buttons: 1,
    });
    expect(m?.download?.t).toBe(DOWNLOAD_BUTTON);
    expect(m?.filesHeading?.x).toBe(1190);
    expect(m?.profiles.map(({ at: _, ...p }) => p)).toEqual([
      {
        name: "Two halves, 4 walls",
        hours: 6.2,
        plates: 2,
        downloads: "12.3 k",
        rating: 4.8,
        ratings: "1.1 k",
        by: "maker_ann",
        designer: true,
        topRated: true,
      },
      {
        name: "Quick",
        hours: 3,
        plates: 1,
        downloads: "950",
        rating: 4,
        ratings: "12",
        by: "someone_else",
        designer: false,
        topRated: false,
      },
      // A card that shows only its time: the next card begins with its badge, or with a name and its time.
      ...["Bare", "Bare"].map((name, k) => ({
        name,
        hours: 1.5,
        plates: null,
        downloads: null,
        rating: null,
        ratings: null,
        by: null,
        designer: false,
        topRated: k === 1,
      })),
    ]);
  });

  test("a card's maker may end the list", () => {
    const m = parseModel([...head, t("Print Files (1)"), t("Only"), t("2 h"), t("maker_ann")]);
    expect(m?.profiles.map((p) => [p.name, p.by, p.designer])).toEqual([["Only", "maker_ann", false]]);
    expect(parseModel([...head, t("Print Files (1)"), t("Only"), t("2 h")])?.profiles[0]?.by).toBeNull();
  });

  test("the first profile may begin the list with nothing before it", () => {
    const m = parseModel([t("A"), t("b"), b("Following"), t("Print Files (1)"), t("Only"), t("2 h")]);
    expect(m?.profiles[0]).toMatchObject({ name: "Only", topRated: false });
  });

  test("a page with no profiles, licence, reviews or description has none", () => {
    const m = parseModel([...head, t("Description"), b("Unfollow")]);
    expect(m).toMatchObject({
      licence: null,
      reviews: null,
      files: null,
      profiles: [],
      description: [],
      reviewTexts: [],
      download: null,
      buttons: 0,
      filesHeading: null,
    });
  });

  test("reviews run to the end when there's no Print Files list", () => {
    const m = parseModel([...head, b("Most Replies"), t("A review long enough to be one, and it is.")]);
    expect(m?.reviewTexts).toEqual(["A review long enough to be one, and it is."]);
  });

  test("the description stops at its reviews and at twelve lines, and long lines are cut", () => {
    const long = "x".repeat(500);
    const lines = Array.from({ length: 14 }, (_, k) => t(`line ${k}`));
    const twelve = parseModel([...head, t("Description"), t("Description"), ...lines]);
    expect(twelve?.description).toHaveLength(12);
    const m = parseModel([...head, t("Description"), t("Description"), t(long), t("Reviews & Ratings (2)")]);
    expect(m?.description).toEqual([`${"x".repeat(399)}…`]);
  });

  test("counts every button labelled Download and Open", () => {
    expect(parseModel([...page, b(DOWNLOAD_BUTTON)])?.buttons).toBe(2);
  });

  test("isn't a model's page without a title and designer before Follow", () => {
    expect(parseModel([t("x"), t("y")])).toBeNull();
    expect(parseModel([t("only"), b("Follow")])).toBeNull();
    expect(parseModel([t("a"), b("b"), b("Follow")])).toBeNull();
    expect(parseModel([b("a"), t("b"), b("Follow")])).toBeNull();
  });
});

describe("isSelectedEdge", () => {
  test("is the selected card's green border, not the others' grey", () => {
    // Sampled 2026-12-22: the selected card's edge, then another's.
    expect(
      isSelectedEdge([
        [48, 48, 48],
        [56, 72, 52],
        [74, 123, 60],
      ]),
    ).toBe(true);
    expect(
      isSelectedEdge([
        [48, 48, 48],
        [55, 55, 55],
        [74, 74, 74],
        [60, 60, 60],
      ]),
    ).toBe(false);
    expect(isSelectedEdge([])).toBe(false);
  });
});

describe("within", () => {
  test("is wholly inside", () => {
    const box = { x: 0, y: 0, w: 100, h: 100 };
    expect(within({ x: 10, y: 10, w: 90, h: 90 }, box)).toBe(true);
    expect(within({ x: -1, y: 10, w: 10, h: 10 }, box)).toBe(false);
    expect(within({ x: 10, y: -1, w: 10, h: 10 }, box)).toBe(false);
    expect(within({ x: 95, y: 10, w: 10, h: 10 }, box)).toBe(false);
    expect(within({ x: 10, y: 95, w: 10, h: 10 }, box)).toBe(false);
  });
});

describe("downloadPath", () => {
  test("is BambuStudio.conf's app.download_path", () => {
    const conf = JSON.stringify({ app: { download_path: "/Users/someone/Downloads" } });
    expect(downloadPath(conf)).toBe("/Users/someone/Downloads");
    expect(downloadPath(`${conf}\n# MD5 checksum 0123456789ABCDEF\n`)).toBe("/Users/someone/Downloads");
  });

  test("is null when the conf sets none, or can't be read", () => {
    expect(downloadPath(JSON.stringify({ app: { download_path: "" } }))).toBeNull();
    expect(downloadPath(JSON.stringify({ app: { download_path: 7 } }))).toBeNull();
    expect(downloadPath(JSON.stringify({ app: {} }))).toBeNull();
    expect(downloadPath(JSON.stringify({}))).toBeNull();
    expect(downloadPath("null")).toBeNull();
    expect(downloadPath("[app]")).toBeNull();
  });
});
