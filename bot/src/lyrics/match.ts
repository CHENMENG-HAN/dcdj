import { normalize, stripMarkers } from "./title.js";
import type { LrclibRecord } from "./types.js";

/** How far a candidate's length may differ from the track's. */
export const DURATION_WINDOW_MS = 3000;

export interface MatchQuery {
  /** Song name, already cleaned. */
  track: string;
  /** "" when unknown. */
  artist: string;
  /** Undefined or 0 when unknown. */
  durationMs?: number;
}

/** A record that can show something: lyrics of either kind, or the "instrumental" verdict. */
export function hasLyrics(r: LrclibRecord): boolean {
  return r.instrumental || Boolean(r.syncedLyrics?.trim()) || Boolean(r.plainLyrics?.trim());
}

const titleKey = (title: string) => normalize(stripMarkers(title));

function bigrams(s: string): Map<string, number> {
  const out = new Map<string, number>();
  const chars = [...s];
  for (let i = 0; i < chars.length - 1; i++) {
    const g = chars[i]! + chars[i + 1]!;
    out.set(g, (out.get(g) ?? 0) + 1);
  }
  return out;
}

/** 0..1, Dice coefficient over character pairs (works for CJK, which has no word breaks). */
export function similarity(a: string, b: string): number {
  if (a === b) return a ? 1 : 0;
  if (a.length < 2 || b.length < 2) return 0;
  const left = bigrams(a);
  const right = bigrams(b);
  let shared = 0;
  for (const [g, n] of left) shared += Math.min(n, right.get(g) ?? 0);
  return (2 * shared) / (a.length - 1 + (b.length - 1));
}

function artistsAgree(wanted: string, found: string): boolean {
  const a = normalize(wanted);
  const b = normalize(found);
  if (!a || !b) return false;
  if (a === b) return true;
  // A one-character name is inside far too many others ("A" in "Adele") to mean anything.
  return Math.min(a.length, b.length) >= 2 && (a.includes(b) || b.includes(a));
}

/** Same normalized title, one containing the other ("Song" / "Song Remastered"), or very alike. */
function titleOk(a: string, b: string): boolean {
  if (a === b) return a !== "";
  if (a.length >= 2 && b.length >= 2 && (a.includes(b) || b.includes(a))) return true;
  return similarity(a, b) >= 0.6;
}

/**
 * Whether LRCLIB record `r` can be trusted to be the wanted song: it has lyrics of some kind, and with a
 * known length it is within 3 s of it and the title fits (a different artist needs the very same title).
 * Without a length the song name must be the same once normalized and the artist the same or containing
 * one another.
 */
export function isMatch(r: LrclibRecord, query: MatchQuery): boolean {
  if (!hasLyrics(r)) return false;
  const wanted = query.durationMs && query.durationMs > 0 ? query.durationMs : null;
  const wantedKey = titleKey(query.track);
  const key = titleKey(r.trackName);
  if (wanted !== null) {
    if (r.duration === null || Math.abs(r.duration * 1000 - wanted) > DURATION_WINDOW_MS) return false;
    if (!titleOk(wantedKey, key)) return false;
    // A different artist needs the very same title to be believed.
    return !query.artist || artistsAgree(query.artist, r.artistName) || key === wantedKey;
  }
  return wantedKey !== "" && key === wantedKey && artistsAgree(query.artist, r.artistName);
}

/**
 * The same guard for a record found by an exact `/get` on a guessed reading, where the artist is no
 * evidence either way: the title must fit and, when the length is known, be within the window. Without
 * a length only the identical (normalized) title passes.
 */
export function isGuessedMatch(r: LrclibRecord, query: Pick<MatchQuery, "track" | "durationMs">): boolean {
  if (query.durationMs && query.durationMs > 0) return isMatch(r, { track: query.track, artist: "", durationMs: query.durationMs });
  const wantedKey = titleKey(query.track);
  return hasLyrics(r) && wantedKey !== "" && titleKey(r.trackName) === wantedKey;
}

/**
 * Picks the record to trust from LRCLIB search results, or null: better no lyrics than the wrong
 * song's (see `isMatch`). Among the candidates that pass: the very same song name (once normalized)
 * first, so "Rain" is not beaten by a synced "Rain on Me"; then synced lyrics, the closest length, and
 * the most similar name.
 */
export function pickMatch(records: readonly LrclibRecord[], query: MatchQuery): LrclibRecord | null {
  const wanted = query.durationMs && query.durationMs > 0 ? query.durationMs : null;
  const wantedKey = titleKey(query.track);

  const passing = records.filter((r) => isMatch(r, query));
  if (passing.length === 0) return null;

  const gap = (r: LrclibRecord) => (wanted !== null && r.duration !== null ? Math.abs(r.duration * 1000 - wanted) : 0);
  const score = (r: LrclibRecord) => similarity(titleKey(r.trackName), wantedKey);
  const exact = (r: LrclibRecord) => (titleKey(r.trackName) === wantedKey ? 0 : 1);
  const synced = (r: LrclibRecord) => (r.syncedLyrics?.trim() ? 0 : 1);
  return [...passing].sort((a, b) => exact(a) - exact(b) || synced(a) - synced(b) || gap(a) - gap(b) || score(b) - score(a))[0]!;
}
