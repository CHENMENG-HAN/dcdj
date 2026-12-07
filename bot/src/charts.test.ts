import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import BetterSqlite3 from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { Database, type PlayInput } from "./database.js";

const DAY = 86_400_000;
const NOW = 1_800_000_000_000;
const play = (n: number, ago: number, over: Partial<PlayInput> = {}): PlayInput => ({
  guildId: "g1",
  url: `https://y/${n}`,
  title: `Song ${n}`,
  thumbnailUrl: `thumb${n}`,
  durationMs: 1000 * n,
  requestedBy: "u1",
  playedAt: NOW - ago,
  listenedMs: 1000,
  ...over,
});

describe("migration 8 (plays)", () => {
  it("copies existing history into plays (listened unknown) and adds the guild setting column", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "dcdj-m15-"));
    const file = path.join(dir, "old.sqlite");
    try {
      // Build a version-7 file: migrate, then take the new objects away again.
      new Database(file).close();
      const raw = new BetterSqlite3(file);
      raw.exec("DROP TABLE plays; ALTER TABLE guild_settings DROP COLUMN show_requester_chart;");
      raw.exec("INSERT INTO history (guild_id, title, url, duration_ms, thumbnail_url, requested_by, played_at) VALUES ('g1', 'A', 'https://a', 100, 't', 'u1', 111), ('g2', 'B', 'https://b', 200, '', 'u2', 222), ('g1', 'A', 'https://a', 100, 't', 'u2', 333);");
      raw.exec("INSERT INTO guild_settings (guild_id) VALUES ('g1');");
      raw.exec("ALTER TABLE user_prefs DROP COLUMN home_order_json; ALTER TABLE user_prefs DROP COLUMN home_hidden_json; ALTER TABLE user_prefs DROP COLUMN share_like_activity; DROP TABLE user_favorites; DROP TABLE youtube_subtitles_cache; DROP TABLE favorite_shares;"); // migrations 10-14 come after the rewind point
      raw.exec("DROP TABLE IF EXISTS radio_pool; DROP TABLE IF EXISTS radio_pool_meta; DROP TABLE IF EXISTS radio_blacklist; DROP TABLE IF EXISTS quiz_player_stats; DROP TABLE IF EXISTS quiz_played;"); // M24, M25a and quiz_played come after the rewind point
      raw.pragma("user_version = 7");
      raw.close();

      const db = new Database(file);
      expect(db.schemaVersion).toBe(18);
      expect(db.trackChart("g1", "all", 1000)).toEqual([{ rank: 1, url: "https://a", title: "A", thumbnailUrl: "t", durationMs: 100, plays: 2, lastPlayedAt: 333 }]);
      expect(db.trackChart("g2", "all", 1000)).toHaveLength(1);
      expect(db.requesterChart("g1", "all", 1000).map((r) => [r.rank, r.userId, r.plays, r.listenedMs])).toEqual([
        [1, "u2", 1, 0],
        [1, "u1", 1, 0],
      ]);
      expect(db.getGuildSettings("g1")?.showRequesterChart).toBe(true);
      db.close();

      const check = new BetterSqlite3(file);
      expect(check.prepare("SELECT COUNT(*) AS n, COUNT(listened_ms) AS known FROM plays").get()).toEqual({ n: 3, known: 0 });
      check.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("trackChart", () => {
  it("counts plays per url, the newest play supplies the title, ties share a rank", () => {
    const db = new Database(":memory:");
    db.addPlay(play(1, 3 * DAY, { title: "Old title", thumbnailUrl: "old" }));
    db.addPlay(play(1, 1 * DAY, { title: "New title", thumbnailUrl: "new", durationMs: 5 }));
    db.addPlay(play(2, 2 * DAY));
    db.addPlay(play(3, DAY / 2));
    db.addPlay(play(4, 2 * DAY));
    db.addPlay(play(4, 4 * DAY));
    const chart = db.trackChart("g1", "all", NOW);
    expect(chart.map((r) => [r.rank, r.url, r.plays])).toEqual([
      [1, "https://y/1", 2],
      [1, "https://y/4", 2],
      [3, "https://y/3", 1],
      [3, "https://y/2", 1],
    ]);
    expect(chart[0]).toMatchObject({ title: "New title", thumbnailUrl: "new", durationMs: 5, lastPlayedAt: NOW - DAY });
  });

  it("puts the more recently played url first within a tie", () => {
    const db = new Database(":memory:");
    db.addPlay(play(1, 5 * DAY));
    db.addPlay(play(2, 1 * DAY));
    db.addPlay(play(3, 3 * DAY));
    expect(db.trackChart("g1", "all", NOW).map((r) => r.url)).toEqual(["https://y/2", "https://y/3", "https://y/1"]);
  });

  it("uses rolling ranges: 7 and 30 days", () => {
    const db = new Database(":memory:");
    db.addPlay(play(1, 6.9 * DAY));
    db.addPlay(play(2, 7.1 * DAY));
    db.addPlay(play(3, 29.9 * DAY));
    db.addPlay(play(4, 30.1 * DAY));
    const urls = (r: "week" | "month" | "all") => db.trackChart("g1", r, NOW).map((x) => x.url.slice(-1)).sort();
    expect(urls("week")).toEqual(["1"]);
    expect(urls("month")).toEqual(["1", "2", "3"]);
    expect(urls("all")).toEqual(["1", "2", "3", "4"]);
  });

  it("keeps guilds apart, includes autoplay plays, and stops at 50", () => {
    const db = new Database(":memory:");
    db.addPlay(play(1, 1000, { requestedBy: "autoplay" }));
    db.addPlay(play(3, 1000, { guildId: "g2" }));
    expect(db.trackChart("g1", "all", NOW)).toHaveLength(1);
    for (let i = 10; i < 70; i++) db.addPlay(play(i, 1000));
    expect(db.trackChart("g1", "all", NOW)).toHaveLength(50);
    expect(db.trackChart("nobody", "all", NOW)).toEqual([]);
  });
});

describe("requesterChart", () => {
  it("counts plays and listened time per person, skipping autoplay, the radio and unknown times", () => {
    const db = new Database(":memory:");
    db.addPlay(play(1, DAY, { requestedBy: "a", listenedMs: 60_000 }));
    db.addPlay(play(2, DAY, { requestedBy: "a", listenedMs: null }));
    db.addPlay(play(3, DAY, { requestedBy: "a", listenedMs: 30_000 }));
    db.addPlay(play(4, DAY, { requestedBy: "b", listenedMs: 10_000 }));
    db.addPlay(play(5, DAY, { requestedBy: "autoplay" }));
    db.addPlay(play(6, DAY, { requestedBy: "radio" }));
    db.addPlay(play(6, DAY, { requestedBy: "radio:lofi" }));
    db.addPlay(play(7, DAY, { requestedBy: "c", guildId: "g2" }));
    expect(db.requesterChart("g1", "all", NOW)).toEqual([
      { rank: 1, userId: "a", plays: 3, listenedMs: 90_000 },
      { rank: 2, userId: "b", plays: 1, listenedMs: 10_000 },
    ]);
  });

  it("ranks ties 1, 1, 3, honours ranges and the limit", () => {
    const db = new Database(":memory:");
    db.addPlay(play(1, DAY, { requestedBy: "a" }));
    db.addPlay(play(1, 2 * DAY, { requestedBy: "a" }));
    db.addPlay(play(2, DAY / 2, { requestedBy: "b" }));
    db.addPlay(play(2, 2 * DAY, { requestedBy: "b" }));
    db.addPlay(play(3, DAY, { requestedBy: "c" }));
    db.addPlay(play(3, 20 * DAY, { requestedBy: "d" }));
    expect(db.requesterChart("g1", "week", NOW).map((r) => [r.rank, r.userId])).toEqual([[1, "b"], [1, "a"], [3, "c"]]);
    expect(db.requesterChart("g1", "month", NOW).map((r) => r.userId)).toContain("d");
    for (let i = 0; i < 60; i++) db.addPlay(play(9, DAY, { requestedBy: `x${i}` }));
    expect(db.requesterChart("g1", "all", NOW)).toHaveLength(50);
  });
});

describe("getPlayByUrl", () => {
  it("returns the newest play of the url in that guild only", () => {
    const db = new Database(":memory:");
    db.addPlay(play(1, 2 * DAY, { title: "old" }));
    db.addPlay(play(1, DAY, { title: "new" }));
    db.addPlay(play(2, DAY, { guildId: "g2" }));
    expect(db.getPlayByUrl("g1", "https://y/1")).toMatchObject({ title: "new" });
    expect(db.getPlayByUrl("g1", "https://y/2")).toBeNull();
  });
});
