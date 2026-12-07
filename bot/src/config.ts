import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { FALLBACK_INSTANCE, RANGES, type InstanceSettings } from "./settings.js";

/** Web console settings; present only when the console is enabled (DISCORD_CLIENT_SECRET set). */
export interface WebConfig {
  host: string;
  port: number;
  /** Public origin of the console, no trailing slash: `https://dcdj.example.com`. */
  publicUrl: string;
  /** Signs session cookies. At least 32 characters. */
  sessionSecret: string;
  /** Defaults to the bot's application id (they are the same in Discord). */
  clientId?: string;
  clientSecret: string;
  /** Built frontend to serve (web/dist). The API still runs if it is missing. */
  staticDir: string;
  /** Reverse proxies in front of the console whose X-Forwarded-For is trusted (0 = none). */
  trustProxy: number;
}

/** Spotify links; present only when both credentials are set. */
export interface SpotifyConfig {
  clientId: string;
  clientSecret: string;
}

export interface Config {
  discordToken: string;
  musicAddr: string;
  musicAuthToken: string;
  protoPath: string;
  commandScope: "guild" | "global";
  devGuildId?: string;
  /** Discord user ids allowed to open the instance admin page. May be empty. */
  ownerIds: string[];
  /** Initial limits and defaults; the owners' edits (stored in SQLite) take over from there. */
  instance: InstanceSettings;
  /** SQLite file (history and the saved queue), or ":memory:". Absolute. */
  databasePath: string;
  web?: WebConfig;
  spotify?: SpotifyConfig;
  /** Synced lyrics from LRCLIB (on unless LYRICS_ENABLED is false). */
  lyricsEnabled: boolean;
  /**
   * The radio stations file: RADIO_STATIONS_FILE (must exist), or else `bot/stations.json` when
   * present. `required` is false for the default, whose absence just leaves the radio off.
   */
  radioStations: { path: string; required: boolean };
}

/** Every problem `loadConfig` found, so a deployer can fix them all in one go. */
export class ConfigError extends Error {
  constructor(readonly problems: string[]) {
    super(`Invalid configuration:\n${problems.map((p) => `  - ${p}`).join("\n")}\nSee .env.example for every setting.`);
    this.name = "ConfigError";
  }
}

/** Where to get each required value: shown when it is missing. */
const HINTS: Record<string, string> = {
  DISCORD_TOKEN: "Discord Developer Portal -> your application -> Bot -> Reset Token",
  MUSIC_AUTH_TOKEN: "any long random string, e.g. `openssl rand -hex 32`; the music server needs the same value",
};

/** The secret stored in `file`, or a new random one written there when the file does not exist yet. */
export function readOrCreateSecret(file: string, bytes: number): string {
  try {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, randomBytes(bytes).toString("hex"), { flag: "wx", mode: 0o600 });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw new Error(`cannot create ${file}: ${(e as Error).message}`);
  }
  const secret = readFileSync(file, "utf8").trim();
  if (!secret) throw new Error(`${file} is empty; delete it to have a new secret created`);
  return secret;
}

/**
 * `MUSIC_AUTH_TOKEN`, or else the token the music server created in `MUSIC_AUTH_TOKEN_FILE` (Docker
 * Compose shares that file between the two). The music server starts first, so the file exists.
 */
function loadMusicAuthToken(env: NodeJS.ProcessEnv): string {
  if (env.MUSIC_AUTH_TOKEN) return env.MUSIC_AUTH_TOKEN;
  const file = env.MUSIC_AUTH_TOKEN_FILE?.trim();
  if (!file) return required(env, "MUSIC_AUTH_TOKEN");
  let token: string;
  try {
    token = readFileSync(file, "utf8").trim();
  } catch (e) {
    throw new Error(`MUSIC_AUTH_TOKEN is not set and ${file} cannot be read (the music server creates it on its first start): ${(e as Error).message}`);
  }
  if (!token) throw new Error(`MUSIC_AUTH_TOKEN is not set and ${file} is empty`);
  return token;
}

function required(env: NodeJS.ProcessEnv, name: string): string {
  const v = env[name];
  if (!v) throw new Error(`${name} is not set${HINTS[name] ? ` (${HINTS[name]})` : ""}`);
  return v;
}

/** A number from the environment, rounded up and clamped into the setting's range. */
function initialNumber(env: NodeJS.ProcessEnv, name: string, fallback: number, range: { min: number; max: number }, scale = 1): number {
  const raw = env[name]?.trim();
  if (raw === undefined || raw === "") return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) throw new Error(`${name} must be a positive number, got "${raw}"`);
  return Math.min(range.max, Math.max(range.min, Math.ceil(n / scale)));
}

export function loadInstanceDefaults(env: NodeJS.ProcessEnv): InstanceSettings {
  const f = FALLBACK_INSTANCE;
  return {
    limits: {
      maxQueue: initialNumber(env, "MUSIC_MAX_QUEUE", f.limits.maxQueue, RANGES.maxQueue),
      maxTrackMinutes: initialNumber(env, "MUSIC_MAX_TRACK_SECS", f.limits.maxTrackMinutes, RANGES.maxTrackMinutes, 60),
      maxPlaylistTracks: initialNumber(env, "MUSIC_MAX_PLAYLIST_TRACKS", f.limits.maxPlaylistTracks, RANGES.maxPlaylistTracks),
      maxPlaylists: f.limits.maxPlaylists,
      maxPlaylistSize: f.limits.maxPlaylistSize,
    },
    defaults: { idleLeaveSeconds: initialNumber(env, "IDLE_LEAVE_SECONDS", f.defaults.idleLeaveSeconds, RANGES.idleLeaveSeconds), defaultVolume: f.defaults.defaultVolume },
  };
}

/** `OWNER_IDS`: comma-separated Discord user ids. Empty or unset means nobody can open the owner page. */
export function loadOwnerIds(env: NodeJS.ProcessEnv): string[] {
  const raw = env.OWNER_IDS?.trim();
  if (!raw) return [];
  const ids = raw.split(",").map((s) => s.trim()).filter(Boolean);
  for (const id of ids) {
    if (!/^\d{17,20}$/.test(id)) throw new Error(`OWNER_IDS must be comma-separated Discord user ids (17-20 digits), got "${id}"`);
  }
  return [...new Set(ids)];
}

/**
 * `sessionSecretFile`: where a random SESSION_SECRET is kept when none is set (next to the
 * database). Without it, SESSION_SECRET is required.
 */
export function loadWebConfig(env: NodeJS.ProcessEnv, sessionSecretFile?: string): WebConfig | undefined {
  const clientSecret = env.DISCORD_CLIENT_SECRET;
  if (!clientSecret) return undefined; // console disabled: the bot works exactly as before

  const sessionSecret = env.SESSION_SECRET || (sessionSecretFile ? readOrCreateSecret(sessionSecretFile, 48) : "");
  if (sessionSecret.length < 32) {
    throw new Error("SESSION_SECRET must be at least 32 characters (e.g. `openssl rand -hex 48`), or left unset to have one created");
  }

  const port = Number(env.WEB_PORT ?? 3235);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`WEB_PORT must be a valid port, got "${env.WEB_PORT}"`);
  // The bot serves the console itself, so by default it is opened on the host at WEB_PORT.
  const rawUrl = env.PUBLIC_URL || `http://localhost:${port}`;
  let publicUrl: URL;
  try {
    publicUrl = new URL(rawUrl);
  } catch {
    throw new Error(`PUBLIC_URL is not a valid URL: "${rawUrl}"`);
  }
  if (publicUrl.protocol !== "https:" && publicUrl.hostname !== "localhost" && publicUrl.hostname !== "127.0.0.1") {
    // Discord only accepts plain-http redirect URIs for localhost, and cookies would travel in clear text.
    throw new Error("PUBLIC_URL must use https (http is only allowed for localhost)");
  }

  const trustProxy = Number(env.TRUST_PROXY ?? 1);
  if (!Number.isInteger(trustProxy) || trustProxy < 0 || trustProxy > 10) throw new Error(`TRUST_PROXY must be a number of proxies from 0 to 10, got "${env.TRUST_PROXY}"`);

  return {
    host: env.WEB_HOST ?? "127.0.0.1",
    port,
    publicUrl: publicUrl.origin,
    sessionSecret,
    clientId: env.DISCORD_CLIENT_ID || undefined,
    clientSecret,
    staticDir: env.WEB_STATIC_DIR ?? fileURLToPath(new URL("../../web/dist", import.meta.url)),
    trustProxy,
  };
}

export function loadSpotifyConfig(env: NodeJS.ProcessEnv): SpotifyConfig | undefined {
  const clientId = env.SPOTIFY_CLIENT_ID?.trim();
  const clientSecret = env.SPOTIFY_CLIENT_SECRET?.trim();
  if (!clientId && !clientSecret) return undefined; // Spotify links disabled
  if (!clientId || !clientSecret) throw new Error("SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET must be set together");

  return { clientId, clientSecret };
}

/** `LYRICS_ENABLED`: on by default; "false", "0", "no" or "off" turns it off. */
export function loadLyricsEnabled(env: NodeJS.ProcessEnv): boolean {
  const raw = env.LYRICS_ENABLED?.trim().toLowerCase();
  if (raw === undefined || raw === "") return true;
  if (["true", "1", "yes", "on"].includes(raw)) return true;
  if (["false", "0", "no", "off"].includes(raw)) return false;
  throw new Error(`LYRICS_ENABLED must be true or false, got "${env.LYRICS_ENABLED}"`);
}

export function loadDatabasePath(env: NodeJS.ProcessEnv): string {
  const raw = env.DATABASE_PATH?.trim();
  if (raw === undefined || raw === "") return path.resolve("./data/dcdj.sqlite");
  return raw === ":memory:" ? raw : path.resolve(raw);
}

/** Reads the whole configuration; throws a `ConfigError` listing every problem, not just the first. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const problems: string[] = [];
  const take = <T>(read: () => T): T => {
    try {
      return read();
    } catch (e) {
      problems.push((e as Error).message);
      return undefined as T; // never returned: the problems are thrown below
    }
  };

  const scope = env.COMMAND_SCOPE || "global";
  if (scope !== "guild" && scope !== "global") problems.push(`COMMAND_SCOPE must be "guild" or "global", got "${scope}"`);
  const devGuildId = env.DEV_GUILD_ID || undefined;
  if (scope === "guild" && !devGuildId) problems.push("COMMAND_SCOPE=guild requires DEV_GUILD_ID (the id of your test server)");

  const databasePath = loadDatabasePath(env);
  const config: Config = {
    discordToken: take(() => required(env, "DISCORD_TOKEN")),
    musicAddr: env.MUSIC_GRPC_ADDR ?? "127.0.0.1:50051",
    musicAuthToken: take(() => loadMusicAuthToken(env)),
    protoPath:
      env.MUSIC_PROTO_PATH ?? fileURLToPath(new URL("../../proto/music.proto", import.meta.url)),
    commandScope: scope as Config["commandScope"],
    devGuildId,
    ownerIds: take(() => loadOwnerIds(env)),
    instance: take(() => loadInstanceDefaults(env)),
    databasePath,
    web: take(() => loadWebConfig(env, databasePath === ":memory:" ? undefined : path.join(path.dirname(databasePath), "session-secret"))),
    spotify: take(() => loadSpotifyConfig(env)),
    lyricsEnabled: take(() => loadLyricsEnabled(env)),
    radioStations: env.RADIO_STATIONS_FILE?.trim()
      ? { path: env.RADIO_STATIONS_FILE.trim(), required: true }
      : { path: fileURLToPath(new URL("../stations.json", import.meta.url)), required: false },
  };
  if (problems.length > 0) throw new ConfigError(problems);
  return config;
}
