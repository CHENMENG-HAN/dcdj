import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import BetterSqlite3 from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { Database } from "./database.js";
import { FavoritesStore } from "./favorites.js";
import type { TrackInput } from "./playlists.js";

const t = (n: number, over: Partial<TrackInput> = {}): TrackInput => ({
  title: `Song ${n}`,
  url: `https://y/${n}`,
  durationMs: 1000 * n,
  thumbnailUrl: n % 2 ? `https://i/${n}.jpg` : "",
  ...over,
});

function fresh() {
  const db = new Database(":memory:");
  return { db, store: db.favorites };
}

describe("favorites migration", () => {
  it("upgrades a version-9 file in place and keeps existing data", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "dcdj-fav-"));
    const file = path.join(dir, "v9.sqlite");
    try {
      const first = new Database(file);
      first.addHistory({ guildId: "g1", title: "keep", url: "https://y/keep", durationMs: 1, thumbnailUrl: "", requestedBy: "u1", playedAt: 1 });
      first.close();

      const raw = new BetterSqlite3(file);
      raw.exec("ALTER TABLE user_prefs DROP COLUMN home_order_json; ALTER TABLE user_prefs DROP COLUMN home_hidden_json; ALTER TABLE user_prefs DROP COLUMN share_like_activity; DROP TABLE user_favorites; DROP TABLE youtube_subtitles_cache; DROP TABLE favorite_shares;");
      raw.exec("DROP TABLE IF EXISTS radio_pool; DROP TABLE IF EXISTS radio_pool_meta; DROP TABLE IF EXISTS radio_blacklist; DROP TABLE IF EXISTS quiz_player_stats; DROP TABLE IF EXISTS quiz_played;"); // M24, M25a and quiz_played come after the rewind point
      raw.pragma("user_version = 9");
      raw.close();

      const db = new Database(file);
      expect(db.schemaVersion).toBe(18);
      expect(db.listHistory({ guildId: "g1", limit: 10 })).toHaveLength(1);
      expect(db.favorites.add("u1", t(1), 100)).toMatchObject({ added: true });
      db.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("upgrades a version-11 file to add favorite_shares", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "dcdj-fav-v11-"));
    const file = path.join(dir, "v11.sqlite");
    try {
      const first = new Database(file);
      first.favorites.add("u1", t(1), 100);
      first.close();

      const raw = new BetterSqlite3(file);
      raw.exec("ALTER TABLE user_prefs DROP COLUMN home_order_json; ALTER TABLE user_prefs DROP COLUMN home_hidden_json; ALTER TABLE user_prefs DROP COLUMN share_like_activity; DROP TABLE favorite_shares;");
      raw.exec("DROP TABLE IF EXISTS radio_pool; DROP TABLE IF EXISTS radio_pool_meta; DROP TABLE IF EXISTS radio_blacklist; DROP TABLE IF EXISTS quiz_player_stats; DROP TABLE IF EXISTS quiz_played;"); // M24, M25a and quiz_played come after the rewind point
      raw.pragma("user_version = 11");
      raw.close();

      const db = new Database(file);
      expect(db.schemaVersion).toBe(18);
      expect(db.favorites.count("u1")).toBe(1);
      db.favorites.setShares("u1", ["g1"]);
      expect(db.favorites.shares("u1")).toEqual(["g1"]);
      db.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("FavoritesStore", () => {
  it("adds tracks, lists newest-first (even with a frozen clock), and supports limit", () => {
    const db = new Database(":memory:");
    const rawDb = (db as unknown as { db: BetterSqlite3.Database }).db;
    const store = new FavoritesStore(rawDb, () => 5_000);

    const a = store.add("u1", t(1, { searchQuery: "q1" }), 100);
    const b = store.add("u1", t(2), 100);
    const c = store.add("u1", t(3), 100);
    expect(a).toMatchObject({ added: true, track: { title: "Song 1", url: "https://y/1", searchQuery: "q1" } });
    expect(b).toMatchObject({ added: true });
    expect(c).toMatchObject({ added: true });
    expect(store.count("u1")).toBe(3);

    const all = store.list("u1");
    expect(all.map((r) => r.url)).toEqual(["https://y/3", "https://y/2", "https://y/1"]);
    expect(all[0]!.likedAt).toBeGreaterThan(all[1]!.likedAt);
    expect(all[1]!.likedAt).toBeGreaterThan(all[2]!.likedAt);
    expect(store.list("u1", 2).map((r) => r.url)).toEqual(["https://y/3", "https://y/2"]);
  });

  it("is idempotent on duplicate url and looks up by id or url", () => {
    const { store } = fresh();
    const first = store.add("u1", t(1), 100);
    expect(first).not.toBe("full");
    if (first === "full") throw new Error("unexpected");

    const dup = store.add("u1", t(1, { title: "Changed Title" }), 100);
    expect(dup).toEqual({ track: first.track, added: false });
    expect(store.count("u1")).toBe(1);
    expect(store.getById("u1", first.track.id)).toEqual(first.track);
    expect(store.getByUrl("u1", "https://y/1")).toEqual(first.track);
    expect(store.getById("u1", 99999)).toBeNull();
    expect(store.getByUrl("u1", "https://y/nope")).toBeNull();
  });

  it("summarizes trackCount, total durationMs, and up to 4 non-empty covers newest-first", () => {
    const { store } = fresh();
    expect(store.summary("u1")).toEqual({ trackCount: 0, durationMs: 0, covers: [] });

    // t(1), t(3), t(5), t(7), t(9) have covers; t(2), t(4), t(6) have empty thumbnailUrl
    for (const n of [1, 2, 3, 4, 5, 6, 7, 9]) {
      store.add("u1", t(n), 100);
    }
    expect(store.summary("u1")).toEqual({
      trackCount: 8,
      durationMs: (1 + 2 + 3 + 4 + 5 + 6 + 7 + 9) * 1000,
      covers: ["https://i/9.jpg", "https://i/7.jpg", "https://i/5.jpg", "https://i/3.jpg"],
    });
  });

  it("returns 'full' when at maxSize, but still allows idempotent re-add of existing tracks", () => {
    const { store } = fresh();
    const first = store.add("u1", t(1), 2);
    store.add("u1", t(2), 2);
    expect(store.add("u1", t(3), 2)).toBe("full");
    expect(store.count("u1")).toBe(2);

    // Re-adding an already-liked song succeeds idempotently even when full
    expect(store.add("u1", t(1), 2)).toEqual({ track: (first as { track: unknown }).track, added: false });
  });

  it("removes by url and isolates users", () => {
    const { store } = fresh();
    const u1a = store.add("u1", t(1), 100);
    const u2a = store.add("u2", t(1), 100);
    expect(u1a).toMatchObject({ added: true });
    expect(u2a).toMatchObject({ added: true });

    expect(store.getById("u2", (u1a as { track: { id: number } }).track.id)).toBeNull();
    expect(store.removeByUrl("u2", "https://y/2")).toBe(false);
    expect(store.removeByUrl("u1", "https://y/1")).toBe(true);
    expect(store.removeByUrl("u1", "https://y/1")).toBe(false);
    expect(store.count("u1")).toBe(0);
    expect(store.count("u2")).toBe(1);
  });

  it("shares and unshares to guilds, preserves sharedAt, and lists shared favorites sorted by updatedAt desc", () => {
    let clock = 1_000;
    const db = new Database(":memory:");
    const rawDb = (db as unknown as { db: BetterSqlite3.Database }).db;
    const store = new FavoritesStore(rawDb, () => (clock += 100));

    expect(store.shares("u1")).toEqual([]);
    expect(store.isSharedTo("u1", "g1")).toBe(false);

    store.setShares("u1", ["g2", "g1"]);
    expect(store.shares("u1")).toEqual(["g1", "g2"]);
    expect(store.isSharedTo("u1", "g1")).toBe(true);
    const initialSharedAt = store.getShared("g1", "u1")!.sharedAt;

    // Updating shares keeps g1's original sharedAt
    store.setShares("u1", ["g1", "g3"]);
    expect(store.shares("u1")).toEqual(["g1", "g3"]);
    expect(store.getShared("g1", "u1")!.sharedAt).toBe(initialSharedAt);
    expect(store.getShared("g2", "u1")).toBeNull();

    // u2 shares to g1 and likes a track later -> u2 has a newer updatedAt than u1
    store.setShares("u2", ["g1"]);
    store.add("u1", t(1), 100);
    store.add("u2", t(3), 100);
    const list = store.listShared("g1");
    expect(list.map((r) => r.ownerId)).toEqual(["u2", "u1"]);
    expect(list[0]).toMatchObject({ ownerId: "u2", trackCount: 1, durationMs: 3000, covers: ["https://i/3.jpg"] });
  });
});
