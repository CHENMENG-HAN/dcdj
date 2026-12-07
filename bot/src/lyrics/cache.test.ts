import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import BetterSqlite3 from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { Database } from "../database.js";
import { YoutubeSubtitlesCache } from "./cache.js";

const awaitCacheModule = () => ({ YoutubeSubtitlesCache });

describe("lyrics_cache migration and store", () => {
  it("is created on a new database and added to a version 3 file without touching its data", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "dcdj-lyrics-"));
    const file = path.join(dir, "v3.sqlite");
    try {
      const raw = new BetterSqlite3(file);
      // user_prefs is what the real version 2 schema already has (M17's migration alters it).
      raw.exec("CREATE TABLE history (id INTEGER PRIMARY KEY, guild_id TEXT NOT NULL, title TEXT NOT NULL DEFAULT '', url TEXT NOT NULL DEFAULT '', duration_ms INTEGER NOT NULL DEFAULT 0, thumbnail_url TEXT NOT NULL DEFAULT '', requested_by TEXT NOT NULL DEFAULT '', played_at INTEGER NOT NULL DEFAULT 0); CREATE TABLE guild_settings (guild_id TEXT PRIMARY KEY, dj_enabled INTEGER NOT NULL DEFAULT 0); INSERT INTO history (guild_id) VALUES ('keep-me'); CREATE TABLE user_prefs (user_id TEXT PRIMARY KEY, theme TEXT NOT NULL DEFAULT 'system', locale TEXT NOT NULL DEFAULT 'system', up_next_open INTEGER NOT NULL DEFAULT 0);");
      raw.exec("DROP TABLE IF EXISTS radio_pool; DROP TABLE IF EXISTS radio_pool_meta; DROP TABLE IF EXISTS radio_blacklist; DROP TABLE IF EXISTS quiz_player_stats; DROP TABLE IF EXISTS quiz_played;"); // M24, M25a and quiz_played come after the rewind point
      raw.pragma("user_version = 3");
      raw.close();

      const db = new Database(file);
      expect(db.schemaVersion).toBe(18);
      expect(db.lyrics.count()).toBe(0);
      db.close();

      const again = new Database(file);
      expect(again.schemaVersion).toBe(18);
      again.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("stores, reads back and replaces a row by url", () => {
    const { lyrics } = new Database(":memory:");
    expect(lyrics.get("u")).toBeNull();
    lyrics.put({ url: "u", status: "synced", lrclibId: 3, trackName: "T", artistName: "A", synced: "[00:01.00]x", plain: "x", fetchedAt: 5, recheckAfterMs: null });
    expect(lyrics.get("u")).toEqual({ url: "u", status: "synced", lrclibId: 3, trackName: "T", artistName: "A", synced: "[00:01.00]x", plain: "x", fetchedAt: 5, recheckAfterMs: null });
    lyrics.put({ url: "u", status: "reported", lrclibId: null, trackName: "", artistName: "", synced: null, plain: null, fetchedAt: 9, recheckAfterMs: 3600000 });
    expect(lyrics.get("u")).toMatchObject({ status: "reported", synced: null, fetchedAt: 9 });
    expect(lyrics.count()).toBe(1);
  });
});

describe("youtube_subtitles_cache migration and store", () => {
  it("adds youtube_subtitles_cache when migrating from version 10", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "dcdj-ytsubs-"));
    const file = path.join(dir, "v10.sqlite");
    try {
      const first = new Database(file);
      first.lyrics.put({ url: "https://y/keep", status: "plain", lrclibId: 1, trackName: "T", artistName: "A", synced: null, plain: "p", fetchedAt: 1, recheckAfterMs: null });
      first.close();

      const raw = new BetterSqlite3(file);
      raw.exec("ALTER TABLE user_prefs DROP COLUMN home_order_json; ALTER TABLE user_prefs DROP COLUMN home_hidden_json; ALTER TABLE user_prefs DROP COLUMN share_like_activity; DROP TABLE youtube_subtitles_cache; DROP TABLE favorite_shares;");
      raw.exec("DROP TABLE IF EXISTS radio_pool; DROP TABLE IF EXISTS radio_pool_meta; DROP TABLE IF EXISTS radio_blacklist; DROP TABLE IF EXISTS quiz_player_stats; DROP TABLE IF EXISTS quiz_played;"); // M24, M25a and quiz_played come after the rewind point
      raw.pragma("user_version = 10");
      raw.close();

      const db = new Database(file);
      expect(db.schemaVersion).toBe(18);
      expect(db.lyrics.get("https://y/keep")?.plain).toBe("p");
      expect(db.lyrics.youtube.count()).toBe(0);
      db.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("stores meta, tracks, reports, and evicts oldest non-reported rows beyond limit", () => {
    const db = new Database(":memory:");
    const rawDb = (db as unknown as { db: BetterSqlite3.Database }).db;
    const { YoutubeSubtitlesCache } = awaitCacheModule();
    const cache = new YoutubeSubtitlesCache(rawDb, 3);

    cache.putMeta("https://y/1", [{ lang: "en", name: "English", url: "https://www.youtube.com/api/timedtext?v=1", ext: "json3" }], 100);
    expect(cache.getMeta("https://y/1")).toEqual({
      tracks: [{ lang: "en", name: "English", url: "https://www.youtube.com/api/timedtext?v=1", ext: "json3" }],
      fetchedAt: 100,
    });

    cache.reportTrack("https://y/r", "ja", 1);
    cache.putTrack({ url: "https://y/2", lang: "en", name: "English", status: "synced", synced: "[00:01.00]a", fetchedAt: 200 });
    cache.putTrack({ url: "https://y/3", lang: "en", name: "English", status: "none", synced: null, fetchedAt: 300 });
    cache.putTrack({ url: "https://y/4", lang: "en", name: "English", status: "synced", synced: "[00:01.00]b", fetchedAt: 400 });

    // Non-reported cap is 3: meta (100) was evicted, y/2, y/3, y/4 remain, and reported y/r is never evicted.
    expect(cache.getMeta("https://y/1")).toBeNull();
    expect(cache.getTrack("https://y/2", "en")?.synced).toBe("[00:01.00]a");
    expect(cache.getTrack("https://y/3", "en")?.status).toBe("none");
    expect(cache.getTrack("https://y/4", "en")?.synced).toBe("[00:01.00]b");
    expect(cache.getTrack("https://y/r", "ja")?.status).toBe("reported");
  });
});
