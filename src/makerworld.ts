/**
 * A MakerWorld model's page as Bambu Studio's Home tab shows it (Online Models), read from its accessibility
 * tree: the texts and buttons of the page in document order (jxa/web-text.js). Pure.
 *
 * The page's own words (its description, its reviews) are other people's: they are returned as data, and nothing
 * here or in Studio acts on them.
 */
import type { Rgb } from "./screen.js";
import type { Rect, WebArea, WebItem } from "./types.js";

/** The Home tab's MakerWorld pages are titled like this ("MakerWorld: Download Free 3D Models"). */
const MAKERWORLD_PAGE = /^MakerWorld\b/;
/** The only button the download presses: Bambu Studio's own, which saves the profile's 3MF and opens it. */
export const DOWNLOAD_BUTTON = "Download and Open";
/** How many of the page's description lines and review texts a reading returns, and how long each may be. */
const MAX_LINES = 12;
const MAX_CHARS = 400;

/** One print profile in the page's Print Files list. */
export interface MakerWorldProfile {
  name: string;
  /** Print time in hours, as the profile states it for its own settings. */
  hours: number | null;
  plates: number | null;
  /** Downloads, as the card shows them ("107.5 k"). */
  downloads: string | null;
  rating: number | null;
  /** How many ratings ("7.1 k"). */
  ratings: string | null;
  /** Who made the profile. */
  by: string | null;
  /** Made by the model's designer. */
  designer: boolean;
  /** MakerWorld's "Top Rated" badge. */
  topRated: boolean;
  /** Where its name is, in global points: the card's left edge shows whether it is the selected one. */
  at: WebItem;
}

export interface MakerWorldModel {
  title: string;
  designer: string;
  /** The licence the page states ("Standard Digital File License"); null when it states none. */
  licence: string | null;
  /** The count in "Reviews & Ratings (N)". */
  reviews: number | null;
  /** The count in "Print Files (N)": the list may show fewer until "See More". */
  files: number | null;
  profiles: MakerWorldProfile[];
  /** The page's description, line by line, cut short: the designer's words. */
  description: string[];
  /** The first reviews' texts, cut short: other people's words. */
  reviewTexts: string[];
  /** Bambu Studio's own download button, where the page shows one. */
  download: WebItem | null;
  /** How many buttons the page labels exactly so: more than one is ambiguous. */
  buttons: number;
  /** The "Print Files (N)" heading: the profile cards' left edge lines up with it. */
  filesHeading: WebItem | null;
}

const HOURS = /^(\d+(?:\.\d+)?)\s?h$/;
const PLATES = /^(\d+)\s+Plates?$/i;
const COUNT = /^\d+(?:\.\d+)?\s?[kKmM]?$/;
const RATING = /^[0-5](?:\.\d)?$/;
const RATINGS = /^\((\d+(?:\.\d+)?\s?[kKmM]?)\)$/;
const FOLLOW = /^(?:Follow|Following|Unfollow)$/;
/** What follows the Print Files list's cards. */
const ENDS = new Set(["See More", "License"]);
const DATE = /^\d{4}-\d{2}-\d{2}\b/;
const REPLIED = /^The (?:profile uploader|designer) has replied$/;

const cut = (s: string): string => {
  const one = s.replace(/\s+/g, " ").trim();
  return one.length > MAX_CHARS ? `${one.slice(0, MAX_CHARS - 1)}…` : one;
};

/** The Home tab's MakerWorld page among a window's web pages. */
export function makerWorldPage(areas: readonly WebArea[]): WebArea | undefined {
  return areas.find((a) => MAKERWORLD_PAGE.test(a.name));
}

function profilesFrom(items: readonly WebItem[], from: number): MakerWorldProfile[] {
  const out: MakerWorldProfile[] = [];
  const texts = items.slice(from).filter((i) => i.role === "text");
  for (let k = 0; k + 1 < texts.length; k++) {
    const t = (texts[k] as WebItem).t;
    if (ENDS.has(t)) break;
    const hours = HOURS.exec((texts[k + 1] as WebItem).t);
    if (hours === null) continue;
    const profile: MakerWorldProfile = {
      name: t,
      hours: Number(hours[1]),
      plates: null,
      downloads: null,
      rating: null,
      ratings: null,
      by: null,
      designer: false,
      topRated: texts[k - 1]?.t === "Top Rated",
      at: texts[k] as WebItem,
    };
    let j = k + 2;
    const next = (re: RegExp): RegExpExecArray | null => {
      const m = re.exec(texts[j]?.t ?? "");
      if (m !== null) j++;
      return m;
    };
    profile.plates = Number(next(PLATES)?.[1] ?? Number.NaN) || null;
    profile.downloads = next(COUNT)?.[0] ?? null;
    const rating = next(RATING);
    profile.rating = rating === null ? null : Number(rating[0]);
    profile.ratings = next(RATINGS)?.[1] ?? null;
    // Then who made it, unless the next card begins (its badge, or a name followed by its hours) or the list ends.
    const by = texts[j];
    if (by !== undefined && by.t !== "Top Rated" && !ENDS.has(by.t) && !HOURS.test(texts[j + 1]?.t ?? "")) {
      profile.by = by.t;
      j++;
      profile.designer = texts[j]?.t === "Designer";
    }
    out.push(profile);
    k = j - 1;
  }
  return out;
}

/**
 * The model's page, read: its title and designer (the two texts before the Follow button), its licence, its
 * print profiles, its description and its first reviews, and Bambu Studio's download button. Null when the page
 * isn't a model's (no title and designer before a Follow button).
 */
export function parseModel(items: readonly WebItem[]): MakerWorldModel | null {
  const follow = items.findIndex((i) => i.role === "button" && FOLLOW.test(i.t));
  const designer = items[follow - 1];
  const title = items[follow - 2];
  if (follow < 2 || designer?.role !== "text" || title?.role !== "text") return null;

  const texts = items.filter((i) => i.role === "text");
  const reviews = texts.map((i) => /^Reviews & Ratings \((\d+)\)$/.exec(i.t)).find((m) => m !== null);
  const filesAt = items.findIndex((i) => i.role === "text" && /^Print Files \(\d+\)$/.test(i.t));
  const files = filesAt < 0 ? null : Number(/\d+/.exec((items[filesAt] as WebItem).t)?.[0]);
  const licence = texts
    .map((i) => /licensed under (?:an? |the )?(.+?)\.?$/i.exec(i.t))
    .find((m) => m !== null);

  // The description follows the second "Description" (the first is its tab), up to the first button (its tags).
  const descriptions = items.flatMap((i, k) => (i.role === "text" && i.t === "Description" ? [k] : []));
  const description: string[] = [];
  for (const i of items.slice((descriptions[1] ?? items.length) + 1)) {
    if (i.role === "button" || /^Reviews & Ratings/.test(i.t) || description.length >= MAX_LINES) break;
    description.push(cut(i.t));
  }

  // The reviews follow their sort buttons ("Most Replies"): their texts are the long lines, not handles, dates,
  // the profile a review is of, or the line that says the uploader replied.
  const profiles = filesAt < 0 ? [] : profilesFrom(items, filesAt + 1);
  const names = new Set(profiles.map((p) => p.name));
  const sorted = items.findIndex((i) => i.role === "button" && i.t === "Most Replies");
  const reviewTexts = (sorted < 0 ? [] : items.slice(sorted + 1, filesAt < 0 ? undefined : filesAt))
    .filter(
      (i) =>
        i.role === "text" &&
        i.t.length >= 30 &&
        !i.t.startsWith("@") &&
        !DATE.test(i.t) &&
        !names.has(i.t) &&
        !REPLIED.test(i.t),
    )
    .slice(0, MAX_LINES)
    .map((i) => cut(i.t));

  return {
    title: title.t,
    designer: designer.t,
    licence: licence?.[1] ?? null,
    reviews: reviews === undefined ? null : Number(reviews[1]),
    files,
    profiles,
    description,
    reviewTexts,
    download: items.find((i) => i.role === "button" && i.t === DOWNLOAD_BUTTON) ?? null,
    buttons: items.filter((i) => i.role === "button" && i.t === DOWNLOAD_BUTTON).length,
    filesHeading: filesAt < 0 ? null : (items[filesAt] as WebItem),
  };
}

/**
 * The selected profile's card has a green border (#00AE42 over the dark page), the others a grey one. Sampled one
 * point wide down the card's left edge, beside its name: green leads the other channels by far on the selected
 * card (74/123/60 on 2026-12-22), and not at all on the others (74/74/74).
 */
export function isSelectedEdge(colours: readonly Rgb[]): boolean {
  return colours.some(([r, g, b]) => g - Math.max(r, b) >= 25);
}

/** The columns sampled for a card's edge: one point wide, from one point left of the heading's x to three right. */
export const EDGE_OFFSETS: readonly number[] = [-1, 0, 1, 2, 3];

/** Wholly inside: an item read from accessibility, inside the page or window that shows it. */
export function within(item: Rect, box: Rect): boolean {
  return (
    item.x >= box.x && item.y >= box.y && item.x + item.w <= box.x + box.w && item.y + item.h <= box.y + box.h
  );
}

/** Where Bambu Studio saves what it downloads: BambuStudio.conf's app.download_path; null when it sets none. */
export function downloadPath(conf: string): string | null {
  try {
    // On Windows, Bambu Studio ends the file with a "# MD5 checksum" line after the JSON.
    const app = (
      JSON.parse(conf.replace(/(?:\n#[^\n]*)+\s*$/, "")) as { app?: { download_path?: unknown } } | null
    )?.app;
    const path = app?.download_path;
    return typeof path === "string" && path !== "" ? path : null;
  } catch {
    return null;
  }
}
