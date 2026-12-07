/** Where a round's clip starts (docs/features/quiz.md, "片段起點"). Pure apart from the injected randomness. */
import type { LyricLine } from "../lyrics/lrc.js";
import { normalize } from "../lyrics/title.js";

export type ClipMode = "intro" | "chorus";

export interface Clip {
  startMs: number;
  /** Drop the silence before the first sound (the music server's `skip_leading_silence`). */
  skipSilence: boolean;
  /** How the start was found (for logs and tests). */
  from: "intro" | "lyrics" | "random" | "short";
}

/** The chorus is looked for after this share of the song: the most repeated line can also open it. */
const CHORUS_EARLIEST = 0.15;
/** Without lyrics a clip starts somewhere in this share of the song. */
const RANDOM_FROM = 0.3;
const RANDOM_TO = 0.6;
/** Start this much before the chorus line so the clip does not open mid-word. */
const LEAD_IN_MS = 500;
/** An intro clip with lyrics starts this long before the first sung line: the end of the intro, then the voice. */
const INTRO_LEAD_MS = 4_000;
/** Credit lines ("作詞：…", "Composer: …") that some lyrics put before the song. */
const CREDIT = /[:：]/u;
/** Lines shorter than this (after normalizing) never mark the chorus; Latin text needs more letters than CJK. */
const MIN_LINE_CHARS = 2;
const MIN_LATIN_LINE_CHARS = 5; // "yeah", "baby" alone are exclamations, not the chorus
const HAS_CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
/** "oh oh oh", "la la la", "nanana": one short sound over and over. */
const FILLER = /^(.{1,3})\1+$/u;

/** Whether a normalized lyric line can mark the chorus (not a filler sound). */
function meaningful(key: string): boolean {
  if (key.length < (HAS_CJK.test(key) ? MIN_LINE_CHARS : MIN_LATIN_LINE_CHARS)) return false;
  return !FILLER.test(key);
}

/**
 * When the chorus starts, by the most repeated lyric line (at least twice; on a tie the one that
 * comes first): the first time it is sung after the song's first 15%, if that leaves `needMs` of
 * song after it. Null when the lyrics tell nothing.
 */
export function chorusStartMs(lines: readonly LyricLine[], durationMs: number, needMs: number): number | null {
  const times = new Map<string, number[]>();
  for (const l of lines) {
    const key = normalize(l.text);
    if (!meaningful(key)) continue;
    const at = times.get(key);
    if (at) at.push(l.timeMs);
    else times.set(key, [l.timeMs]);
  }
  let best: number[] | null = null;
  for (const at of times.values()) {
    if (at.length < 2) continue;
    if (!best || at.length > best.length || (at.length === best.length && at[0]! < best[0]!)) best = at;
  }
  if (!best) return null;
  const latest = durationMs > 0 ? durationMs - needMs : Number.POSITIVE_INFINITY;
  const at = best.find((t) => t >= durationMs * CHORUS_EARLIEST && t - LEAD_IN_MS <= latest);
  return at === undefined ? null : Math.max(0, at - LEAD_IN_MS);
}

/** When the singing starts: the first lyric line that is not a credit or a filler sound. Null when unknown. */
export function firstSungMs(lines: readonly LyricLine[]): number | null {
  const first = lines.find((l) => l.timeMs > 0 && !CREDIT.test(l.text) && meaningful(normalize(l.text)));
  return first ? first.timeMs : null;
}

/**
 * The clip for a round. Intro rounds start a few seconds before the first sung line when the lyrics
 * tell it (a music video can open with talk or a long instrumental), else at 0. Chorus rounds use the lyrics when they find the
 * chorus, else a random point in the middle of the song. A song too short to leave `needMs` after a
 * middle start plays from the beginning. Leading silence is always skipped (the server only drops
 * real silence, so a clip that starts with sound is unchanged).
 */
export function planClip(mode: ClipMode, durationMs: number, needMs: number, lyrics: readonly LyricLine[] | null, random: () => number): Clip {
  if (mode === "intro") {
    const sung = lyrics ? firstSungMs(lyrics) : null;
    const startMs = sung !== null && (durationMs <= 0 || sung - INTRO_LEAD_MS <= durationMs - needMs) ? Math.max(0, sung - INTRO_LEAD_MS) : 0;
    return { startMs, skipSilence: true, from: "intro" };
  }
  const fromLyrics = lyrics ? chorusStartMs(lyrics, durationMs, needMs) : null;
  if (fromLyrics !== null) return { startMs: fromLyrics, skipSilence: true, from: "lyrics" };
  const latest = durationMs - needMs;
  const from = durationMs * RANDOM_FROM;
  if (durationMs <= 0 || latest <= from) return { startMs: 0, skipSilence: true, from: "short" };
  const to = Math.min(durationMs * RANDOM_TO, latest);
  return { startMs: Math.round(from + (to - from) * random()), skipSilence: true, from: "random" };
}
