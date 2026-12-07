import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import BetterSqlite3 from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { Database } from "./database.js";
import { shuffleInPlace, type TrackInput } from "./playlists.js";

const t = (n: number, over: Partial<TrackInput> = {}): TrackInput => ({ title: `Song ${n}`, url: `https://y/${n}`, durationMs: 1000 * n, thumbnailUrl: n % 2 ? `https://i/${n}.jpg` : "", ...over });
const many = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => t(from + i));

function fresh() {
  const db = new Database(":memory:");
  return { db, store: db.playlists };
}
const make = (store: ReturnType<typeof fresh>["store"], owner = "u1", name = "Mix") => store.create(owner, name, "", 100)!.playlist;
const rawOf = (db: Database) => (db as unknown as { db: BetterSqlite3.Database }).db;

describe("playlist migration", () => {
  it("creates the tables on a new database and upgrades a version 2 file in place", () => {
    expect(new Database(":memory:").schemaVersion).toBe(18);

    const dir = mkdtempSync(path.join(tmpdir(), "dcdj-pl-"));
    const file = path.join(dir, "v2.sqlite");
    try {
      const raw = new BetterSqlite3(file);
      // user_prefs is what the real version 2 schema already has (M17's migration alters it).
      raw.exec("CREATE TABLE history (id INTEGER PRIMARY KEY, guild_id TEXT NOT NULL, title TEXT NOT NULL DEFAULT '', url TEXT NOT NULL DEFAULT '', duration_ms INTEGER NOT NULL DEFAULT 0, thumbnail_url TEXT NOT NULL DEFAULT '', requested_by TEXT NOT NULL DEFAULT '', played_at INTEGER NOT NULL DEFAULT 0); CREATE TABLE guild_settings (guild_id TEXT PRIMARY KEY, dj_enabled INTEGER NOT NULL DEFAULT 0); INSERT INTO history (guild_id) VALUES ('keep-me'); CREATE TABLE user_prefs (user_id TEXT PRIMARY KEY, theme TEXT NOT NULL DEFAULT 'system', locale TEXT NOT NULL DEFAULT 'system', up_next_open INTEGER NOT NULL DEFAULT 0);");
      raw.pragma("user_version = 2");
      raw.close();
      const db = new Database(file);
      expect(db.schemaVersion).toBe(18);
      const p = db.playlists.create("u1", "Mix", "", 10, { tracks: many(1, 2), maxSize: 10 })!;
      expect(p.playlist.trackCount).toBe(2);
      db.close();
      const check = new BetterSqlite3(file);
      expect(check.prepare("SELECT guild_id FROM history").all()).toEqual([{ guild_id: "keep-me" }]);
      check.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("turns foreign keys on, so a track cannot point at a missing playlist", () => {
    const db = new Database(":memory:");
    expect(() => rawOf(db).prepare("INSERT INTO playlist_tracks (playlist_id, position, title, url, added_at) VALUES (999, 0, 't', 'u', 1)").run()).toThrow(/FOREIGN KEY/);
  });
});

describe("PlaylistStore", () => {
  it("creates, lists newest-updated first, and summarises count, duration and covers", () => {
    const { store } = fresh();
    const a = make(store, "u1", "A");
    const b = make(store, "u1", "B");
    make(store, "u2", "Other");
    expect(store.list("u1").map((p) => p.name)).toEqual(["B", "A"]);

    store.addTracks("u1", a.id, [t(2), t(1), t(3), t(4), t(5)], 100);
    const list = store.list("u1");
    expect(list.map((p) => p.name)).toEqual(["A", "B"]); // adding bumped A above B
    // covers: thumbnails of the first 4 tracks (2, 1, 3, 4); the ones without artwork are left out
    expect(list[0]).toMatchObject({ trackCount: 5, durationMs: 15_000, covers: ["https://i/1.jpg", "https://i/3.jpg"] });
    expect(list[1]).toMatchObject({ trackCount: 0, durationMs: 0, covers: [] });
    expect(store.get("u1", b.id)!.createdAt).toBeLessThanOrEqual(store.get("u1", b.id)!.updatedAt);
  });

  it("treats other users' playlists as missing everywhere", () => {
    const { store } = fresh();
    const p = make(store);
    expect(store.addTracks("u1", p.id, [t(1)], 10)!.result.added).toBe(1);
    const trackId = store.tracks("u1", p.id)[0]!.id;
    expect(store.get("u2", p.id)).toBeNull();
    expect(store.tracks("u2", p.id)).toEqual([]);
    expect(store.update("u2", p.id, { name: "x" })).toBeNull();
    expect(store.addTracks("u2", p.id, [t(2)], 10)).toBeNull();
    expect(store.removeTrack("u2", p.id, trackId)).toBe(false);
    expect(store.moveTrack("u2", p.id, trackId, 1)).toBe(false);
    expect(store.duplicate("u2", p.id, "c", 10)).toBeNull();
    expect(store.delete("u2", p.id)).toBe(false);
    expect(store.tracks("u1", p.id)).toHaveLength(1);
  });

  it("enforces the playlist limit on create and duplicate, per owner", () => {
    const { store } = fresh();
    expect(store.create("u1", "1", "", 2)).not.toBeNull();
    const second = store.create("u1", "2", "", 2)!.playlist;
    expect(store.create("u1", "3", "", 2)).toBeNull();
    expect(store.duplicate("u1", second.id, "copy", 2)).toBe("limit");
    expect(store.create("u2", "1", "", 2)).not.toBeNull();
    expect(store.count("u1")).toBe(2);
  });

  it("dedupes by url, also inside one batch, and counts duplicates", () => {
    const { store } = fresh();
    const p = make(store);
    expect(store.addTracks("u1", p.id, [t(1), t(2), t(1, { title: "again" })], 10)!.result).toEqual({ added: 2, skipped: 0, duplicates: 1 });
    expect(store.addTracks("u1", p.id, [t(2), t(3)], 10)!.result).toEqual({ added: 1, skipped: 0, duplicates: 1 });
    expect(store.tracks("u1", p.id).map((x) => x.url)).toEqual(["https://y/1", "https://y/2", "https://y/3"]);
  });

  it("fills up to the capacity and counts the rest as skipped; duplicates are not skipped", () => {
    const { store } = fresh();
    const p = make(store);
    expect(store.addTracks("u1", p.id, many(1, 3), 4)!.result).toEqual({ added: 3, skipped: 0, duplicates: 0 });
    expect(store.addTracks("u1", p.id, [t(2), ...many(4, 7)], 4)!.result).toEqual({ added: 1, skipped: 3, duplicates: 1 });
    expect(store.addTracks("u1", p.id, [t(9)], 4)!.result).toEqual({ added: 0, skipped: 1, duplicates: 0 });
    expect(store.get("u1", p.id)!.trackCount).toBe(4);
  });

  it("creates with first tracks, capped and deduplicated", () => {
    const { store } = fresh();
    const made = store.create("u1", "Q", "", 10, { tracks: [...many(1, 5), t(1)], maxSize: 3 })!;
    expect(made.result).toEqual({ added: 3, skipped: 2, duplicates: 1 });
    expect(made.playlist.trackCount).toBe(3);
  });

  it("keeps positions dense and renumbers on remove and move", () => {
    const { store, db } = fresh();
    const p = make(store);
    store.addTracks("u1", p.id, many(1, 5), 100);
    const ids = () => store.tracks("u1", p.id).map((x) => x.id);
    const [a, b, c, d, e] = ids() as [number, number, number, number, number];

    expect(store.removeTrack("u1", p.id, c)).toBe(true);
    expect(store.removeTrack("u1", p.id, c)).toBe(false); // already gone
    expect(ids()).toEqual([a, b, d, e]);

    expect(store.moveTrack("u1", p.id, e, 1)).toBe(true);
    expect(ids()).toEqual([e, a, b, d]);
    expect(store.moveTrack("u1", p.id, e, 99)).toBe(true); // clamped to the end
    expect(ids()).toEqual([a, b, d, e]);
    expect(store.moveTrack("u1", p.id, a, 3)).toBe(true);
    expect(ids()).toEqual([b, d, a, e]);
    expect(store.moveTrack("u1", p.id, 9999, 1)).toBe(false);

    const positions = (rawOf(db).prepare("SELECT position FROM playlist_tracks WHERE playlist_id = ? ORDER BY position").all(p.id) as { position: number }[]).map((r) => r.position);
    expect(positions).toEqual([0, 1, 2, 3]);

    // a track added after a removal lands at the end with the next dense position
    store.addTracks("u1", p.id, [t(20)], 100);
    expect(store.tracks("u1", p.id).at(-1)!.url).toBe("https://y/20");
  });

  it("bumps updatedAt on every content change, and only then", () => {
    const { store } = fresh();
    const p = make(store);
    const other = make(store, "u1", "Other"); // newer than p
    expect(store.list("u1")[0]!.id).toBe(other.id);
    store.addTracks("u1", p.id, many(1, 3), 100);
    expect(store.list("u1")[0]!.id).toBe(p.id);

    const stamp = () => store.get("u1", p.id)!.updatedAt;
    let last = stamp();
    const [x, y] = store.tracks("u1", p.id);
    for (const change of [
      () => store.moveTrack("u1", p.id, x!.id, 2),
      () => store.removeTrack("u1", p.id, y!.id),
      () => store.update("u1", p.id, { name: "Renamed" }),
      () => store.addTracks("u1", p.id, [t(40)], 100),
    ]) {
      change();
      expect(stamp()).toBeGreaterThan(last);
      last = stamp();
    }
    store.addTracks("u1", p.id, [t(40)], 100); // only a duplicate: nothing changed
    expect(stamp()).toBe(last);
  });

  it("updates name and description", () => {
    const { store } = fresh();
    const p = make(store, "u1", "Old");
    expect(store.update("u1", p.id, { name: "New", description: "About" })).toMatchObject({ name: "New", description: "About" });
    expect(store.update("u1", p.id, { description: "" })).toMatchObject({ name: "New", description: "" });
    expect(store.update("u1", 9999, { name: "x" })).toBeNull();
  });

  it("deleting a playlist removes its tracks (cascade) and leaves others alone", () => {
    const { store, db } = fresh();
    const a = make(store, "u1", "A");
    const b = make(store, "u1", "B");
    store.addTracks("u1", a.id, many(1, 3), 100);
    store.addTracks("u1", b.id, many(1, 2), 100);
    expect(store.delete("u1", a.id)).toBe(true);
    expect((rawOf(db).prepare("SELECT COUNT(*) AS n FROM playlist_tracks WHERE playlist_id = ?").get(a.id) as { n: number }).n).toBe(0);
    expect(store.tracks("u1", b.id)).toHaveLength(2);
    expect(store.delete("u1", a.id)).toBe(false);
  });

  it("duplicates a playlist with its tracks in order, as an independent copy", () => {
    const { store } = fresh();
    const p = store.create("u1", "Orig", "About", 10, { tracks: many(1, 3), maxSize: 100 })!.playlist;
    const copy = store.duplicate("u1", p.id, "Orig (copy)", 10) as NonNullable<ReturnType<typeof store.get>>;
    expect(copy).toMatchObject({ name: "Orig (copy)", description: "About", trackCount: 3 });
    expect(store.tracks("u1", copy.id).map((x) => x.url)).toEqual(["https://y/1", "https://y/2", "https://y/3"]);
    store.removeTrack("u1", copy.id, store.tracks("u1", copy.id)[0]!.id);
    expect(store.tracks("u1", p.id)).toHaveLength(3);
    expect(store.duplicate("u1", 9999, "x", 10)).toBeNull();
  });

  it("stores the Spotify search query with the track", () => {
    const { store } = fresh();
    const p = make(store);
    store.addTracks("u1", p.id, [t(1, { url: "https://open.spotify.com/track/abc", searchQuery: "Artist Song" })], 10);
    const [row] = store.tracks("u1", p.id);
    expect(row).toMatchObject({ url: "https://open.spotify.com/track/abc", searchQuery: "Artist Song" });
    expect(store.track("u1", p.id, row!.id)).not.toBeNull();
  });
});

describe("shuffleInPlace", () => {
  it("keeps the same items", () => {
    const items = Array.from({ length: 50 }, (_, i) => i);
    expect([...shuffleInPlace([...items])].sort((a, b) => a - b)).toEqual(items);
  });
});
