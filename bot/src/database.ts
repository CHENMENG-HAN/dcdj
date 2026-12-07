import { mkdirSync } from "node:fs";
import path from "node:path";
import BetterSqlite3 from "better-sqlite3";
import { FavoritesStore } from "./favorites.js";
import { LyricsCache } from "./lyrics/cache.js";
import type { LoopMode, TrackInfo } from "./musicClient.js";
import { PlaylistStore } from "./playlists.js";
import { QuizStore } from "./quiz/store.js";
import { RadioStore } from "./radio/store.js";
import { HOME_SECTIONS, type GuildSettings, type HomeSectionId, type UserPrefs } from "./settings.js";

/** At most this many history rows are kept per guild (oldest pruned on insert). */
export const HISTORY_LIMIT = 1000;

/** Ordered migrations; `PRAGMA user_version` holds how many have been applied. Append only. */
const MIGRATIONS: string[] = [
  `
  CREATE TABLE history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id TEXT NOT NULL,
    title TEXT NOT NULL,
    url TEXT NOT NULL,
    duration_ms INTEGER NOT NULL DEFAULT 0,
    thumbnail_url TEXT NOT NULL DEFAULT '',
    requested_by TEXT NOT NULL,
    played_at INTEGER NOT NULL
  );
  CREATE INDEX history_guild_id ON history (guild_id, id DESC);
  CREATE INDEX history_guild_user ON history (guild_id, requested_by, id DESC);

  CREATE TABLE saved_queue (
    guild_id TEXT PRIMARY KEY,
    voice_channel_id TEXT NOT NULL,
    current_json TEXT,
    position_ms INTEGER NOT NULL DEFAULT 0,
    upcoming_json TEXT NOT NULL DEFAULT '[]',
    loop_mode TEXT NOT NULL DEFAULT 'LOOP_OFF',
    volume INTEGER NOT NULL DEFAULT 100,
    resumable INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL
  );
  `,
  `
  CREATE TABLE user_prefs (
    user_id TEXT PRIMARY KEY,
    theme TEXT NOT NULL DEFAULT 'system',
    locale TEXT NOT NULL DEFAULT 'system',
    up_next_open INTEGER NOT NULL DEFAULT 0
  );

  -- NULL default_volume / idle_leave_seconds mean "follow the instance default".
  CREATE TABLE guild_settings (
    guild_id TEXT PRIMARY KEY,
    dj_enabled INTEGER NOT NULL DEFAULT 0,
    dj_role_id TEXT,
    autoplay INTEGER NOT NULL DEFAULT 0,
    default_volume INTEGER,
    idle_leave_seconds INTEGER,
    loudnorm INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE instance_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  `,
  `
  -- User playlists (owned by a Discord user, shared across servers). Times are ms since epoch;
  -- positions are dense (0..n-1) and renumbered on every remove or move.
  CREATE TABLE playlists (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    owner_id TEXT NOT NULL,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX playlists_owner ON playlists (owner_id, updated_at DESC);

  CREATE TABLE playlist_tracks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    playlist_id INTEGER NOT NULL REFERENCES playlists (id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    title TEXT NOT NULL,
    url TEXT NOT NULL,
    duration_ms INTEGER NOT NULL DEFAULT 0,
    thumbnail_url TEXT NOT NULL DEFAULT '',
    search_query TEXT NOT NULL DEFAULT '',
    added_at INTEGER NOT NULL,
    UNIQUE (playlist_id, url)
  );
  CREATE INDEX playlist_tracks_order ON playlist_tracks (playlist_id, position);
  `,
  `
  -- Lyrics fetched from LRCLIB, keyed by the track's url. status is synced | plain | instrumental |
  -- none | reported; synced holds the LRC text. fetched_at is ms since epoch (indexed to evict the oldest).
  CREATE TABLE lyrics_cache (
    url TEXT PRIMARY KEY,
    status TEXT NOT NULL,
    lrclib_id INTEGER,
    track_name TEXT NOT NULL DEFAULT '',
    artist_name TEXT NOT NULL DEFAULT '',
    synced TEXT,
    plain TEXT,
    fetched_at INTEGER NOT NULL
  );
  CREATE INDEX lyrics_cache_fetched ON lyrics_cache (fetched_at);
  `,
  `
  -- A "none" row is normally asked again after 7 days; a lookup that only had a title to go on says sooner (ms). NULL = the usual.
  ALTER TABLE lyrics_cache ADD COLUMN recheck_after_ms INTEGER;
  `,
  `
  -- A playlist its owner made visible to the members of a guild. Kept when the owner leaves the guild.
  CREATE TABLE playlist_shares (
    playlist_id INTEGER NOT NULL REFERENCES playlists (id) ON DELETE CASCADE,
    guild_id TEXT NOT NULL,
    shared_at INTEGER NOT NULL,
    PRIMARY KEY (playlist_id, guild_id)
  );
  CREATE INDEX playlist_shares_guild ON playlist_shares (guild_id);
  `,
  `
  -- M17: full-screen background style, intensity (0..100) and speed (0..300, 100 = 1x).
  ALTER TABLE user_prefs ADD COLUMN fx_style TEXT NOT NULL DEFAULT 'liquid';
  ALTER TABLE user_prefs ADD COLUMN fx_intensity INTEGER NOT NULL DEFAULT 80;
  ALTER TABLE user_prefs ADD COLUMN fx_speed INTEGER NOT NULL DEFAULT 100;
  `,
  `
  -- M15: one row per counted play (charts). listened_ms is NULL when unknown (rows imported from history).
  CREATE TABLE plays (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id TEXT NOT NULL,
    url TEXT NOT NULL,
    title TEXT NOT NULL,
    thumbnail_url TEXT NOT NULL DEFAULT '',
    duration_ms INTEGER NOT NULL DEFAULT 0,
    requested_by TEXT NOT NULL,
    played_at INTEGER NOT NULL,
    listened_ms INTEGER
  );
  CREATE INDEX plays_guild_time ON plays (guild_id, played_at);
  CREATE INDEX plays_guild_url ON plays (guild_id, url);
  CREATE INDEX plays_guild_user ON plays (guild_id, requested_by, played_at);
  INSERT INTO plays (guild_id, url, title, thumbnail_url, duration_ms, requested_by, played_at, listened_ms)
    SELECT guild_id, url, title, thumbnail_url, duration_ms, requested_by, played_at, NULL FROM history ORDER BY id;
  ALTER TABLE guild_settings ADD COLUMN show_requester_chart INTEGER NOT NULL DEFAULT 1;
  `,
  `
  -- The default full-screen background became "classic". SQLite cannot change a column default, so new rows set it
  -- on insert (setUserPrefs); rows that only had the old default are moved over (a deliberate "liquid" can't be told apart).
  UPDATE user_prefs SET fx_style = 'classic' WHERE fx_style = 'liquid';
  `,
  `
  -- M18: per-user liked songs (shared across guilds).
  CREATE TABLE user_favorites (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL,
    title TEXT NOT NULL,
    url TEXT NOT NULL,
    duration_ms INTEGER NOT NULL DEFAULT 0,
    thumbnail_url TEXT NOT NULL DEFAULT '',
    search_query TEXT NOT NULL DEFAULT '',
    liked_at INTEGER NOT NULL,
    UNIQUE (user_id, url)
  );
  CREATE INDEX user_favorites_user_liked ON user_favorites (user_id, liked_at DESC, id DESC);
  `,
  `
  -- M20: YouTube manual subtitle tracks and fetched lyrics cache. lang = '' holds the track-list metadata row.
  CREATE TABLE youtube_subtitles_cache (
    url TEXT NOT NULL,
    lang TEXT NOT NULL,
    name TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL,
    synced TEXT,
    fetched_at INTEGER NOT NULL,
    PRIMARY KEY (url, lang)
  );
  CREATE INDEX yt_subs_fetched ON youtube_subtitles_cache (fetched_at);
  `,
  `
  -- M18+: share a user's liked songs to selected guilds (same visibility rules as playlist_shares).
  CREATE TABLE favorite_shares (
    user_id TEXT NOT NULL,
    guild_id TEXT NOT NULL,
    shared_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, guild_id)
  );
  CREATE INDEX favorite_shares_guild ON favorite_shares (guild_id);
  `,
  `
  -- M19: custom order and hidden sections on the home page. NULL means the default order / none hidden.
  ALTER TABLE user_prefs ADD COLUMN home_order_json TEXT;
  ALTER TABLE user_prefs ADD COLUMN home_hidden_json TEXT;
  `,
  `
  -- M23: whether liking a track shares a room activity item when in the bot's voice channel (NULL = true).
  ALTER TABLE user_prefs ADD COLUMN share_like_activity INTEGER;
  `,
  `
  -- M24: radio station pools (flat playlist entries, refreshed in the background) and tracks that failed to start.
  CREATE TABLE radio_pool (
    station_id TEXT NOT NULL,
    position INTEGER NOT NULL,
    url TEXT NOT NULL,
    title TEXT NOT NULL,
    duration_ms INTEGER NOT NULL,
    thumbnail_url TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (station_id, position)
  );
  CREATE TABLE radio_pool_meta (
    station_id TEXT PRIMARY KEY,
    refreshed_at INTEGER NOT NULL
  );
  CREATE TABLE radio_blacklist (
    url TEXT PRIMARY KEY,
    until INTEGER NOT NULL
  );
  `,
  `
  -- M24: which sources a pool was built from, so a station whose playlists changed is rebuilt without waiting for it to age.
  ALTER TABLE radio_pool_meta ADD COLUMN sources TEXT NOT NULL DEFAULT '';
  `,
  `
  -- M25a: long-term music quiz results per guild and player (not quiz_stats: the M22 table of that name is dropped on renumbering).
  CREATE TABLE quiz_player_stats (
    guild_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    games INTEGER NOT NULL DEFAULT 0,
    wins INTEGER NOT NULL DEFAULT 0,
    points INTEGER NOT NULL DEFAULT 0,
    rounds INTEGER NOT NULL DEFAULT 0,
    correct INTEGER NOT NULL DEFAULT 0,
    correct_ms INTEGER NOT NULL DEFAULT 0,
    best_streak INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (guild_id, user_id)
  );
  CREATE INDEX quiz_player_stats_points ON quiz_player_stats (guild_id, points DESC);
  `,
  `
  -- Songs the guild's quiz games already asked about (\`url:<url>\` and \`song:<name key>\`), so new games ask about others first.
  CREATE TABLE quiz_played (
    guild_id TEXT NOT NULL,
    song_key TEXT NOT NULL,
    played_at INTEGER NOT NULL,
    PRIMARY KEY (guild_id, song_key)
  );
  CREATE INDEX quiz_played_recent ON quiz_played (guild_id, played_at DESC);
  `,
];

/**
 * Old migration indices that the removal of M16 (radio) and M22 (quiz) took out of `MIGRATIONS`
 * (commit 115507b): 9 created `radio_stations`, 14 `quiz_stats`, 15 updated `radio_stations`.
 */
const REMOVED_LEGACY_MIGRATIONS = [9, 14, 15] as const;
/** The old index of M23 (`share_like_activity`), now index 13. */
const LEGACY_M23 = 16;

/**
 * The current-numbering `user_version` for a database migrated with the list as it was before
 * 115507b. `hasShareLikeActivity` settles the one ambiguous case: a database left between old
 * versions 14 and 16 that the current code then brought to 14 (M23 is there) versus one that is
 * still at its old version (M23 is not).
 */
export function legacyUserVersion(oldVersion: number, hasShareLikeActivity: boolean): number {
  if (oldVersion > LEGACY_M23) return oldVersion - REMOVED_LEGACY_MIGRATIONS.length;
  if (oldVersion >= 14 && hasShareLikeActivity) return 14;
  return oldVersion - REMOVED_LEGACY_MIGRATIONS.filter((i) => i < oldVersion).length;
}

export interface HistoryInput {
  guildId: string;
  title: string;
  url: string;
  durationMs: number;
  thumbnailUrl: string;
  requestedBy: string;
  playedAt: number;
}

export interface HistoryRow extends HistoryInput {
  id: number;
}

export interface HistoryQuery {
  guildId: string;
  /** Only this user's plays. */
  userId?: string;
  /** Rows older than this id. */
  before?: number;
  limit: number;
}

export interface PlayInput {
  guildId: string;
  url: string;
  title: string;
  thumbnailUrl: string;
  durationMs: number;
  requestedBy: string;
  playedAt: number;
  /** null = unknown. */
  listenedMs: number | null;
}

export type ChartRange = "week" | "month" | "all";

export interface TrackChartRow {
  rank: number;
  url: string;
  title: string;
  thumbnailUrl: string;
  durationMs: number;
  plays: number;
  lastPlayedAt: number;
}

export interface RequesterChartRow {
  rank: number;
  userId: string;
  plays: number;
  listenedMs: number;
}

/** The longest chart. */
export const CHART_LIMIT = 50;
const DAY_MS = 86_400_000;
export const CHART_RANGE_MS: Record<ChartRange, number | null> = { week: 7 * DAY_MS, month: 30 * DAY_MS, all: null };

/** Requesters that are not people: autoplay and the radio (plain `radio`, and `radio:<station>` as below). */
const NON_PEOPLE = ["autoplay", "radio"];
const RADIO_REQUESTERS = "radio:%";

function parseHomeSections(raw: string): HomeSectionId[] | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    const out: HomeSectionId[] = [];
    for (const item of parsed) {
      if (typeof item === "string" && (HOME_SECTIONS as readonly string[]).includes(item) && !out.includes(item as HomeSectionId)) {
        out.push(item as HomeSectionId);
      }
    }
    return out;
  } catch {
    return null;
  }
}

/** Standard competition ranking (1, 1, 3) over rows already sorted by `key` descending. */
function ranked<T>(rows: T[], key: (r: T) => number): (T & { rank: number })[] {
  let rank = 0;
  return rows.map((r, i) => {
    if (i === 0 || key(r) !== key(rows[i - 1]!)) rank = i + 1;
    return { ...r, rank };
  });
}

export interface SavedSnapshot {
  guildId: string;
  voiceChannelId: string;
  current: TrackInfo | null;
  positionMs: number;
  upcoming: TrackInfo[];
  loopMode: LoopMode;
  volume: number;
  resumable: boolean;
  /** ms since epoch */
  updatedAt: number;
}

interface SavedRow {
  guild_id: string;
  voice_channel_id: string;
  current_json: string | null;
  position_ms: number;
  upcoming_json: string;
  loop_mode: LoopMode;
  volume: number;
  resumable: number;
  updated_at: number;
}

interface HistoryDbRow {
  id: number;
  guild_id: string;
  title: string;
  url: string;
  duration_ms: number;
  thumbnail_url: string;
  requested_by: string;
  played_at: number;
}

const toHistory = (r: HistoryDbRow): HistoryRow => ({
  id: r.id,
  guildId: r.guild_id,
  title: r.title,
  url: r.url,
  durationMs: r.duration_ms,
  thumbnailUrl: r.thumbnail_url,
  requestedBy: r.requested_by,
  playedAt: r.played_at,
});

/** SQLite storage owned by the bot: play history, the saved (resumable) queue, settings and user playlists. */
export class Database {
  private readonly db: BetterSqlite3.Database;
  /** User playlists. */
  readonly playlists: PlaylistStore;
  /** Per-user liked songs. */
  readonly favorites: FavoritesStore;
  /** Lyrics fetched from LRCLIB. */
  readonly lyrics: LyricsCache;
  /** Radio station pools and the broken-track blacklist. */
  readonly radio: RadioStore;
  /** Long-term music quiz results. */
  readonly quiz: QuizStore;

  /** `file` is a path or ":memory:". The parent directory is created. */
  constructor(file: string) {
    if (file !== ":memory:") mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
    try {
      this.db = new BetterSqlite3(file);
    } catch (e) {
      throw new Error(`cannot open database at ${file}: ${(e as Error).message} (check that the directory is writable)`);
    }
    this.db.pragma("journal_mode = WAL");
    this.db.pragma("foreign_keys = ON"); // playlist tracks go with their playlist
    this.migrate();
    this.playlists = new PlaylistStore(this.db);
    this.favorites = new FavoritesStore(this.db);
    this.lyrics = new LyricsCache(this.db);
    this.radio = new RadioStore(this.db);
    this.quiz = new QuizStore(this.db);
  }

  private migrate(): void {
    this.renumberLegacy();
    const current = this.db.pragma("user_version", { simple: true }) as number;
    for (let v = current; v < MIGRATIONS.length; v++) {
      this.db.transaction(() => {
        this.db.exec(MIGRATIONS[v]!);
        this.db.pragma(`user_version = ${v + 1}`);
      })();
    }
  }

  /**
   * A database still carrying the removed M16/M22 tables was numbered with the old migration list:
   * renumber it (see `legacyUserVersion`) and drop those tables, which also marks it as done.
   */
  private renumberLegacy(): void {
    const legacy = this.db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'radio_stations'").get();
    if (!legacy) return;
    const old = this.db.pragma("user_version", { simple: true }) as number;
    const columns = this.db.pragma("table_info(user_prefs)") as { name: string }[];
    const version = legacyUserVersion(old, columns.some((c) => c.name === "share_like_activity"));
    this.db.transaction(() => {
      this.db.exec("DROP TABLE IF EXISTS guild_radio; DROP TABLE IF EXISTS radio_stations; DROP TABLE IF EXISTS quiz_stats;");
      this.db.pragma(`user_version = ${version}`);
    })();
  }

  get schemaVersion(): number {
    return this.db.pragma("user_version", { simple: true }) as number;
  }

  close(): void {
    this.db.close();
  }

  // ---------------- history ----------------

  addHistory(h: HistoryInput): number {
    const id = this.db.transaction(() => {
      const info = this.db
        .prepare("INSERT INTO history (guild_id, title, url, duration_ms, thumbnail_url, requested_by, played_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .run(h.guildId, h.title, h.url, h.durationMs, h.thumbnailUrl, h.requestedBy, h.playedAt);
      this.db
        .prepare("DELETE FROM history WHERE guild_id = ? AND id <= (SELECT id FROM history WHERE guild_id = ? ORDER BY id DESC LIMIT 1 OFFSET ?)")
        .run(h.guildId, h.guildId, HISTORY_LIMIT);
      return Number(info.lastInsertRowid);
    })();
    return id;
  }

  /** Newest first. */
  listHistory(q: HistoryQuery): HistoryRow[] {
    const where = ["guild_id = ?"];
    const args: (string | number)[] = [q.guildId];
    if (q.userId !== undefined) {
      where.push("requested_by = ?");
      args.push(q.userId);
    }
    if (q.before !== undefined) {
      where.push("id < ?");
      args.push(q.before);
    }
    args.push(q.limit);
    return (this.db.prepare(`SELECT * FROM history WHERE ${where.join(" AND ")} ORDER BY id DESC LIMIT ?`).all(...args) as HistoryDbRow[]).map(toHistory);
  }

  /** Newest first, one row per url (the latest play of it). */
  listRecentDistinct(guildId: string, limit: number): HistoryRow[] {
    return (
      this.db
        .prepare("SELECT * FROM history WHERE guild_id = ? AND id IN (SELECT MAX(id) FROM history WHERE guild_id = ? GROUP BY url) ORDER BY id DESC LIMIT ?")
        .all(guildId, guildId, limit) as HistoryDbRow[]
    ).map(toHistory);
  }

  getHistory(guildId: string, id: number): HistoryRow | null {
    const r = this.db.prepare("SELECT * FROM history WHERE guild_id = ? AND id = ?").get(guildId, id) as HistoryDbRow | undefined;
    return r ? toHistory(r) : null;
  }

  // ---------------- plays (charts) ----------------

  addPlay(p: PlayInput): void {
    this.db
      .prepare("INSERT INTO plays (guild_id, url, title, thumbnail_url, duration_ms, requested_by, played_at, listened_ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .run(p.guildId, p.url, p.title, p.thumbnailUrl, p.durationMs, p.requestedBy, p.playedAt, p.listenedMs === null ? null : Math.round(p.listenedMs));
  }

  /** Most played urls (ties: the more recently played first), up to CHART_LIMIT. Title, thumbnail and duration come from the newest play of the url. */
  trackChart(guildId: string, range: ChartRange, now: number): TrackChartRow[] {
    const span = CHART_RANGE_MS[range];
    const since = span === null ? -1 : now - span;
    const rows = this.db
      .prepare(
        `SELECT p.url AS url, p.title AS title, p.thumbnail_url AS thumbnailUrl, p.duration_ms AS durationMs, c.plays AS plays, c.last AS lastPlayedAt
           FROM (SELECT url, COUNT(*) AS plays, MAX(played_at) AS last, MAX(id) AS last_id FROM plays WHERE guild_id = ? AND played_at >= ? GROUP BY url) c
           JOIN plays p ON p.id = c.last_id
          ORDER BY c.plays DESC, c.last DESC, c.last_id DESC LIMIT ?`,
      )
      .all(guildId, since, CHART_LIMIT) as Omit<TrackChartRow, "rank">[];
    return ranked(rows, (r) => r.plays);
  }

  /** Most active requesters (autoplay excluded), up to CHART_LIMIT. */
  requesterChart(guildId: string, range: ChartRange, now: number): RequesterChartRow[] {
    const span = CHART_RANGE_MS[range];
    const since = span === null ? -1 : now - span;
    const rows = this.db
      .prepare(
        `SELECT requested_by AS userId, COUNT(*) AS plays, COALESCE(SUM(listened_ms), 0) AS listenedMs
           FROM plays WHERE guild_id = ? AND played_at >= ? AND requested_by NOT IN (${NON_PEOPLE.map(() => "?").join(", ")}) AND requested_by NOT LIKE ?
          GROUP BY requested_by ORDER BY plays DESC, MAX(played_at) DESC, requested_by LIMIT ?`,
      )
      .all(guildId, since, ...NON_PEOPLE, RADIO_REQUESTERS, CHART_LIMIT) as Omit<RequesterChartRow, "rank">[];
    return ranked(rows, (r) => r.plays);
  }

  /** The newest play of `url` in the guild (what the chart shows for it), or null. */
  getPlayByUrl(guildId: string, url: string): { url: string; title: string; thumbnailUrl: string; durationMs: number } | null {
    const r = this.db
      .prepare("SELECT url, title, thumbnail_url AS thumbnailUrl, duration_ms AS durationMs FROM plays WHERE guild_id = ? AND url = ? ORDER BY id DESC LIMIT 1")
      .get(guildId, url) as { url: string; title: string; thumbnailUrl: string; durationMs: number } | undefined;
    return r ?? null;
  }

  // ---------------- Spotify covers ----------------

  /**
   * Spotify track urls kept in playlists or liked songs without a cover (Spotify playlists list none),
   * in url order after `after`, at most `limit`.
   */
  spotifyUrlsWithoutCover(after: string, limit: number): string[] {
    const where = "thumbnail_url = '' AND url LIKE 'https://open.spotify.com/track/%' AND url > ?";
    const rows = this.db
      .prepare(`SELECT url FROM playlist_tracks WHERE ${where} UNION SELECT url FROM user_favorites WHERE ${where} ORDER BY url LIMIT ?`)
      .all(after, after, limit) as { url: string }[];
    return rows.map((r) => r.url);
  }

  /** Fills in the cover of every playlist and liked-songs entry of `url` that has none. */
  setMissingCover(url: string, thumbnailUrl: string): void {
    this.db.transaction(() => {
      this.db.prepare("UPDATE playlist_tracks SET thumbnail_url = ? WHERE url = ? AND thumbnail_url = ''").run(thumbnailUrl, url);
      this.db.prepare("UPDATE user_favorites SET thumbnail_url = ? WHERE url = ? AND thumbnail_url = ''").run(thumbnailUrl, url);
    })();
  }

  // ---------------- saved queue ----------------

  saveSnapshot(s: SavedSnapshot): void {
    this.db
      .prepare(
        `INSERT INTO saved_queue (guild_id, voice_channel_id, current_json, position_ms, upcoming_json, loop_mode, volume, resumable, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(guild_id) DO UPDATE SET voice_channel_id = excluded.voice_channel_id, current_json = excluded.current_json,
           position_ms = excluded.position_ms, upcoming_json = excluded.upcoming_json, loop_mode = excluded.loop_mode,
           volume = excluded.volume, resumable = excluded.resumable, updated_at = excluded.updated_at`,
      )
      .run(s.guildId, s.voiceChannelId, s.current ? JSON.stringify(s.current) : null, Math.round(s.positionMs), JSON.stringify(s.upcoming), s.loopMode, s.volume, s.resumable ? 1 : 0, s.updatedAt);
  }

  getSnapshot(guildId: string): SavedSnapshot | null {
    const r = this.db.prepare("SELECT * FROM saved_queue WHERE guild_id = ?").get(guildId) as SavedRow | undefined;
    return r ? this.toSnapshot(r) : null;
  }

  /** Every guild's snapshot that is not yet marked resumable (the player was live when last saved). */
  listLiveSnapshots(): SavedSnapshot[] {
    return (this.db.prepare("SELECT * FROM saved_queue WHERE resumable = 0").all() as SavedRow[]).map((r) => this.toSnapshot(r));
  }

  /** Marks an existing snapshot resumable; false when there is none. */
  markResumable(guildId: string): boolean {
    return this.db.prepare("UPDATE saved_queue SET resumable = 1 WHERE guild_id = ?").run(guildId).changes > 0;
  }

  deleteSnapshot(guildId: string): boolean {
    return this.db.prepare("DELETE FROM saved_queue WHERE guild_id = ?").run(guildId).changes > 0;
  }

  /** Delete resumable snapshots last updated before `cutoff` (ms since epoch). */
  purgeResumableBefore(cutoff: number): number {
    return this.db.prepare("DELETE FROM saved_queue WHERE resumable = 1 AND updated_at < ?").run(cutoff).changes;
  }

  // ---------------- settings ----------------

  /** Only what was ever saved; an empty object when the user has no row. */
  getUserPrefs(userId: string): Partial<UserPrefs> {
    const r = this.db.prepare("SELECT theme, locale, up_next_open, fx_style, fx_intensity, fx_speed, home_order_json, home_hidden_json, share_like_activity FROM user_prefs WHERE user_id = ?").get(userId) as
      | {
          theme: UserPrefs["theme"];
          locale: UserPrefs["locale"];
          up_next_open: number;
          fx_style: UserPrefs["fxStyle"];
          fx_intensity: number;
          fx_speed: number;
          home_order_json: string | null;
          home_hidden_json: string | null;
          share_like_activity: number | null;
        }
      | undefined;
    if (!r) return {};
    const out: Partial<UserPrefs> = {
      theme: r.theme,
      locale: r.locale,
      upNextOpen: r.up_next_open === 1,
      fxStyle: r.fx_style,
      fxIntensity: r.fx_intensity,
      fxSpeed: r.fx_speed,
      shareLikeActivity: r.share_like_activity !== 0,
    };
    if (r.home_order_json !== null) {
      const parsed = parseHomeSections(r.home_order_json);
      if (parsed) out.homeOrder = [...parsed, ...HOME_SECTIONS.filter((s) => !parsed.includes(s))];
    }
    if (r.home_hidden_json !== null) {
      const parsed = parseHomeSections(r.home_hidden_json);
      if (parsed) out.homeHidden = parsed;
    }
    return out;
  }

  setUserPrefs(userId: string, p: Partial<UserPrefs>): void {
    this.db.transaction(() => {
      // fx_style's column default is the old "liquid"; the default is now "classic" (DEFAULT_PREFS).
      this.db.prepare("INSERT OR IGNORE INTO user_prefs (user_id, fx_style) VALUES (?, 'classic')").run(userId);
      if (p.theme !== undefined) this.db.prepare("UPDATE user_prefs SET theme = ? WHERE user_id = ?").run(p.theme, userId);
      if (p.locale !== undefined) this.db.prepare("UPDATE user_prefs SET locale = ? WHERE user_id = ?").run(p.locale, userId);
      if (p.upNextOpen !== undefined) this.db.prepare("UPDATE user_prefs SET up_next_open = ? WHERE user_id = ?").run(p.upNextOpen ? 1 : 0, userId);
      if (p.fxStyle !== undefined) this.db.prepare("UPDATE user_prefs SET fx_style = ? WHERE user_id = ?").run(p.fxStyle, userId);
      if (p.fxIntensity !== undefined) this.db.prepare("UPDATE user_prefs SET fx_intensity = ? WHERE user_id = ?").run(p.fxIntensity, userId);
      if (p.fxSpeed !== undefined) this.db.prepare("UPDATE user_prefs SET fx_speed = ? WHERE user_id = ?").run(p.fxSpeed, userId);
      if (p.homeOrder !== undefined) this.db.prepare("UPDATE user_prefs SET home_order_json = ? WHERE user_id = ?").run(JSON.stringify(p.homeOrder), userId);
      if (p.homeHidden !== undefined) this.db.prepare("UPDATE user_prefs SET home_hidden_json = ? WHERE user_id = ?").run(JSON.stringify(p.homeHidden), userId);
      if (p.shareLikeActivity !== undefined) this.db.prepare("UPDATE user_prefs SET share_like_activity = ? WHERE user_id = ?").run(p.shareLikeActivity ? 1 : 0, userId);
    })();
  }

  /** What was stored for the guild; `undefined` fields (and no row) mean "use the default". */
  getGuildSettings(guildId: string): Partial<GuildSettings> | null {
    const r = this.db.prepare("SELECT * FROM guild_settings WHERE guild_id = ?").get(guildId) as
      | { dj_enabled: number; dj_role_id: string | null; autoplay: number; default_volume: number | null; idle_leave_seconds: number | null; loudnorm: number; show_requester_chart: number }
      | undefined;
    if (!r) return null;
    return {
      djEnabled: r.dj_enabled === 1,
      djRoleId: r.dj_role_id,
      autoplay: r.autoplay === 1,
      defaultVolume: r.default_volume ?? undefined,
      idleLeaveSeconds: r.idle_leave_seconds ?? undefined,
      loudnorm: r.loudnorm === 1,
      showRequesterChart: r.show_requester_chart === 1,
    };
  }

  setGuildSettings(guildId: string, p: Partial<GuildSettings>): void {
    this.db.transaction(() => {
      this.db.prepare("INSERT OR IGNORE INTO guild_settings (guild_id) VALUES (?)").run(guildId);
      const set = (column: string, value: string | number | null) => this.db.prepare(`UPDATE guild_settings SET ${column} = ? WHERE guild_id = ?`).run(value, guildId);
      if (p.djEnabled !== undefined) set("dj_enabled", p.djEnabled ? 1 : 0);
      if (p.djRoleId !== undefined) set("dj_role_id", p.djRoleId);
      if (p.autoplay !== undefined) set("autoplay", p.autoplay ? 1 : 0);
      if (p.defaultVolume !== undefined) set("default_volume", p.defaultVolume);
      if (p.idleLeaveSeconds !== undefined) set("idle_leave_seconds", p.idleLeaveSeconds);
      if (p.loudnorm !== undefined) set("loudnorm", p.loudnorm ? 1 : 0);
      if (p.showRequesterChart !== undefined) set("show_requester_chart", p.showRequesterChart ? 1 : 0);
    })();
  }

  listLoudnormGuilds(): string[] {
    return (this.db.prepare("SELECT guild_id FROM guild_settings WHERE loudnorm = 1").all() as { guild_id: string }[]).map((r) => r.guild_id);
  }

  getInstanceValues(): Record<string, number> {
    const out: Record<string, number> = {};
    for (const r of this.db.prepare("SELECT key, value FROM instance_settings").all() as { key: string; value: string }[]) {
      const n = Number(r.value);
      if (Number.isFinite(n)) out[r.key] = n;
    }
    return out;
  }

  setInstanceValues(values: Record<string, number>): void {
    this.db.transaction(() => {
      const stmt = this.db.prepare("INSERT INTO instance_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value");
      for (const [k, v] of Object.entries(values)) stmt.run(k, String(v));
    })();
  }

  private toSnapshot(r: SavedRow): SavedSnapshot {
    return {
      guildId: r.guild_id,
      voiceChannelId: r.voice_channel_id,
      current: r.current_json ? (JSON.parse(r.current_json) as TrackInfo) : null,
      positionMs: r.position_ms,
      upcoming: JSON.parse(r.upcoming_json) as TrackInfo[],
      loopMode: r.loop_mode,
      volume: r.volume,
      resumable: r.resumable === 1,
      updatedAt: r.updated_at,
    };
  }
}
