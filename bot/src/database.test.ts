import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import BetterSqlite3 from "better-sqlite3";
import { Database, HISTORY_LIMIT, legacyUserVersion, type HistoryInput, type SavedSnapshot } from "./database.js";
import type { TrackInfo } from "./musicClient.js";

const entry = (n: number, over: Partial<HistoryInput> = {}): HistoryInput => ({ guildId: "g1", title: `Song ${n}`, url: `https://y/${n}`, durationMs: 1000 + n, thumbnailUrl: "", requestedBy: "u1", playedAt: 1_000 + n, ...over });
const track = (id: string): TrackInfo => ({ id, title: `T${id}`, url: `https://y/${id}`, durationMs: 5000, requestedBy: "u1", thumbnailUrl: "https://i.ytimg.com/x.jpg", searchQuery: id === "b" ? "q b" : "" });
const snap = (over: Partial<SavedSnapshot> = {}): SavedSnapshot => ({ guildId: "g1", voiceChannelId: "vc", current: track("a"), positionMs: 1234, upcoming: [track("b")], loopMode: "LOOP_QUEUE", volume: 80, resumable: false, updatedAt: 10, ...over });

describe("Database", () => {
  it("migrates a new file, is idempotent on reopen, and creates missing directories", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "dcdj-db-"));
    try {
      const file = path.join(dir, "nested", "x.sqlite");
      const a = new Database(file);
      expect(a.schemaVersion).toBe(18);
      a.addHistory(entry(1));
      a.close();
      const b = new Database(file);
      expect(b.schemaVersion).toBe(18);
      expect(b.listHistory({ guildId: "g1", limit: 10 })).toHaveLength(1);
      b.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("renumbers a database migrated before M16/M22 were removed, then migrates it on", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "dcdj-db-"));
    try {
      const file = path.join(dir, "legacy.sqlite");
      const a = new Database(file);
      a.addHistory(entry(1));
      a.close();
      // What the old list (17 migrations) left behind: its tables, its numbering, no M24, M25a or quiz_played yet.
      const raw = new BetterSqlite3(file);
      raw.exec("DROP TABLE radio_pool; DROP TABLE radio_pool_meta; DROP TABLE radio_blacklist; DROP TABLE quiz_player_stats; DROP TABLE quiz_played;");
      raw.exec("CREATE TABLE radio_stations (id INTEGER PRIMARY KEY); CREATE TABLE guild_radio (guild_id TEXT PRIMARY KEY); CREATE TABLE quiz_stats (guild_id TEXT);");
      raw.pragma("user_version = 17");
      raw.close();

      const b = new Database(file);
      expect(b.schemaVersion).toBe(18);
      expect(b.listHistory({ guildId: "g1", limit: 10 })).toHaveLength(1);
      b.radio.replacePool("lofi", [{ url: "https://y/1", title: "t", durationMs: 1, thumbnailUrl: "" }], 1);
      b.close();
      const check = new BetterSqlite3(file);
      const tables = (check.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((t) => t.name);
      check.close();
      expect(tables).not.toEqual(expect.arrayContaining(["radio_stations"]));
      expect(tables.some((t) => t === "guild_radio" || t === "quiz_stats")).toBe(false);
      const c = new Database(file);
      expect(c.schemaVersion).toBe(18); // nothing left to renumber
      c.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("maps every old version onto the current numbering", () => {
    // Old indices 9 (radio), 14 (quiz) and 15 (radio fix) are gone; old 16 (M23) is now 13.
    expect([9, 10, 12, 13, 14, 15, 16, 17].map((v) => legacyUserVersion(v, false))).toEqual([9, 9, 11, 12, 13, 13, 13, 14]);
    expect(legacyUserVersion(17, true)).toBe(14);
    expect(legacyUserVersion(14, true)).toBe(14); // the current code already brought it to 14
  });

  it("reports an unusable path clearly", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "dcdj-db-"));
    try {
      expect(() => new Database(dir)).toThrow(/cannot open database/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  describe("history", () => {
    it("lists newest first with a cursor", () => {
      const db = new Database(":memory:");
      const ids = [1, 2, 3, 4, 5].map((n) => db.addHistory(entry(n)));
      const first = db.listHistory({ guildId: "g1", limit: 2 });
      expect(first.map((r) => r.title)).toEqual(["Song 5", "Song 4"]);
      const next = db.listHistory({ guildId: "g1", limit: 10, before: first[1]!.id });
      expect(next.map((r) => r.id)).toEqual([ids[2], ids[1], ids[0]]);
    });

    it("filters by user and keeps guilds apart", () => {
      const db = new Database(":memory:");
      db.addHistory(entry(1));
      db.addHistory(entry(2, { requestedBy: "u2" }));
      db.addHistory(entry(3, { guildId: "g2" }));
      expect(db.listHistory({ guildId: "g1", limit: 10, userId: "u2" }).map((r) => r.title)).toEqual(["Song 2"]);
      expect(db.listHistory({ guildId: "g1", limit: 10 })).toHaveLength(2);
      const other = db.listHistory({ guildId: "g2", limit: 10 })[0]!;
      expect(db.getHistory("g1", other.id)).toBeNull();
      expect(db.getHistory("g2", other.id)?.title).toBe("Song 3");
    });

    it("keeps at most 1000 rows per guild, pruning the oldest", () => {
      const db = new Database(":memory:");
      db.addHistory(entry(0, { guildId: "g2" }));
      for (let n = 1; n <= HISTORY_LIMIT + 5; n++) db.addHistory(entry(n));
      const rows = db.listHistory({ guildId: "g1", limit: 5000 });
      expect(rows).toHaveLength(HISTORY_LIMIT);
      expect(rows[0]!.title).toBe(`Song ${HISTORY_LIMIT + 5}`);
      expect(rows.at(-1)!.title).toBe("Song 6");
      expect(db.listHistory({ guildId: "g2", limit: 10 })).toHaveLength(1);
    });
  });

  describe("saved queue", () => {
    it("round-trips a snapshot including search_query, and overwrites", () => {
      const db = new Database(":memory:");
      expect(db.getSnapshot("g1")).toBeNull();
      db.saveSnapshot(snap());
      expect(db.getSnapshot("g1")).toEqual(snap());
      db.saveSnapshot(snap({ positionMs: 9, current: null, upcoming: [] }));
      expect(db.getSnapshot("g1")).toMatchObject({ positionMs: 9, current: null, upcoming: [] });
    });

    it("marks resumable, lists live ones, deletes", () => {
      const db = new Database(":memory:");
      db.saveSnapshot(snap());
      db.saveSnapshot(snap({ guildId: "g2" }));
      expect(db.markResumable("g1")).toBe(true);
      expect(db.markResumable("nope")).toBe(false);
      expect(db.listLiveSnapshots().map((s) => s.guildId)).toEqual(["g2"]);
      expect(db.getSnapshot("g1")?.resumable).toBe(true);
      expect(db.deleteSnapshot("g1")).toBe(true);
      expect(db.getSnapshot("g1")).toBeNull();
    });

    it("purges only old resumable snapshots", () => {
      const db = new Database(":memory:");
      db.saveSnapshot(snap({ guildId: "old", resumable: true, updatedAt: 5 }));
      db.saveSnapshot(snap({ guildId: "new", resumable: true, updatedAt: 50 }));
      db.saveSnapshot(snap({ guildId: "live", resumable: false, updatedAt: 5 }));
      expect(db.purgeResumableBefore(10)).toBe(1);
      expect(db.getSnapshot("old")).toBeNull();
      expect(db.getSnapshot("new")).not.toBeNull();
      expect(db.getSnapshot("live")).not.toBeNull();
    });
  });
});
