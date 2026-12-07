import type BetterSqlite3 from "better-sqlite3";
import type { TrackInput } from "./playlists.js";

export interface FavoriteTrackRow {
  id: number;
  title: string;
  url: string;
  durationMs: number;
  thumbnailUrl: string;
  searchQuery: string;
  /** ms since epoch */
  likedAt: number;
}

export interface FavoritesSummary {
  trackCount: number;
  durationMs: number;
  /** Thumbnails of up to 4 newest liked tracks (those without one are left out). */
  covers: string[];
}

export interface SharedFavoritesRow extends FavoritesSummary {
  ownerId: string;
  sharedAt: number;
  /** Latest liked_at across the owner's liked tracks, or sharedAt when empty. */
  updatedAt: number;
}

interface FavoriteDbRow {
  id: number;
  title: string;
  url: string;
  duration_ms: number;
  thumbnail_url: string;
  search_query: string;
  liked_at: number;
}

const toRow = (r: FavoriteDbRow): FavoriteTrackRow => ({
  id: r.id,
  title: r.title,
  url: r.url,
  durationMs: r.duration_ms,
  thumbnailUrl: r.thumbnail_url,
  searchQuery: r.search_query,
  likedAt: r.liked_at,
});

/**
 * Per-user liked songs in the bot's SQLite database (shared across guilds, newest first).
 * Uniqueness is `(user_id, url)`.
 */
export class FavoritesStore {
  private last = 0;

  constructor(
    private readonly db: BetterSqlite3.Database,
    private readonly now: () => number = Date.now,
  ) {}

  /** Strictly increasing, so newest-first order never ties within one process. */
  private stamp(): number {
    this.last = Math.max(this.now(), this.last + 1);
    return this.last;
  }

  count(userId: string): number {
    return (this.db.prepare("SELECT COUNT(*) AS n FROM user_favorites WHERE user_id = ?").get(userId) as { n: number }).n;
  }

  summary(userId: string): FavoritesSummary {
    const totals = this.db
      .prepare("SELECT COUNT(*) AS track_count, COALESCE(SUM(duration_ms), 0) AS duration_ms FROM user_favorites WHERE user_id = ?")
      .get(userId) as { track_count: number; duration_ms: number };
    const covers = (
      this.db
        .prepare("SELECT thumbnail_url FROM user_favorites WHERE user_id = ? AND thumbnail_url != '' ORDER BY liked_at DESC, id DESC LIMIT 4")
        .all(userId) as { thumbnail_url: string }[]
    ).map((r) => r.thumbnail_url);
    return { trackCount: totals.track_count, durationMs: totals.duration_ms, covers };
  }

  /** Newest liked first. */
  list(userId: string, limit?: number): FavoriteTrackRow[] {
    const sql = `SELECT id, title, url, duration_ms, thumbnail_url, search_query, liked_at FROM user_favorites WHERE user_id = ? ORDER BY liked_at DESC, id DESC${limit === undefined ? "" : " LIMIT ?"}`;
    const rows = (limit === undefined ? this.db.prepare(sql).all(userId) : this.db.prepare(sql).all(userId, limit)) as FavoriteDbRow[];
    return rows.map(toRow);
  }

  getById(userId: string, id: number): FavoriteTrackRow | null {
    const r = this.db
      .prepare("SELECT id, title, url, duration_ms, thumbnail_url, search_query, liked_at FROM user_favorites WHERE user_id = ? AND id = ?")
      .get(userId, id) as FavoriteDbRow | undefined;
    return r ? toRow(r) : null;
  }

  getByUrl(userId: string, url: string): FavoriteTrackRow | null {
    const r = this.db
      .prepare("SELECT id, title, url, duration_ms, thumbnail_url, search_query, liked_at FROM user_favorites WHERE user_id = ? AND url = ?")
      .get(userId, url) as FavoriteDbRow | undefined;
    return r ? toRow(r) : null;
  }

  /**
   * Likes a track. Idempotent when `(userId, track.url)` already exists (even when at `maxSize`).
   * Returns `"full"` only when inserting a new track would exceed `maxSize`.
   */
  add(userId: string, track: TrackInput, maxSize: number): { track: FavoriteTrackRow; added: boolean } | "full" {
    return this.db.transaction(() => {
      const existing = this.getByUrl(userId, track.url);
      if (existing) return { track: existing, added: false };
      if (this.count(userId) >= maxSize) return "full" as const;
      const at = this.stamp();
      const id = Number(
        this.db
          .prepare("INSERT INTO user_favorites (user_id, title, url, duration_ms, thumbnail_url, search_query, liked_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
          .run(userId, track.title, track.url, track.durationMs, track.thumbnailUrl, track.searchQuery ?? "", at).lastInsertRowid,
      );
      return { track: this.getById(userId, id)!, added: true };
    })();
  }

  removeByUrl(userId: string, url: string): boolean {
    return this.db.prepare("DELETE FROM user_favorites WHERE user_id = ? AND url = ?").run(userId, url).changes > 0;
  }

  // ---------------- sharing (a user's liked songs made visible to members of selected guilds) ----------------

  /** Guilds the user's liked songs are shared to, oldest share first. */
  shares(userId: string): string[] {
    return (this.db.prepare("SELECT guild_id FROM favorite_shares WHERE user_id = ? ORDER BY shared_at, guild_id").all(userId) as { guild_id: string }[]).map((r) => r.guild_id);
  }

  /** Replaces the whole set of shared guilds, keeping existing `shared_at` timestamps. */
  setShares(userId: string, guildIds: string[]): void {
    this.db.transaction(() => {
      const keep = new Set(guildIds);
      const del = this.db.prepare("DELETE FROM favorite_shares WHERE user_id = ? AND guild_id = ?");
      for (const g of this.shares(userId)) if (!keep.has(g)) del.run(userId, g);
      const add = this.db.prepare("INSERT OR IGNORE INTO favorite_shares (user_id, guild_id, shared_at) VALUES (?, ?, ?)");
      const at = this.now();
      for (const g of keep) add.run(userId, g, at);
    })();
  }

  isSharedTo(ownerId: string, guildId: string): boolean {
    return this.db.prepare("SELECT 1 FROM favorite_shares WHERE user_id = ? AND guild_id = ?").get(ownerId, guildId) !== undefined;
  }

  private toSharedRow(ownerId: string, sharedAt: number): SharedFavoritesRow {
    const sum = this.summary(ownerId);
    const maxLiked = (this.db.prepare("SELECT MAX(liked_at) AS m FROM user_favorites WHERE user_id = ?").get(ownerId) as { m: number | null }).m;
    return {
      ownerId,
      ...sum,
      sharedAt,
      updatedAt: Math.max(maxLiked ?? 0, sharedAt),
    };
  }

  /** Liked songs collections shared to the guild (any owner), most recently updated first. Callers check the owner is still a member. */
  listShared(guildId: string): SharedFavoritesRow[] {
    const rows = this.db.prepare("SELECT user_id, shared_at FROM favorite_shares WHERE guild_id = ?").all(guildId) as { user_id: string; shared_at: number }[];
    return rows
      .map((r) => this.toSharedRow(r.user_id, r.shared_at))
      .sort((a, b) => b.updatedAt - a.updatedAt || (b.ownerId > a.ownerId ? 1 : b.ownerId < a.ownerId ? -1 : 0));
  }

  /** One user's liked songs shared to the guild, or null when not shared there. */
  getShared(guildId: string, ownerId: string): SharedFavoritesRow | null {
    const r = this.db.prepare("SELECT shared_at FROM favorite_shares WHERE user_id = ? AND guild_id = ?").get(ownerId, guildId) as { shared_at: number } | undefined;
    return r ? this.toSharedRow(ownerId, r.shared_at) : null;
  }
}
