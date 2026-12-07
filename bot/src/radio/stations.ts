import { existsSync, readFileSync } from "node:fs";

/** One built-in radio station (docs/features/radio.md). */
export interface Station {
  /** Stable key used in the API and the database. */
  id: string;
  name: { en: string; "zh-TW": string };
  /** 2–3 `#rrggbb` colours for the station's look. */
  colors: string[];
  /** A Phosphor icon name; the web console falls back to a radio icon for unknown names. */
  icon: string;
  /** 1–2 YouTube playlist URLs the station plays from. */
  sources: string[];
}

export const MAX_STATIONS = 30;
const ID = /^[a-z0-9][a-z0-9-]{0,31}$/;
const COLOR = /^#[0-9a-f]{6}$/i;
const ICON = /^[A-Z][A-Za-z]{1,40}$/;
const PLAYLIST = /^https:\/\/(?:www\.|music\.)?youtube\.com\/playlist\?list=[\w-]{10,80}$/;

const fail = (where: string, what: string): never => {
  throw new Error(`invalid radio stations file: ${where}: ${what}`);
};

function text(v: unknown, where: string): string {
  if (typeof v !== "string" || !v.trim() || v.length > 40) fail(where, "must be a non-empty string of at most 40 characters");
  return (v as string).trim();
}

/** Check a parsed stations file; throws with a readable reason. Unknown keys (notes) are ignored. */
export function parseStations(raw: unknown): Station[] {
  const list = (raw as { stations?: unknown } | null)?.stations;
  if (!Array.isArray(list) || list.length === 0 || list.length > MAX_STATIONS) fail("stations", `must list 1..${MAX_STATIONS} stations`);
  const seen = new Set<string>();
  return (list as unknown[]).map((s, i) => {
    const where = `stations[${i}]`;
    if (!s || typeof s !== "object") fail(where, "must be an object");
    const o = s as Record<string, unknown>;
    if (typeof o.id !== "string" || !ID.test(o.id)) fail(`${where}.id`, "must be lowercase letters, digits or dashes");
    const id = o.id as string;
    if (seen.has(id)) fail(`${where}.id`, `"${id}" is used twice`);
    seen.add(id);
    const name = o.name as Record<string, unknown> | undefined;
    if (!name || typeof name !== "object") fail(`${where}.name`, "must have en and zh-TW");
    const colors = o.colors;
    if (!Array.isArray(colors) || colors.length < 2 || colors.length > 3 || !colors.every((c) => typeof c === "string" && COLOR.test(c))) {
      fail(`${where}.colors`, "must be 2–3 #rrggbb colours");
    }
    if (typeof o.icon !== "string" || !ICON.test(o.icon)) fail(`${where}.icon`, "must be a Phosphor icon name like Coffee");
    const sources = o.sources;
    if (!Array.isArray(sources) || sources.length < 1 || sources.length > 2 || !sources.every((u) => typeof u === "string" && PLAYLIST.test(u))) {
      fail(`${where}.sources`, "must be 1–2 YouTube playlist URLs (https://www.youtube.com/playlist?list=…)");
    }
    return {
      id,
      name: { en: text(name!.en, `${where}.name.en`), "zh-TW": text(name!["zh-TW"], `${where}.name.zh-TW`) },
      colors: (colors as string[]).map((c) => c.toLowerCase()),
      icon: o.icon as string,
      sources: sources as string[],
    };
  });
}

/** Like `loadStations`, but a missing file means no stations (the radio is off) instead of an error. */
export function loadStationsIfPresent(file: string): Station[] {
  return existsSync(file) ? loadStations(file) : [];
}

/** Read and check the stations file. Throws (the bot refuses to start) when it is missing or invalid. */
export function loadStations(file: string): Station[] {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, "utf8"));
  } catch (e) {
    throw new Error(`cannot read radio stations file ${file}: ${(e as Error).message}`);
  }
  return parseStations(raw);
}
