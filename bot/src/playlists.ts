import type BetterSqlite3 from "better-sqlite3";

/** Longest playlist name and description (characters). */
export const NAME_MAX = 100;
export const DESCRIPTION_MAX = 500;

/** What a client may store for one song. `url` is unique within a playlist. */
export interface TrackInput {
  title: string;
  url: string;
  durationMs: number;
  thumbnailUrl: string;
  /** Spotify tracks only: matched to a playable source when the track is played. */
  searchQuery?: string;
}

/** Fisher-Yates, in place. */
export function shuffleInPlace<T>(items: T[]): T[] {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [items[i], items[j]] = [items[j]!, items[i]!];
  }
  return items;
}

export interface PlaylistTrackRow {
  id: number;
  title: string;
  url: string;
  durationMs: number;
  thumbnailUrl: string;
  searchQuery: string;
  /** ms since epoch */
  addedAt: number;
}

export interface PlaylistRow {
  id: number;
  ownerId: string;
  name: string;
  description: string;
  trackCount: number;
  durationMs: number;
  /** Thumbnails of the first 4 tracks (those without one are left out). */
  covers: string[];
  /** ms since epoch */
  createdAt: number;
  updatedAt: number;
}

export interface AddResult {
  added: number;
  /** Dropped because the playlist is full. */
  skipped: number;
  /** Already in the playlist (or earlier in the same batch). */
  duplicates: number;
}

interface SummaryDbRow {
  id: number;
  owner_id: string;
  name: string;
  description: string;
  created_at: number;
  updated_at: number;
  track_count: number;
  duration_ms: number;
}

const SUMMARY_SQL = `
  SELECT p.id, p.owner_id, p.name, p.description, p.created_at, p.updated_at,
    (SELECT COUNT(*) FROM playlist_tracks t WHERE t.playlist_id = p.id) AS track_count,
    (SELECT COALESCE(SUM(t.duration_ms), 0) FROM playlist_tracks t WHERE t.playlist_id = p.id) AS duration_ms
  FROM playlists p`;

/**
 * User playlists in the bot's SQLite database. Every method takes the owner: another user's
 * playlist is indistinguishable from a missing one (null / false), so callers answer 404 for both.
 * Track positions are kept dense (0..n-1); changes renumber inside one transaction.
 */
export class PlaylistStore {
  private last = 0;

  constructor(
    private readonly db: BetterSqlite3.Database,
    private readonly now: () => number = Date.now,
  ) {}

  /** Strictly increasing, so "most recently updated" never ties within one process. */
  private stamp(): number {
    this.last = Math.max(this.now(), this.last + 1);
    return this.last;
  }

  private covers(playlistId: number): string[] {
    const rows = this.db.prepare("SELECT thumbnail_url FROM playlist_tracks WHERE playlist_id = ? ORDER BY position LIMIT 4").all(playlistId) as { thumbnail_url: string }[];
    return rows.map((r) => r.thumbnail_url).filter((u) => u !== "");
  }

  private toRow(r: SummaryDbRow): PlaylistRow {
    return {
      id: r.id,
      ownerId: r.owner_id,
      name: r.name,
      description: r.description,
      trackCount: r.track_count,
      durationMs: r.duration_ms,
      covers: this.covers(r.id),
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };
  }

  count(ownerId: string): number {
    return (this.db.prepare("SELECT COUNT(*) AS n FROM playlists WHERE owner_id = ?").get(ownerId) as { n: number }).n;
  }

  /** The owner's playlists, most recently updated first. */
  list(ownerId: string): PlaylistRow[] {
    return (this.db.prepare(`${SUMMARY_SQL} WHERE p.owner_id = ? ORDER BY p.updated_at DESC, p.id DESC`).all(ownerId) as SummaryDbRow[]).map((r) => this.toRow(r));
  }

  get(ownerId: string, id: number): PlaylistRow | null {
    const r = this.db.prepare(`${SUMMARY_SQL} WHERE p.id = ? AND p.owner_id = ?`).get(id, ownerId) as SummaryDbRow | undefined;
    return r ? this.toRow(r) : null;
  }

  /**
   * Creates a playlist, optionally with first tracks (capped at `maxSize`, deduplicated by url).
   * Null when the owner already has `maxPlaylists`.
   */
  create(ownerId: string, name: string, description: string, maxPlaylists: number, first?: { tracks: TrackInput[]; maxSize: number }): { playlist: PlaylistRow; result: AddResult } | null {
    return this.db.transaction(() => {
      if (this.count(ownerId) >= maxPlaylists) return null;
      const at = this.stamp();
      const id = Number(this.db.prepare("INSERT INTO playlists (owner_id, name, description, created_at, updated_at) VALUES (?, ?, ?, ?, ?)").run(ownerId, name, description, at, at).lastInsertRowid);
      const result = first ? this.insertTracks(id, first.tracks, first.maxSize, at) : { added: 0, skipped: 0, duplicates: 0 };
      return { playlist: this.get(ownerId, id)!, result };
    })();
  }

  update(ownerId: string, id: number, patch: { name?: string; description?: string }): PlaylistRow | null {
    return this.db.transaction(() => {
      if (!this.get(ownerId, id)) return null;
      if (patch.name !== undefined) this.db.prepare("UPDATE playlists SET name = ? WHERE id = ?").run(patch.name, id);
      if (patch.description !== undefined) this.db.prepare("UPDATE playlists SET description = ? WHERE id = ?").run(patch.description, id);
      this.touch(id);
      return this.get(ownerId, id);
    })();
  }

  delete(ownerId: string, id: number): boolean {
    return this.db.prepare("DELETE FROM playlists WHERE id = ? AND owner_id = ?").run(id, ownerId).changes > 0;
  }

  /** A copy named `name`. Null when the source is missing; "limit" when the owner is at `maxPlaylists`. */
  duplicate(ownerId: string, id: number, name: string, maxPlaylists: number): PlaylistRow | null | "limit" {
    return this.db.transaction(() => {
      const src = this.get(ownerId, id);
      if (!src) return null;
      if (this.count(ownerId) >= maxPlaylists) return "limit" as const;
      const at = this.stamp();
      const copy = Number(this.db.prepare("INSERT INTO playlists (owner_id, name, description, created_at, updated_at) VALUES (?, ?, ?, ?, ?)").run(ownerId, name, src.description, at, at).lastInsertRowid);
      this.db
        .prepare("INSERT INTO playlist_tracks (playlist_id, position, title, url, duration_ms, thumbnail_url, search_query, added_at) SELECT ?, position, title, url, duration_ms, thumbnail_url, search_query, added_at FROM playlist_tracks WHERE playlist_id = ? ORDER BY position")
        .run(copy, id);
      return this.get(ownerId, copy);
    })();
  }

  // ---------------- sharing (a playlist made visible to the members of some guilds) ----------------

  /** Guilds the owner's playlist is shared to, oldest share first. Empty when it is not the owner's. */
  shares(ownerId: string, id: number): string[] {
    if (!this.get(ownerId, id)) return [];
    return (this.db.prepare("SELECT guild_id FROM playlist_shares WHERE playlist_id = ? ORDER BY shared_at, guild_id").all(id) as { guild_id: string }[]).map((r) => r.guild_id);
  }

  /** Replaces the whole set; `updated_at` is left alone. False when the playlist is not the owner's. */
  setShares(ownerId: string, id: number, guildIds: string[]): boolean {
    return this.db.transaction(() => {
      if (!this.get(ownerId, id)) return false;
      const keep = new Set(guildIds);
      const del = this.db.prepare("DELETE FROM playlist_shares WHERE playlist_id = ? AND guild_id = ?");
      for (const g of this.shares(ownerId, id)) if (!keep.has(g)) del.run(id, g);
      const add = this.db.prepare("INSERT OR IGNORE INTO playlist_shares (playlist_id, guild_id, shared_at) VALUES (?, ?, ?)");
      const at = this.now();
      for (const g of keep) add.run(id, g, at);
      return true;
    })();
  }

  /** Playlists shared to the guild (any owner), most recently updated first. Callers check the owner is still a member. */
  listShared(guildId: string): PlaylistRow[] {
    return (this.db.prepare(`${SUMMARY_SQL} WHERE p.id IN (SELECT playlist_id FROM playlist_shares WHERE guild_id = ?) ORDER BY p.updated_at DESC, p.id DESC`).all(guildId) as SummaryDbRow[]).map((r) => this.toRow(r));
  }

  /** A playlist shared to the guild, whoever owns it; null when it is not shared there. */
  getShared(guildId: string, id: number): PlaylistRow | null {
    const r = this.db.prepare(`${SUMMARY_SQL} WHERE p.id = ? AND p.id IN (SELECT playlist_id FROM playlist_shares WHERE guild_id = ?)`).get(id, guildId) as SummaryDbRow | undefined;
    return r ? this.toRow(r) : null;
  }

  /** Tracks of a playlist shared to the guild; empty when it is not shared there. */
  sharedTracks(guildId: string, id: number): PlaylistTrackRow[] {
    return this.getShared(guildId, id) ? this.tracksOf(id) : [];
  }

  /**
   * Copies a playlist shared to `guildId` into `userId`'s playlists: same name and description, tracks beyond
   * `maxSize` dropped (counted as skipped). Null when it is not shared there; "limit" at `maxPlaylists`.
   */
  copyShared(guildId: string, id: number, userId: string, maxPlaylists: number, maxSize: number): { playlist: PlaylistRow; skipped: number } | null | "limit" {
    return this.db.transaction(() => {
      const src = this.getShared(guildId, id);
      if (!src) return null;
      if (this.count(userId) >= maxPlaylists) return "limit" as const;
      const at = this.stamp();
      const copy = Number(this.db.prepare("INSERT INTO playlists (owner_id, name, description, created_at, updated_at) VALUES (?, ?, ?, ?, ?)").run(userId, src.name, src.description, at, at).lastInsertRowid);
      this.db
        .prepare("INSERT INTO playlist_tracks (playlist_id, position, title, url, duration_ms, thumbnail_url, search_query, added_at) SELECT ?, position, title, url, duration_ms, thumbnail_url, search_query, added_at FROM playlist_tracks WHERE playlist_id = ? AND position < ? ORDER BY position")
        .run(copy, id, maxSize);
      const playlist = this.get(userId, copy)!;
      return { playlist, skipped: Math.max(0, src.trackCount - playlist.trackCount) };
    })();
  }

  /** In playlist order. Empty when the playlist is not the owner's. */
  tracks(ownerId: string, id: number): PlaylistTrackRow[] {
    if (!this.get(ownerId, id)) return [];
    return this.tracksOf(id);
  }

  private tracksOf(id: number): PlaylistTrackRow[] {
    const rows = this.db.prepare("SELECT id, title, url, duration_ms, thumbnail_url, search_query, added_at FROM playlist_tracks WHERE playlist_id = ? ORDER BY position").all(id) as {
      id: number;
      title: string;
      url: string;
      duration_ms: number;
      thumbnail_url: string;
      search_query: string;
      added_at: number;
    }[];
    return rows.map((r) => ({ id: r.id, title: r.title, url: r.url, durationMs: r.duration_ms, thumbnailUrl: r.thumbnail_url, searchQuery: r.search_query, addedAt: r.added_at }));
  }

  /** One track of the owner's playlist, or null. */
  track(ownerId: string, id: number, trackId: number): PlaylistTrackRow | null {
    return this.tracks(ownerId, id).find((t) => t.id === trackId) ?? null;
  }

  /** Appends at the end. Null when the playlist is not the owner's. */
  addTracks(ownerId: string, id: number, tracks: TrackInput[], maxSize: number): { result: AddResult; playlist: PlaylistRow } | null {
    return this.db.transaction(() => {
      if (!this.get(ownerId, id)) return null;
      const at = this.stamp();
      const result = this.insertTracks(id, tracks, maxSize, at);
      if (result.added > 0) this.db.prepare("UPDATE playlists SET updated_at = ? WHERE id = ?").run(at, id);
      return { result, playlist: this.get(ownerId, id)! };
    })();
  }

  /** Dedupe by url (also within the batch), then fill up to `maxSize`; the rest counts as skipped. */
  private insertTracks(id: number, tracks: TrackInput[], maxSize: number, at: number): AddResult {
    const seen = new Set((this.db.prepare("SELECT url FROM playlist_tracks WHERE playlist_id = ?").all(id) as { url: string }[]).map((r) => r.url));
    let size = seen.size;
    const insert = this.db.prepare("INSERT INTO playlist_tracks (playlist_id, position, title, url, duration_ms, thumbnail_url, search_query, added_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)");
    const out: AddResult = { added: 0, skipped: 0, duplicates: 0 };
    for (const t of tracks) {
      if (seen.has(t.url)) {
        out.duplicates++;
      } else if (size >= maxSize) {
        out.skipped++;
      } else {
        insert.run(id, size, t.title, t.url, t.durationMs, t.thumbnailUrl, t.searchQuery ?? "", at);
        seen.add(t.url);
        size++;
        out.added++;
      }
    }
    return out;
  }

  /** False when the playlist is not the owner's or the track is no longer in it. */
  removeTrack(ownerId: string, id: number, trackId: number): boolean {
    return this.db.transaction(() => {
      if (!this.get(ownerId, id)) return false;
      if (this.db.prepare("DELETE FROM playlist_tracks WHERE id = ? AND playlist_id = ?").run(trackId, id).changes === 0) return false;
      this.renumber(id, this.tracksOf(id).map((t) => t.id));
      this.touch(id);
      return true;
    })();
  }

  /** Moves a track to the 1-based position `to` (clamped). False when the playlist or track is not there. */
  moveTrack(ownerId: string, id: number, trackId: number, to: number): boolean {
    return this.db.transaction(() => {
      if (!this.get(ownerId, id)) return false;
      const ids = this.tracksOf(id).map((t) => t.id);
      const from = ids.indexOf(trackId);
      if (from < 0) return false;
      ids.splice(from, 1);
      ids.splice(Math.max(0, Math.min(to - 1, ids.length)), 0, trackId);
      this.renumber(id, ids);
      this.touch(id);
      return true;
    })();
  }

  private renumber(id: number, order: number[]): void {
    const set = this.db.prepare("UPDATE playlist_tracks SET position = ? WHERE id = ? AND playlist_id = ?");
    order.forEach((trackId, i) => set.run(i, trackId, id));
  }

  private touch(id: number): void {
    this.db.prepare("UPDATE playlists SET updated_at = ? WHERE id = ?").run(this.stamp(), id);
  }
}
