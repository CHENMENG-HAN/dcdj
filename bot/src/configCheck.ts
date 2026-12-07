import { accessSync, constants, existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { status as grpcStatus } from "@grpc/grpc-js";
import { type Config, ConfigError, loadConfig } from "./config.js";
import type { ServerInfo } from "./musicClient.js";
import { loadStations, loadStationsIfPresent } from "./radio/stations.js";

/**
 * `check-config`: everything a deployer usually gets wrong, checked in one run. The bot's own
 * startup only validates the settings; this also reads the local files and calls Discord and the
 * music server, so a wrong token shows up here instead of as a crash loop.
 */

export interface CheckResult {
  status: "ok" | "warn" | "fail";
  text: string;
}

export interface CheckDeps {
  fetch: typeof fetch;
  /** Asks the music server for its version, with the configured address and token. */
  musicInfo: (cfg: Config) => Promise<ServerInfo>;
  /** Searches for a song and extracts its audio, as `/play` would; the title, or null if it failed. */
  musicTrial: (cfg: Config) => Promise<string | null>;
}

/** FAQ entry for audio sites refusing to serve a host (common on data-center IP addresses). */
const BLOCKED_FAQ = "https://github.com/CHENMENG-HAN/dcdj/blob/main/docs/faq.md#songs-fail-with-confirm-youre-not-a-bot-what-can-i-do";

const ok = (text: string): CheckResult => ({ status: "ok", text });
const warn = (text: string): CheckResult => ({ status: "warn", text });
const fail = (text: string): CheckResult => ({ status: "fail", text });
const reason = (e: unknown) => (e as Error).message;

export async function checkConfig(env: NodeJS.ProcessEnv, deps: CheckDeps): Promise<CheckResult[]> {
  let cfg: Config;
  try {
    cfg = loadConfig(env);
  } catch (e) {
    if (e instanceof ConfigError) return e.problems.map(fail);
    throw e;
  }
  return [
    ok(`settings (commands: ${cfg.commandScope === "guild" ? `guild ${cfg.devGuildId}` : "global"})`),
    checkStations(cfg),
    checkDatabase(cfg),
    checkWeb(cfg),
    await checkDiscord(cfg, deps),
    ...(await checkMusic(cfg, deps)),
  ];
}

function checkStations(cfg: Config): CheckResult {
  const { path: file, required } = cfg.radioStations;
  try {
    const stations = required ? loadStations(file) : loadStationsIfPresent(file);
    if (stations.length === 0) return warn("radio: off, no stations file (copy bot/stations.example.json and set RADIO_STATIONS_FILE)");
    return ok(`radio: ${stations.length} stations from ${file}`);
  } catch (e) {
    return fail(`radio: ${reason(e)}`);
  }
}

function checkDatabase(cfg: Config): CheckResult {
  if (cfg.databasePath === ":memory:") return warn("database: in memory, nothing is kept across restarts");
  const dir = path.dirname(cfg.databasePath);
  try {
    mkdirSync(dir, { recursive: true }); // the bot creates it the same way on startup
    accessSync(dir, constants.W_OK);
    return ok(`database: ${cfg.databasePath}`);
  } catch (e) {
    return fail(`database: cannot write to ${dir} (${reason(e)}); a bind-mounted directory must belong to uid 1000 (\`sudo chown 1000:1000 <dir>\`)`);
  }
}

function checkWeb(cfg: Config): CheckResult {
  if (!cfg.web) return ok("web console: off (set DISCORD_CLIENT_SECRET to turn it on)");
  if (!existsSync(path.join(cfg.web.staticDir, "index.html"))) {
    return warn(`web console: ${cfg.web.publicUrl}, but the built pages are missing from ${cfg.web.staticDir} (run \`npm --prefix web run build\`); only the API will answer`);
  }
  return ok(`web console: ${cfg.web.publicUrl} (Discord OAuth2 redirect: ${cfg.web.publicUrl}/auth/callback)`);
}

async function checkDiscord(cfg: Config, deps: CheckDeps): Promise<CheckResult> {
  let res: Response;
  try {
    res = await deps.fetch("https://discord.com/api/v10/users/@me", {
      headers: { Authorization: `Bot ${cfg.discordToken}` },
      signal: AbortSignal.timeout(10_000),
    });
  } catch (e) {
    return fail(`Discord: cannot reach discord.com (${reason(e)})`);
  }
  if (res.status === 401) return fail("Discord: DISCORD_TOKEN was rejected (Developer Portal -> your application -> Bot -> Reset Token)");
  if (!res.ok) return fail(`Discord: unexpected HTTP ${res.status} while checking DISCORD_TOKEN`);
  const bot = (await res.json()) as { username?: string; id?: string };
  return ok(`Discord: signed in as ${bot.username ?? "?"} (application id ${bot.id ?? "?"})`);
}

async function checkMusic(cfg: Config, deps: CheckDeps): Promise<CheckResult[]> {
  let info: ServerInfo;
  try {
    info = await deps.musicInfo(cfg);
  } catch (e) {
    return [musicError(cfg, e)];
  }
  return [ok(`music server: ${cfg.musicAddr}, version ${info.version || "?"}, yt-dlp ${info.ytdlpVersion || "?"}`), await checkPlayback(cfg, deps)];
}

function musicError(cfg: Config, e: unknown): CheckResult {
  const code = (e as { code?: number }).code;
  if (code === grpcStatus.UNAUTHENTICATED) return fail("music server: MUSIC_AUTH_TOKEN is not the same as the music server's");
  if (code === grpcStatus.UNAVAILABLE || code === grpcStatus.DEADLINE_EXCEEDED) {
    return fail(`music server: cannot reach ${cfg.musicAddr} (is it running? check MUSIC_GRPC_ADDR)`);
  }
  return fail(`music server: ${reason(e)}`);
}

/** A warning, not a failure: the setup is right, but this host may be refused by audio sites. */
async function checkPlayback(cfg: Config, deps: CheckDeps): Promise<CheckResult> {
  let title: string | null;
  try {
    title = await deps.musicTrial(cfg);
  } catch {
    title = null;
  }
  if (title) return ok(`playback: found and extracted "${title}"`);
  return warn(`playback: a test song could not be extracted, so songs may not play from this host. See ${BLOCKED_FAQ}`);
}

/** Plain text for the terminal; ASCII tags so every console shows them. */
export function formatResults(results: CheckResult[]): string {
  const tag = { ok: "[ok]  ", warn: "[warn]", fail: "[FAIL]" } as const;
  const failed = results.filter((r) => r.status === "fail").length;
  const lines = results.map((r) => `${tag[r.status]} ${r.text}`);
  lines.push(failed === 0 ? "\nAll checks passed." : `\n${failed} problem${failed === 1 ? "" : "s"} found. See .env.example for every setting.`);
  return lines.join("\n");
}
