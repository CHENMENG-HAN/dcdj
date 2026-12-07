/**
 * How a song is shown as a quiz choice (docs/features/quiz.md, "歌名正規化"): a song name and an
 * artist, taken from real metadata when there is some and parsed from the upload title otherwise.
 * Pure.
 */
import { analyzeTitle, normalize } from "../lyrics/title.js";

/** What a track may tell about its name. */
export interface NameSource {
  title: string;
  /** yt-dlp `artist` / Spotify artists; empty or absent when unknown. */
  artist?: string;
  /** yt-dlp `track` / Spotify song name; empty or absent when unknown. */
  trackName?: string;
  channel?: string;
  /** Track artwork URL carried through to quiz choices. */
  thumbnailUrl?: string;
}

/** Chinese, Japanese and Korean apart: a Chinese name among Japanese ones gives the answer away. */
export type Script = "zh" | "ja" | "ko" | "latin" | "other";

export interface QuizName {
  title: string;
  /** Empty when nobody names one. */
  artist: string;
  /**
   * Clean enough to be a round's answer: it comes from metadata, or the title parsed into a song
   * and an artist with nothing odd left over. Others can still be distractors.
   */
  confident: boolean;
  /** Writing system of the song name, so distractors can match the answer's. */
  script: Script;
  thumbnailUrl?: string;
}

const MAX_TITLE_CHARS = 60;
const MAX_ARTIST_CHARS = 40;
/** Leftovers that mean the parse did not get a clean song name: brackets, pipes, slashes. */
const RESIDUE = /[()[\]【】「」『』〖〗〔〕<>|／/]/u;
const HAS_KANA = /[\p{Script=Hiragana}\p{Script=Katakana}]/u;
const HAS_HANGUL = /\p{Script=Hangul}/u;
const HAS_HAN = /\p{Script=Han}/u;
const HAS_LATIN = /\p{Script=Latin}/u;

/**
 * The writing system of a song name. A name in Han characters only can be Chinese or Japanese:
 * kana (or Hangul) in the artist's name says it is not Chinese.
 */
export function scriptOf(title: string, artist = ""): Script {
  if (HAS_KANA.test(title)) return "ja";
  if (HAS_HANGUL.test(title)) return "ko";
  if (HAS_HAN.test(title)) return HAS_KANA.test(artist) ? "ja" : HAS_HANGUL.test(artist) ? "ko" : "zh";
  if (HAS_LATIN.test(title)) return "latin";
  return "other";
}

const tidy = (s: string | undefined) => (s ?? "").normalize("NFKC").replace(/\s+/g, " ").trim();
const clip = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);

/** A plain name: short enough, nothing odd left in it. */
function clean(s: string, max: number): boolean {
  return s.length > 0 && s.length <= max && !RESIDUE.test(s) && normalize(s) !== "";
}

/** The choice text for a track and whether it may be an answer. */
export function quizName(t: NameSource): QuizName {
  const thumb = t.thumbnailUrl ? { thumbnailUrl: t.thumbnailUrl } : {};
  const metaTitle = tidy(t.trackName);
  const metaArtist = tidy(t.artist);
  if (metaTitle && metaArtist) {
    return {
      title: clip(metaTitle, MAX_TITLE_CHARS),
      artist: clip(metaArtist, MAX_ARTIST_CHARS),
      confident: true,
      script: scriptOf(metaTitle, metaArtist),
      ...thumb,
    };
  }
  const parsed = analyzeTitle(t.title, t.channel);
  const title = metaTitle || tidy(parsed.track) || tidy(t.title);
  const artist = metaArtist || tidy(parsed.artist);
  const confident =
    clean(title, MAX_TITLE_CHARS) &&
    clean(artist, MAX_ARTIST_CHARS) &&
    !(parsed.artistLoose && !metaArtist) &&
    normalize(title) !== normalize(artist);
  return {
    title: clip(title, MAX_TITLE_CHARS),
    artist: clip(artist, MAX_ARTIST_CHARS),
    confident,
    script: scriptOf(title, artist),
    ...thumb,
  };
}

/** Comparison keys: two choices with the same song name (or, for "same artist" checks, artist) are the same. */
export const titleKey = (n: Pick<QuizName, "title">): string => normalize(n.title);
export const artistKey = (n: Pick<QuizName, "artist">): string => normalize(n.artist);
/** One song (name and artist): a cover by another artist is another song. Empty when the name is. */
export const songKey = (n: Pick<QuizName, "title" | "artist">): string => {
  const title = titleKey(n);
  return title ? `${title}\u0000${artistKey(n)}` : "";
};
