import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ConfigError, loadConfig, loadInstanceDefaults, loadLyricsEnabled, loadOwnerIds, loadSpotifyConfig, loadWebConfig } from "./config.js";

const base = { DISCORD_TOKEN: "t", MUSIC_AUTH_TOKEN: "m", COMMAND_SCOPE: "guild", DEV_GUILD_ID: "1" };
const tmp = () => mkdtempSync(path.join(tmpdir(), "dcdj-config-"));
const web = { DISCORD_CLIENT_SECRET: "cs", SESSION_SECRET: "x".repeat(32), PUBLIC_URL: "https://dcdj.example.com" };

describe("loadConfig", () => {
  it("registers global commands unless told otherwise", () => {
    expect(loadConfig({ DISCORD_TOKEN: "t", MUSIC_AUTH_TOKEN: "m" })).toMatchObject({ commandScope: "global", devGuildId: undefined });
  });

  it("lists every problem at once, with a hint for the missing tokens", () => {
    let err: unknown;
    try {
      loadConfig({ COMMAND_SCOPE: "guild", OWNER_IDS: "alice", ...web, SESSION_SECRET: "short" });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(ConfigError);
    const problems = (err as ConfigError).problems;
    expect(problems).toHaveLength(5);
    expect(problems.join("\n")).toMatch(/DEV_GUILD_ID[\s\S]*DISCORD_TOKEN is not set \(Discord Developer Portal[\s\S]*MUSIC_AUTH_TOKEN[\s\S]*OWNER_IDS[\s\S]*SESSION_SECRET/);
    expect((err as Error).message).toContain("See .env.example");
  });
});

describe("web console config", () => {
  it("is disabled (and harmless) without a client secret", () => {
    expect(loadConfig(base).web).toBeUndefined();
  });

  it("builds the settings from the environment and normalizes the public origin", () => {
    const w = loadWebConfig({ ...web, PUBLIC_URL: "https://dcdj.example.com/some/path/", WEB_PORT: "9090", WEB_HOST: "0.0.0.0" })!;
    expect(w).toMatchObject({ host: "0.0.0.0", port: 9090, publicUrl: "https://dcdj.example.com", clientSecret: "cs" });
  });

  it("defaults to the console on this host, at its own port", () => {
    const w = loadWebConfig({ DISCORD_CLIENT_SECRET: "cs", SESSION_SECRET: "x".repeat(40) })!;
    expect(w).toMatchObject({ host: "127.0.0.1", port: 3235, publicUrl: "http://localhost:3235", trustProxy: 1 });
    expect(loadWebConfig({ DISCORD_CLIENT_SECRET: "cs", SESSION_SECRET: "x".repeat(40), WEB_PORT: "4000", PUBLIC_URL: "" })!.publicUrl).toBe("http://localhost:4000");
  });

  it("creates a session secret next to the database when none is set, and keeps it", () => {
    const db = path.join(tmp(), "data", "dcdj.sqlite");
    const first = loadConfig({ ...base, DISCORD_CLIENT_SECRET: "cs", DATABASE_PATH: db }).web!.sessionSecret;
    expect(first).toMatch(/^[0-9a-f]{96}$/);
    expect(readFileSync(path.join(path.dirname(db), "session-secret"), "utf8")).toBe(first);
    expect(loadConfig({ ...base, DISCORD_CLIENT_SECRET: "cs", DATABASE_PATH: db }).web!.sessionSecret).toBe(first);
    expect(loadConfig({ ...base, ...web, DATABASE_PATH: db }).web!.sessionSecret).toBe("x".repeat(32));
  });

  it("refuses a weak or missing session secret", () => {
    expect(() => loadWebConfig({ ...web, SESSION_SECRET: "short" })).toThrow(/SESSION_SECRET/);
    expect(() => loadWebConfig({ ...web, SESSION_SECRET: undefined })).toThrow(/SESSION_SECRET/);
  });

  it("only allows plain http for localhost", () => {
    expect(() => loadWebConfig({ ...web, PUBLIC_URL: "http://dcdj.example.com" })).toThrow(/https/);
    expect(loadWebConfig({ ...web, PUBLIC_URL: "http://localhost:5173" })).toBeTruthy();
    expect(loadWebConfig({ ...web, PUBLIC_URL: "http://127.0.0.1:5173" })).toBeTruthy();
  });

  it("rejects an invalid URL or port", () => {
    expect(() => loadWebConfig({ ...web, PUBLIC_URL: "not a url" })).toThrow(/PUBLIC_URL/);
    expect(() => loadWebConfig({ ...web, WEB_PORT: "99999" })).toThrow(/WEB_PORT/);
    expect(() => loadWebConfig({ ...web, WEB_PORT: "abc" })).toThrow(/WEB_PORT/);
  });

  it("reads how many reverse proxies to trust", () => {
    expect(loadWebConfig({ ...web, TRUST_PROXY: "0" })!.trustProxy).toBe(0);
    expect(loadWebConfig({ ...web, TRUST_PROXY: "2" })!.trustProxy).toBe(2);
    for (const bad of ["true", "-1", "1.5", "11"]) expect(() => loadWebConfig({ ...web, TRUST_PROXY: bad }), bad).toThrow(/TRUST_PROXY/);
  });
});

describe("music server token", () => {
  it("comes from MUSIC_AUTH_TOKEN, or else from the file the music server created", () => {
    const file = path.join(tmp(), "music-auth-token");
    writeFileSync(file, "abc123\n");
    const noToken = { ...base, MUSIC_AUTH_TOKEN: undefined };
    expect(loadConfig({ ...noToken, MUSIC_AUTH_TOKEN_FILE: file }).musicAuthToken).toBe("abc123");
    expect(loadConfig({ ...base, MUSIC_AUTH_TOKEN_FILE: file }).musicAuthToken).toBe("m");
    expect(() => loadConfig({ ...noToken, MUSIC_AUTH_TOKEN_FILE: path.join(tmp(), "missing") })).toThrow(/music server creates it/);
    expect(() => loadConfig(noToken)).toThrow(/MUSIC_AUTH_TOKEN is not set/);
  });
});

describe("spotify config", () => {
  it("is disabled without credentials", () => {
    expect(loadConfig(base).spotify).toBeUndefined();
    expect(loadSpotifyConfig({ SPOTIFY_CLIENT_ID: "", SPOTIFY_CLIENT_SECRET: " " })).toBeUndefined();
  });

  it("needs both credentials", () => {
    expect(() => loadSpotifyConfig({ SPOTIFY_CLIENT_ID: "id" })).toThrow(/together/);
    expect(() => loadConfig({ ...base, SPOTIFY_CLIENT_SECRET: "s" })).toThrow(/SPOTIFY_CLIENT_ID/);
  });

  it("reads only the credentials (the playlist limit is an instance setting now)", () => {
    expect(loadConfig({ ...base, SPOTIFY_CLIENT_ID: "id", SPOTIFY_CLIENT_SECRET: "s" }).spotify).toEqual({ clientId: "id", clientSecret: "s" });
  });
});

describe("owner ids", () => {
  const A = "100000000000000001";
  const B = "100000000000000002";

  it("is empty when unset or blank", () => {
    expect(loadConfig(base).ownerIds).toEqual([]);
    expect(loadOwnerIds({ OWNER_IDS: "  " })).toEqual([]);
  });

  it("parses a comma-separated list, trimming and de-duplicating", () => {
    expect(loadOwnerIds({ OWNER_IDS: ` ${A}, ${B} ,${A},` })).toEqual([A, B]);
    expect(loadConfig({ ...base, OWNER_IDS: A }).ownerIds).toEqual([A]);
  });

  it("rejects anything that is not a snowflake", () => {
    expect(() => loadOwnerIds({ OWNER_IDS: "alice" })).toThrow(/OWNER_IDS/);
    expect(() => loadOwnerIds({ OWNER_IDS: `${A},123` })).toThrow(/OWNER_IDS/);
    expect(() => loadOwnerIds({ OWNER_IDS: `${A};${B}` })).toThrow(/OWNER_IDS/);
    expect(() => loadConfig({ ...base, OWNER_IDS: "<@123>" })).toThrow(/OWNER_IDS/);
  });
});

describe("instance defaults from the environment", () => {
  it("uses the music server's defaults when nothing is set", () => {
    expect(loadConfig(base).instance).toEqual({ limits: { maxQueue: 500, maxTrackMinutes: 180, maxPlaylistTracks: 100, maxPlaylists: 100, maxPlaylistSize: 1000 }, defaults: { idleLeaveSeconds: 300, defaultVolume: 100 } });
  });

  it("reads the existing variables and keeps them inside the allowed ranges", () => {
    const i = loadInstanceDefaults({ MUSIC_MAX_QUEUE: "50", MUSIC_MAX_PLAYLIST_TRACKS: "40", MUSIC_MAX_TRACK_SECS: "3601", IDLE_LEAVE_SECONDS: "10" });
    expect(i.limits).toEqual({ maxQueue: 50, maxPlaylistTracks: 40, maxTrackMinutes: 61, maxPlaylists: 100, maxPlaylistSize: 1000 });
    expect(i.defaults.idleLeaveSeconds).toBe(60); // clamped up
    expect(loadInstanceDefaults({ MUSIC_MAX_QUEUE: "999999" }).limits.maxQueue).toBe(5000);
  });

  it("rejects values that are not positive numbers", () => {
    expect(() => loadInstanceDefaults({ IDLE_LEAVE_SECONDS: "soon" })).toThrow(/IDLE_LEAVE_SECONDS/);
    expect(() => loadInstanceDefaults({ MUSIC_MAX_QUEUE: "0" })).toThrow(/MUSIC_MAX_QUEUE/);
  });
});

describe("database path", () => {
  it("defaults to ./data/dcdj.sqlite under the working directory", () => {
    expect(loadConfig(base).databasePath).toBe(path.resolve("./data/dcdj.sqlite"));
  });

  it("takes DATABASE_PATH, resolving relative paths, and allows :memory:", () => {
    expect(loadConfig({ ...base, DATABASE_PATH: "/srv/dcdj/db.sqlite" }).databasePath).toBe(path.resolve("/srv/dcdj/db.sqlite"));
    expect(loadConfig({ ...base, DATABASE_PATH: "x/y.db" }).databasePath).toBe(path.resolve("x/y.db"));
    expect(loadConfig({ ...base, DATABASE_PATH: ":memory:" }).databasePath).toBe(":memory:");
    expect(loadConfig({ ...base, DATABASE_PATH: "  " }).databasePath).toBe(path.resolve("./data/dcdj.sqlite"));
  });
});

describe("lyrics switch", () => {
  it("is on by default and when blank", () => {
    expect(loadLyricsEnabled({})).toBe(true);
    expect(loadLyricsEnabled({ LYRICS_ENABLED: " " })).toBe(true);
    expect(loadConfig(base).lyricsEnabled).toBe(true);
  });

  it("turns off with false, 0, no or off in any case", () => {
    for (const v of ["false", "FALSE", "0", "no", "Off"]) expect(loadLyricsEnabled({ LYRICS_ENABLED: v }), v).toBe(false);
    expect(loadConfig({ ...base, LYRICS_ENABLED: "false" }).lyricsEnabled).toBe(false);
  });

  it("accepts true spellings and rejects anything else", () => {
    for (const v of ["true", "1", "YES", "on"]) expect(loadLyricsEnabled({ LYRICS_ENABLED: v }), v).toBe(true);
    expect(() => loadLyricsEnabled({ LYRICS_ENABLED: "maybe" })).toThrow(/LYRICS_ENABLED/);
  });
});
