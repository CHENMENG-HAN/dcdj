import type { Locale } from "../messages.js";
import type { SubtitleTrack } from "../musicClient.js";
import type { LyricLine } from "./lrc.js";

const TIMEDTEXT_HOSTS = new Set(["www.youtube.com", "youtube.com", "video.google.com"]);
const FETCH_TIMEOUT_MS = 5_000;
const MAX_BODY_BYTES = 1_048_576; // 1 MB
/** Lines containing only music-note glyphs and whitespace are ignored as noise. */
const MUSIC_NOTE_ONLY = /^[♪♫♩♬🎵🎶\s]+$/u;

interface Json3Seg {
  utf8?: unknown;
}

interface Json3Event {
  tStartMs?: unknown;
  segs?: unknown;
}

interface Json3Doc {
  events?: unknown;
}

const collapseWhitespace = (text: string): string => text.replace(/[\r\n]+/g, " ").replace(/\s+/g, " ").trim();

const isNoise = (text: string): boolean => text.length === 0 || MUSIC_NOTE_ONLY.test(text);

function dedupeAndSort(lines: LyricLine[]): LyricLine[] {
  const sorted = lines.slice().sort((a, b) => a.timeMs - b.timeMs);
  const out: LyricLine[] = [];
  for (const line of sorted) {
    const prev = out.at(-1);
    if (prev && prev.text === line.text) continue;
    out.push(line);
  }
  return out;
}

/**
 * Parse YouTube's `json3` timedtext format (`events[].tStartMs` + joined `segs[].utf8`).
 * Normalizes whitespace, strips empty or music-note-only noise, deduplicates consecutive
 * identical lines, and sorts by `timeMs`.
 */
export function parseJson3(raw: string): LyricLine[] {
  let doc: Json3Doc;
  try {
    doc = JSON.parse(raw) as Json3Doc;
  } catch {
    return [];
  }
  if (!doc || typeof doc !== "object" || !Array.isArray(doc.events)) return [];

  const lines: LyricLine[] = [];
  for (const ev of doc.events as Json3Event[]) {
    if (!ev || typeof ev !== "object") continue;
    if (typeof ev.tStartMs !== "number" || !Number.isFinite(ev.tStartMs)) continue;
    if (!Array.isArray(ev.segs)) continue;
    const rawText = (ev.segs as Json3Seg[]).map((s) => (s && typeof s.utf8 === "string" ? s.utf8 : "")).join("");
    const text = collapseWhitespace(rawText);
    if (isNoise(text)) continue;
    lines.push({ timeMs: Math.max(0, Math.round(ev.tStartMs)), text });
  }
  return dedupeAndSort(lines);
}

const VTT_TIMING = /^(?:(\d+):)?(\d{2}):(\d{2})[.,](\d{3})\s+-->\s+(?:(\d+):)?(\d{2}):(\d{2})[.,](\d{3})(?:\s|$)/;

function parseVttTimestamp(hours: string | undefined, mins: string, secs: string, millis: string): number {
  const h = hours ? Number(hours) : 0;
  const m = Number(mins);
  const s = Number(secs);
  const ms = Number(millis);
  return ((h * 60 + m) * 60 + s) * 1000 + ms;
}

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'");
}

function cleanVttCueText(rows: string[]): string {
  const joined = rows.join(" ");
  const stripped = joined.replace(/<[^>]*>/g, "");
  return collapseWhitespace(decodeHtmlEntities(stripped));
}

/**
 * Parse WebVTT subtitles into sorted `LyricLine[]`. Skips `NOTE` / `STYLE` / `REGION` blocks,
 * strips inline tags (`<c>`, `<00:01.000>`, etc.), decodes basic HTML entities, strips noise,
 * and deduplicates consecutive identical lines.
 */
export function parseVtt(raw: string): LyricLine[] {
  const rows = raw.replace(/^\uFEFF/, "").split(/\r\n|\r|\n/);
  const lines: LyricLine[] = [];
  let i = 0;

  while (i < rows.length) {
    const line = rows[i]!.trim();
    if (!line || line.startsWith("WEBVTT")) {
      i++;
      continue;
    }
    if (/^(NOTE|STYLE|REGION)(?:\s|$)/.test(line)) {
      i++;
      while (i < rows.length && rows[i]!.trim() !== "") i++;
      continue;
    }
    let m = VTT_TIMING.exec(line);
    if (!m && i + 1 < rows.length) {
      // Optional cue identifier line precedes the timing line.
      const next = rows[i + 1]!.trim();
      const nextMatch = VTT_TIMING.exec(next);
      if (nextMatch) {
        m = nextMatch;
        i++;
      }
    }
    if (!m) {
      i++;
      continue;
    }
    const timeMs = parseVttTimestamp(m[1], m[2]!, m[3]!, m[4]!);
    i++;
    const cueRows: string[] = [];
    while (i < rows.length && rows[i]!.trim() !== "") {
      cueRows.push(rows[i]!);
      i++;
    }
    const text = cleanVttCueText(cueRows);
    if (!isNoise(text)) lines.push({ timeMs, text });
  }
  return dedupeAndSort(lines);
}

/** Encode `LyricLine[]` to `[mm:ss.xx]text` LRC lines so SQLite storage round-trips through `parseLrc`. */
export function formatLrc(lines: readonly LyricLine[]): string {
  return lines
    .map((l) => {
      const totalCs = Math.round(Math.max(0, l.timeMs) / 10);
      const mm = Math.floor(totalCs / 6000);
      const ss = Math.floor((totalCs % 6000) / 100);
      const xx = totalCs % 100;
      const tag = `[${String(mm).padStart(2, "0")}:${String(ss).padStart(2, "0")}.${String(xx).padStart(2, "0")}]`;
      return `${tag}${collapseWhitespace(l.text)}`;
    })
    .join("\n");
}

function normLang(lang: string): string {
  return lang.trim().toLowerCase().replace(/_/g, "-");
}

const isPrefix = (lang: string, prefix: string): boolean => lang === prefix || lang.startsWith(`${prefix}-`);

/** Pick the best subtitle track `lang` for the viewer's locale, or null when empty. */
export function pickSubtitleLang(tracks: readonly { lang: string; name: string }[], locale: Locale): string | null {
  if (tracks.length === 0) return null;
  const prefs: ((lang: string) => boolean)[] =
    locale === "zh-TW"
      ? [
          (l) => isPrefix(l, "zh-hant") || isPrefix(l, "zh-tw") || isPrefix(l, "zh-hk") || isPrefix(l, "zh-mo"),
          (l) => isPrefix(l, "zh-hans") || isPrefix(l, "zh-cn") || isPrefix(l, "zh-sg") || isPrefix(l, "zh"),
          (l) => isPrefix(l, "ja"),
          (l) => isPrefix(l, "ko"),
          (l) => isPrefix(l, "en"),
        ]
      : [
          (l) => isPrefix(l, "en"),
          (l) => isPrefix(l, "ja"),
          (l) => isPrefix(l, "ko"),
          (l) => isPrefix(l, "zh"),
        ];

  for (const match of prefs) {
    const found = tracks.find((t) => match(normLang(t.lang)));
    if (found) return found.lang;
  }
  return tracks[0]!.lang;
}

/** Validate a YouTube timedtext URL against the strict HTTPS host & path allowlist (SSRF safety). */
export function isAllowedSubtitleUrl(raw: string): URL | null {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  if (url.username || url.password) return null;
  if (url.port && url.port !== "443") return null;
  if (!TIMEDTEXT_HOSTS.has(url.hostname.toLowerCase())) return null;
  if (!url.pathname.startsWith("/api/timedtext") && !url.pathname.startsWith("/timedtext")) return null;
  return url;
}

export type FetchSubtitleResult =
  | { kind: "ok"; lines: LyricLine[] }
  | { kind: "empty" }
  | { kind: "error" };

async function readBodyLimited(res: Response): Promise<{ ok: true; text: string } | { ok: false }> {
  const declared = Number(res.headers?.get?.("content-length") ?? 0);
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
    await res.body?.cancel().catch(() => undefined);
    return { ok: false };
  }
  try {
    if (res.body && typeof res.body.getReader === "function") {
      const reader = res.body.getReader();
      const chunks: Buffer[] = [];
      let total = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.length;
        if (total > MAX_BODY_BYTES) {
          await reader.cancel().catch(() => undefined);
          return { ok: false };
        }
        chunks.push(Buffer.from(value));
      }
      return { ok: true, text: Buffer.concat(chunks, total).toString("utf8") };
    }
    const text = await res.text();
    return Buffer.byteLength(text, "utf8") > MAX_BODY_BYTES ? { ok: false } : { ok: true, text };
  } catch {
    return { ok: false };
  }
}

/**
 * Fetch and parse one YouTube subtitle track safely (allowlisted HTTPS host/path, no redirects,
 * 5 s timeout, 1 MB cap). Returns `ok` with >= 2 non-empty lines, `empty` for a 200 response
 * with < 2 non-empty lines, or `error` for invalid URLs, network failures, non-2xx, or > 1 MB.
 */
export async function fetchSubtitleTrack(track: SubtitleTrack, fetchImpl: typeof fetch = fetch): Promise<FetchSubtitleResult> {
  const url = isAllowedSubtitleUrl(track.url);
  if (!url) return { kind: "error" };

  let res: Response;
  try {
    res = await fetchImpl(url, { redirect: "error", signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  } catch {
    return { kind: "error" };
  }
  if (!res.ok) {
    await res.body?.cancel?.().catch(() => undefined);
    return { kind: "error" };
  }
  const body = await readBodyLimited(res);
  if (!body.ok) return { kind: "error" };

  const trimmed = body.text.trimStart();
  if (!trimmed) return { kind: "empty" };
  const lines =
    track.ext === "json3" || (track.ext !== "vtt" && trimmed.startsWith("{"))
      ? parseJson3(body.text)
      : parseVtt(body.text);

  const nonEmpty = lines.filter((l) => l.text.trim() !== "").length;
  return nonEmpty >= 2 ? { kind: "ok", lines } : { kind: "empty" };
}
