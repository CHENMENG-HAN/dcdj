import type BetterSqlite3 from "better-sqlite3";
import type { SubtitleTrack } from "../musicClient.js";

/** The cache holds at most this many songs; the oldest rows go first. */
export const LYRICS_CACHE_LIMIT = 20_000;
/** Reserved empty `lang` value for the per-video YouTube CC track-list metadata row. */
const YT_META_LANG = "";

export type CacheStatus = "synced" | "plain" | "instrumental" | "none" | "reported";
export type YoutubeSubtitleStatus = "synced" | "none" | "reported";

export interface CachedYoutubeSubtitle {
  url: string;
  lang: string;
  name: string;
  status: YoutubeSubtitleStatus;
  /** LRC text when `status === "synced"`. */
  synced: string | null;
  /** ms since epoch */
  fetchedAt: number;
}

export interface CachedYoutubeMeta {
  tracks: SubtitleTrack[];
  fetchedAt: number;
}

interface YtRow {
  url: string;
  lang: string;
  name: string;
  status: string;
  synced: string | null;
  fetched_at: number;
}

/** YouTube manual subtitle track metadata and parsed LRC cache. Table `youtube_subtitles_cache`. */
export class YoutubeSubtitlesCache {
  constructor(
    private readonly db: BetterSqlite3.Database,
    private readonly limit = LYRICS_CACHE_LIMIT,
  ) {}

  getMeta(url: string): CachedYoutubeMeta | null {
    const r = this.db
      .prepare("SELECT synced, fetched_at FROM youtube_subtitles_cache WHERE url = ? AND lang = ?")
      .get(url, YT_META_LANG) as { synced: string | null; fetched_at: number } | undefined;
    if (!r || r.synced === null) return null;
    try {
      const parsed = JSON.parse(r.synced) as unknown;
      if (!Array.isArray(parsed)) return null;
      return { tracks: parsed as SubtitleTrack[], fetchedAt: r.fetched_at };
    } catch {
      return null;
    }
  }

  putMeta(url: string, tracks: readonly SubtitleTrack[], fetchedAt: number): void {
    this.upsert(url, YT_META_LANG, "", "meta", JSON.stringify(tracks), fetchedAt);
  }

  getTrack(url: string, lang: string): CachedYoutubeSubtitle | null {
    if (!lang) return null;
    const r = this.db
      .prepare("SELECT * FROM youtube_subtitles_cache WHERE url = ? AND lang = ?")
      .get(url, lang) as YtRow | undefined;
    if (!r || (r.status !== "synced" && r.status !== "none" && r.status !== "reported")) return null;
    return {
      url: r.url,
      lang: r.lang,
      name: r.name,
      status: r.status,
      synced: r.synced,
      fetchedAt: r.fetched_at,
    };
  }

  putTrack(row: CachedYoutubeSubtitle): void {
    if (!row.lang) return;
    this.upsert(row.url, row.lang, row.name, row.status, row.synced, row.fetchedAt);
  }

  reportTrack(url: string, lang: string, fetchedAt: number): void {
    if (!lang) return;
    const existing = this.getTrack(url, lang);
    this.upsert(url, lang, existing?.name ?? "", "reported", null, fetchedAt);
  }

  count(): number {
    return (this.db.prepare("SELECT COUNT(*) AS n FROM youtube_subtitles_cache").get() as { n: number }).n;
  }

  private upsert(url: string, lang: string, name: string, status: string, synced: string | null, fetchedAt: number): void {
    this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT OR REPLACE INTO youtube_subtitles_cache (url, lang, name, status, synced, fetched_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run(url, lang, name, status, synced, fetchedAt);
      this.db
        .prepare(
          `DELETE FROM youtube_subtitles_cache
           WHERE rowid IN (
             SELECT rowid FROM youtube_subtitles_cache
             WHERE status != 'reported'
             ORDER BY fetched_at ASC, rowid ASC
             LIMIT max(0, (SELECT COUNT(*) FROM youtube_subtitles_cache WHERE status != 'reported') - ?)
           )`,
        )
        .run(this.limit);
    })();
  }
}

export interface CachedLyrics {
  /** The track's url (a Spotify track keeps its Spotify url). */
  url: string;
  status: CacheStatus;
  lrclibId: number | null;
  trackName: string;
  artistName: string;
  /** LRC text. */
  synced: string | null;
  plain: string | null;
  /** ms since epoch */
  fetchedAt: number;
  /** `none` only: ask again after this long instead of the usual 7 days (a lookup that had little to go on). */
  recheckAfterMs: number | null;
}

interface Row {
  url: string;
  status: CacheStatus;
  lrclib_id: number | null;
  track_name: string;
  artist_name: string;
  synced: string | null;
  plain: string | null;
  fetched_at: number;
  recheck_after_ms: number | null;
}

/** Lyrics already fetched from LRCLIB, shared by every server and listener. Table `lyrics_cache`. */
export class LyricsCache {
  readonly youtube: YoutubeSubtitlesCache;

  constructor(
    private readonly db: BetterSqlite3.Database,
    private readonly limit = LYRICS_CACHE_LIMIT,
  ) {
    this.youtube = new YoutubeSubtitlesCache(db, limit);
  }

  getMeta(url: string): CachedYoutubeMeta | null {
    return this.youtube.getMeta(url);
  }

  putMeta(url: string, tracks: readonly SubtitleTrack[], fetchedAt: number): void {
    this.youtube.putMeta(url, tracks, fetchedAt);
  }

  getTrack(url: string, lang: string): CachedYoutubeSubtitle | null {
    return this.youtube.getTrack(url, lang);
  }

  putTrack(row: CachedYoutubeSubtitle): void {
    this.youtube.putTrack(row);
  }

  reportTrack(url: string, lang: string, fetchedAt: number): void {
    this.youtube.reportTrack(url, lang, fetchedAt);
  }

  get(url: string): CachedLyrics | null {
    const r = this.db.prepare("SELECT * FROM lyrics_cache WHERE url = ?").get(url) as Row | undefined;
    return r
      ? { url: r.url, status: r.status, lrclibId: r.lrclib_id, trackName: r.track_name, artistName: r.artist_name, synced: r.synced, plain: r.plain, fetchedAt: r.fetched_at, recheckAfterMs: r.recheck_after_ms }
      : null;
  }

  /** Inserts or replaces, then drops the oldest rows beyond the limit. Reported rows are neither counted nor dropped: forgetting one would bring the wrong lyrics back. */
  put(row: CachedLyrics): void {
    this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT OR REPLACE INTO lyrics_cache (url, status, lrclib_id, track_name, artist_name, synced, plain, fetched_at, recheck_after_ms)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(row.url, row.status, row.lrclibId, row.trackName, row.artistName, row.synced, row.plain, row.fetchedAt, row.recheckAfterMs);
      this.db
        .prepare("DELETE FROM lyrics_cache WHERE url IN (SELECT url FROM lyrics_cache WHERE status != 'reported' ORDER BY fetched_at ASC, rowid ASC LIMIT max(0, (SELECT COUNT(*) FROM lyrics_cache WHERE status != 'reported') - ?))")
        .run(this.limit);
    })();
  }

  count(): number {
    return (this.db.prepare("SELECT COUNT(*) AS n FROM lyrics_cache").get() as { n: number }).n;
  }
}
