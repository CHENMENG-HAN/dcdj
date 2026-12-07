import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import BetterSqlite3 from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { Database } from "./database.js";
import { DEFAULT_PREFS, FALLBACK_INSTANCE, HOME_SECTIONS, Settings, SettingsError, toMusicLimits } from "./settings.js";

const fresh = (initial = FALLBACK_INSTANCE) => {
  const db = new Database(":memory:");
  return { db, settings: new Settings(db, initial) };
};

describe("migration 2", () => {
  it("creates the settings tables on a new database", () => {
    const db = new Database(":memory:");
    expect(db.schemaVersion).toBe(18);
    // The tables are usable straight away.
    expect(db.getUserPrefs("u")).toEqual({});
    expect(db.getGuildSettings("g")).toBeNull();
    expect(db.getInstanceValues()).toEqual({});
  });

  it("upgrades a version 1 file in place and keeps its data", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "dcdj-m2-"));
    const file = path.join(dir, "v1.sqlite");
    try {
      const raw = new BetterSqlite3(file);
      raw.exec("CREATE TABLE history (id INTEGER PRIMARY KEY, guild_id TEXT NOT NULL, title TEXT NOT NULL DEFAULT '', url TEXT NOT NULL DEFAULT '', duration_ms INTEGER NOT NULL DEFAULT 0, thumbnail_url TEXT NOT NULL DEFAULT '', requested_by TEXT NOT NULL DEFAULT '', played_at INTEGER NOT NULL DEFAULT 0); INSERT INTO history (guild_id) VALUES ('keep-me');");
      raw.exec("DROP TABLE IF EXISTS radio_pool; DROP TABLE IF EXISTS radio_pool_meta; DROP TABLE IF EXISTS radio_blacklist; DROP TABLE IF EXISTS quiz_player_stats; DROP TABLE IF EXISTS quiz_played;"); // M24, M25a and quiz_played come after the rewind point
      raw.pragma("user_version = 1");
      raw.close();

      const db = new Database(file);
      expect(db.schemaVersion).toBe(18);
      db.setGuildSettings("g1", { autoplay: true });
      expect(db.getGuildSettings("g1")?.autoplay).toBe(true);
      db.close();

      const again = new Database(file); // idempotent on reopen
      expect(again.schemaVersion).toBe(18);
      expect(again.getGuildSettings("g1")?.autoplay).toBe(true);
      again.close();

      const check = new BetterSqlite3(file);
      expect(check.prepare("SELECT guild_id FROM history").all()).toEqual([{ guild_id: "keep-me" }]);
      check.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("user prefs", () => {
  it("returns the defaults until something is saved", () => {
    const { settings } = fresh();
    expect(settings.getUserPrefs("u1")).toEqual(DEFAULT_PREFS);
    expect(DEFAULT_PREFS).toEqual({
      theme: "system",
      locale: "system",
      upNextOpen: false,
      fxStyle: "classic",
      fxIntensity: 80,
      fxSpeed: 100,
      homeOrder: [...HOME_SECTIONS],
      homeHidden: [],
      shareLikeActivity: true,
    });
  });

  it("saves any subset and keeps the rest, per user", () => {
    const { settings } = fresh();
    expect(settings.setUserPrefs("u1", { theme: "dark" })).toEqual({ ...DEFAULT_PREFS, theme: "dark" });
    settings.setUserPrefs("u1", { locale: "zh-TW", upNextOpen: true });
    expect(settings.getUserPrefs("u1")).toEqual({ ...DEFAULT_PREFS, theme: "dark", locale: "zh-TW", upNextOpen: true });
    expect(settings.getUserPrefs("u2")).toEqual(DEFAULT_PREFS);
  });

  it("rejects values outside the allowed sets", () => {
    const { settings } = fresh();
    expect(() => settings.setUserPrefs("u1", { theme: "neon" as never })).toThrow(SettingsError);
    expect(() => settings.setUserPrefs("u1", { locale: "fr" as never })).toThrow(SettingsError);
    expect(() => settings.setUserPrefs("u1", { upNextOpen: "yes" as never })).toThrow(SettingsError);
    expect(() => settings.setUserPrefs("u1", { fxStyle: "plasma" as never })).toThrow(SettingsError);
    for (const bad of [-1, 101, 50.5, "80", Number.NaN]) expect(() => settings.setUserPrefs("u1", { fxIntensity: bad as never })).toThrow(SettingsError);
    for (const bad of [-1, 301, 1.5, "100"]) expect(() => settings.setUserPrefs("u1", { fxSpeed: bad as never })).toThrow(SettingsError);
    for (const bad of ["favorites", [], ["favorites", "favorites", "shared", "mine", "charts"], ["favorites", "shared", "mine", "charts", "unknown"]]) {
      expect(() => settings.setUserPrefs("u1", { homeOrder: bad as never })).toThrow(SettingsError);
    }
    for (const bad of ["favorites", ["favorites", "favorites"], ["unknown"]]) {
      expect(() => settings.setUserPrefs("u1", { homeHidden: bad as never })).toThrow(SettingsError);
    }
    for (const bad of ["yes", 1, 0, null]) {
      expect(() => settings.setUserPrefs("u1", { shareLikeActivity: bad as never })).toThrow(SettingsError);
    }
    expect(settings.getUserPrefs("u1")).toEqual(DEFAULT_PREFS);
  });

  it("saves the full-screen background prefs (M17), home section prefs (M19), and shareLikeActivity (M23)", () => {
    const { settings } = fresh();
    expect(settings.setUserPrefs("u1", { fxStyle: "neon" })).toEqual({ ...DEFAULT_PREFS, fxStyle: "neon" });
    settings.setUserPrefs("u1", { fxIntensity: 0, fxSpeed: 300, shareLikeActivity: false });
    expect(settings.getUserPrefs("u1")).toEqual({ ...DEFAULT_PREFS, fxStyle: "neon", fxIntensity: 0, fxSpeed: 300, shareLikeActivity: false });
    settings.setUserPrefs("u1", { shareLikeActivity: true });
    expect(settings.getUserPrefs("u1").shareLikeActivity).toBe(true);
    const reordered = ["recent", "favorites", "shared", "mine", "charts"] as const;
    settings.setUserPrefs("u1", { homeOrder: [...reordered], homeHidden: ["charts", "recent"] });
    expect(settings.getUserPrefs("u1")).toEqual({
      ...DEFAULT_PREFS,
      fxStyle: "neon",
      fxIntensity: 0,
      fxSpeed: 300,
      homeOrder: [...reordered, "radio"], // the sections the order leaves out go at the end
      homeHidden: ["charts", "recent"],
      shareLikeActivity: true,
    });
    expect(settings.getUserPrefs("u2")).toEqual(DEFAULT_PREFS);
  });
});

describe("migration 14 (M23 share_like_activity)", () => {
  it("adds share_like_activity and treats NULL as true, 0 as false, 1 as true", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "dcdj-m14-"));
    const file = path.join(dir, "v13.sqlite");
    try {
      const first = new Database(file);
      first.setUserPrefs("existing", { theme: "dark" });
      first.close();

      const raw = new BetterSqlite3(file);
      raw.exec("ALTER TABLE user_prefs DROP COLUMN share_like_activity;");
      raw.exec("DROP TABLE IF EXISTS radio_pool; DROP TABLE IF EXISTS radio_pool_meta; DROP TABLE IF EXISTS radio_blacklist; DROP TABLE IF EXISTS quiz_player_stats; DROP TABLE IF EXISTS quiz_played;"); // M24, M25a and quiz_played come after the rewind point
      raw.pragma("user_version = 13");
      raw.close();

      const db = new Database(file);
      try {
        expect(db.schemaVersion).toBe(18);
        expect(db.getUserPrefs("existing").shareLikeActivity).toBe(true);
        db.setUserPrefs("existing", { shareLikeActivity: false });
        expect(db.getUserPrefs("existing").shareLikeActivity).toBe(false);
        db.setUserPrefs("existing", { shareLikeActivity: true });
        expect(db.getUserPrefs("existing").shareLikeActivity).toBe(true);
      } finally {
        db.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("migration 7 (M17 prefs)", () => {
  it("adds the fx columns to an existing user_prefs row with the defaults", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "dcdj-m7-"));
    const file = path.join(dir, "v6.sqlite");
    try {
      const first = new Database(file);
      first.setUserPrefs("old", { theme: "dark" });
      first.close();
      // Pretend the file was last opened by a build that stopped at migration 6: drop the new columns and rewind.
      const raw = new BetterSqlite3(file);
      raw.exec("ALTER TABLE user_prefs DROP COLUMN fx_style; ALTER TABLE user_prefs DROP COLUMN fx_intensity; ALTER TABLE user_prefs DROP COLUMN fx_speed; ALTER TABLE user_prefs DROP COLUMN home_order_json; ALTER TABLE user_prefs DROP COLUMN home_hidden_json; ALTER TABLE user_prefs DROP COLUMN share_like_activity; DROP TABLE plays; ALTER TABLE guild_settings DROP COLUMN show_requester_chart;");
      raw.exec("DROP TABLE user_favorites; DROP TABLE youtube_subtitles_cache; DROP TABLE favorite_shares;"); // migrations 10-14 come after the rewind point
      raw.exec("DROP TABLE IF EXISTS radio_pool; DROP TABLE IF EXISTS radio_pool_meta; DROP TABLE IF EXISTS radio_blacklist; DROP TABLE IF EXISTS quiz_player_stats; DROP TABLE IF EXISTS quiz_played;"); // M24, M25a and quiz_played come after the rewind point
      raw.pragma("user_version = 6");
      raw.close();
      const db = new Database(file);
      try {
        expect(db.schemaVersion).toBe(18);
        expect(db.getUserPrefs("old")).toMatchObject({ theme: "dark", fxStyle: "classic", fxIntensity: 80, fxSpeed: 100 });
      } finally {
        db.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("migration 9 (classic is the default background)", () => {
  it("moves rows on the old liquid default to classic, keeps other choices, and new rows start on classic", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "dcdj-m9-"));
    const file = path.join(dir, "v8.sqlite");
    try {
      const first = new Database(file);
      first.close();
      const raw = new BetterSqlite3(file);
      raw.exec("INSERT INTO user_prefs (user_id, fx_style) VALUES ('was-default', 'liquid'), ('chose-soft', 'soft');");
      raw.exec("ALTER TABLE user_prefs DROP COLUMN home_order_json; ALTER TABLE user_prefs DROP COLUMN home_hidden_json; ALTER TABLE user_prefs DROP COLUMN share_like_activity; DROP TABLE user_favorites; DROP TABLE youtube_subtitles_cache; DROP TABLE favorite_shares;"); // migrations 10-14 come after the rewind point
      raw.exec("DROP TABLE IF EXISTS radio_pool; DROP TABLE IF EXISTS radio_pool_meta; DROP TABLE IF EXISTS radio_blacklist; DROP TABLE IF EXISTS quiz_player_stats; DROP TABLE IF EXISTS quiz_played;"); // M24, M25a and quiz_played come after the rewind point
      raw.pragma("user_version = 8");
      raw.close();
      const db = new Database(file);
      try {
        expect(db.schemaVersion).toBe(18);
        expect(db.getUserPrefs("was-default").fxStyle).toBe("classic");
        expect(db.getUserPrefs("chose-soft").fxStyle).toBe("soft");
        db.setUserPrefs("new", { theme: "light" });
        expect(db.getUserPrefs("new")).toMatchObject({ theme: "light", fxStyle: "classic" });
        db.setUserPrefs("picker", { fxStyle: "liquid" });
        expect(db.getUserPrefs("picker").fxStyle).toBe("liquid");
      } finally {
        db.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("instance settings", () => {
  it("starts from the initial (environment) values", () => {
    const { settings } = fresh({ limits: { maxQueue: 50, maxTrackMinutes: 10, maxPlaylistTracks: 20, maxPlaylists: 7, maxPlaylistSize: 70 }, defaults: { idleLeaveSeconds: 120, defaultVolume: 80 } });
    expect(settings.getInstance()).toEqual({ limits: { maxQueue: 50, maxTrackMinutes: 10, maxPlaylistTracks: 20, maxPlaylists: 7, maxPlaylistSize: 70 }, defaults: { idleLeaveSeconds: 120, defaultVolume: 80 } });
  });

  it("stores edits, which win over the initial values and survive a new Settings object", () => {
    const { db, settings } = fresh();
    const next = settings.setInstance({ limits: { maxQueue: 42 }, defaults: { defaultVolume: 60 } });
    expect(next.limits).toEqual({ maxQueue: 42, maxTrackMinutes: 180, maxPlaylistTracks: 100, maxPlaylists: 100, maxPlaylistSize: 1000 });
    expect(next.defaults).toEqual({ idleLeaveSeconds: 300, defaultVolume: 60 });
    expect(new Settings(db, { limits: { maxQueue: 1, maxTrackMinutes: 1, maxPlaylistTracks: 1, maxPlaylists: 1, maxPlaylistSize: 1 }, defaults: { idleLeaveSeconds: 60, defaultVolume: 1 } }).getInstance().limits.maxQueue).toBe(42);
  });

  it("validates ranges and stores nothing when one value is bad", () => {
    const { settings } = fresh();
    for (const bad of [{ limits: { maxQueue: 0 } }, { limits: { maxQueue: 5001 } }, { limits: { maxTrackMinutes: 1441 } }, { limits: { maxPlaylistTracks: 1001 } }, { limits: { maxPlaylists: 1001 } }, { limits: { maxPlaylists: 0 } }, { limits: { maxPlaylistSize: 5001 } }, { limits: { maxPlaylistSize: 0 } }, { defaults: { idleLeaveSeconds: 59 } }, { defaults: { idleLeaveSeconds: 3601 } }, { defaults: { defaultVolume: 151 } }, { limits: { maxQueue: 1.5 } }]) {
      expect(() => settings.setInstance(bad), JSON.stringify(bad)).toThrow(SettingsError);
    }
    expect(() => settings.setInstance({ limits: { maxQueue: 10 }, defaults: { defaultVolume: 999 } })).toThrow(SettingsError);
    expect(settings.getInstance()).toEqual(FALLBACK_INSTANCE);
  });

  it("converts the limits for the music server (minutes to milliseconds)", () => {
    expect(toMusicLimits({ maxQueue: 7, maxTrackMinutes: 3, maxPlaylistTracks: 9, maxPlaylists: 5, maxPlaylistSize: 6 })).toEqual({ maxQueue: 7, maxTrackDurationMs: 180_000, maxPlaylistTracks: 9 });
  });
});

describe("guild settings", () => {
  it("defaults: DJ and autoplay off, no role, loudnorm off, volume and idle time from the instance defaults", () => {
    const { settings } = fresh();
    expect(settings.getGuild("g1")).toEqual({ djEnabled: false, djRoleId: null, autoplay: false, defaultVolume: 100, idleLeaveSeconds: 300, loudnorm: false, showRequesterChart: true });
  });

  it("a guild that never chose a volume or idle time follows later changes to the instance defaults", () => {
    const { settings } = fresh();
    settings.setGuild("g1", { autoplay: true });
    settings.setInstance({ defaults: { defaultVolume: 70, idleLeaveSeconds: 600 } });
    expect(settings.getGuild("g1")).toMatchObject({ autoplay: true, defaultVolume: 70, idleLeaveSeconds: 600 });
    settings.setGuild("g1", { defaultVolume: 20 });
    settings.setInstance({ defaults: { defaultVolume: 90 } });
    expect(settings.getGuild("g1").defaultVolume).toBe(20); // chosen by the guild
    expect(settings.getGuild("g1").idleLeaveSeconds).toBe(600);
  });

  it("saves any subset, keeps guilds apart and can clear the role", () => {
    const { settings } = fresh();
    settings.setGuild("g1", { djEnabled: true, djRoleId: "700000000000000001" });
    settings.setGuild("g1", { loudnorm: true });
    settings.setGuild("g2", { idleLeaveSeconds: 90 });
    expect(settings.getGuild("g1")).toMatchObject({ djEnabled: true, djRoleId: "700000000000000001", loudnorm: true });
    expect(settings.getGuild("g2")).toMatchObject({ djEnabled: false, idleLeaveSeconds: 90, loudnorm: false, showRequesterChart: true });
    settings.setGuild("g1", { djRoleId: null });
    expect(settings.getGuild("g1").djRoleId).toBeNull();
  });

  it("validates values", () => {
    const { settings } = fresh();
    for (const bad of [{ defaultVolume: 151 }, { defaultVolume: -1 }, { idleLeaveSeconds: 59 }, { idleLeaveSeconds: 3601 }, { djRoleId: "not-a-role" }, { djEnabled: "yes" }, { loudnorm: 1 }] as Record<string, unknown>[]) {
      expect(() => settings.setGuild("g1", bad as never), JSON.stringify(bad)).toThrow(SettingsError);
    }
    expect(settings.getGuild("g1")).toMatchObject({ djEnabled: false, defaultVolume: 100 });
  });

  it("lists the guilds with loudnorm on", () => {
    const { settings } = fresh();
    settings.setGuild("g1", { loudnorm: true });
    settings.setGuild("g2", { loudnorm: false, showRequesterChart: true });
    settings.setGuild("g3", { loudnorm: true });
    settings.setGuild("g3", { loudnorm: false, showRequesterChart: true });
    expect(settings.loudnormGuilds()).toEqual(["g1"]);
  });
});
