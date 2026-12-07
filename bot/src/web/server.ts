import { status } from "@grpc/grpc-js";
import cookie from "@fastify/cookie";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import Fastify, { LogController, type FastifyBaseLogger, type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import type { Logger } from "pino";
import type { Autoplay } from "../autoplay.js";
import { djFactsFromDirectory, isDj, ownsTrack } from "../dj.js";
import { httpStatusFor, isNotConnected, userMessage } from "../errors.js";
import { LyricsTimeoutError, LyricsUnavailableError, type LyricsService, type LyricsSource } from "../lyrics/service.js";
import { localeFromAcceptLanguage, messages } from "../messages.js";
import type { MusicApi, Placement, TrackInfo } from "../musicClient.js";
import { type ChartRange, type Database, type HistoryRow } from "../database.js";
import type { FavoriteTrackRow, SharedFavoritesRow } from "../favorites.js";
import { playForUser } from "../playFlow.js";
import {
  ALL_POWERUPS,
  ANSWER_SECONDS,
  DEFAULT_SETTINGS as DEFAULT_QUIZ_SETTINGS,
  QUIZ_MODES,
  QUIZ_QUESTION_TYPES,
  QUIZ_REQUESTER,
  ROUND_COUNTS,
  type ActionOutcome,
  type QuizEngine,
  type QuizPowerup,
  type QuizSettings,
} from "../quiz/engine.js";
import type { SourceContext, SourceOutcome, QuizSourceSpec } from "../quiz/sources.js";
import type { QuizStore } from "../quiz/store.js";
import type { Radio } from "../radio/radio.js";
import { parseSharedFavoriteId, playableFavoriteIn, playableIn, sharedFavoriteId, visibleShared, visibleSharedFavoriteOne, visibleSharedFavorites, visibleSharedOne } from "../sharedPlaylists.js";
import { DESCRIPTION_MAX, NAME_MAX, shuffleInPlace, type PlaylistRow, type PlaylistTrackRow, type TrackInput } from "../playlists.js";
import { RANGES, SettingsError, toMusicLimits, type GuildSettings, type Settings, PREF_LOCALES, THEMES, FX_STYLES, HOME_SECTIONS } from "../settings.js";
import type { SavedQueue } from "../savedQueue.js";
import { parseSpotifyLink, SpotifyError, type SpotifyClient } from "../spotify.js";
import { type ClearUndoStore, restoreCleared } from "../undoStore.js";
import type { VoiceHandoff } from "../voiceHandoff.js";
import { resolveMembers, toWebSearch } from "./adapter.js";
import { COVER_SIZES, createCoverFetcher, createLargeCoverFetcher, parseCoverUrl, type CoverFetcher } from "./cover.js";
import { displayName, type DiscordOAuth } from "./discordOAuth.js";
import type { GuildDirectory } from "./directory.js";
import type { GuildHub } from "./hub.js";
import { decideAccess, type Access } from "./permissions.js";
import { randomToken, SESSION_TTL_SECONDS, signToken, verifyToken, type Session } from "./session.js";
import type { RoomActivityPlacement, WebFavoriteTrack, WebGuild, WebRadioStation, WebHistoryItem, WebLyrics, WebMember, WebOwnPlaylistSummary, WebPlaylistSummary, WebPlaylistTrack, WebSharedPlaylistSummary } from "./types.js";

export interface WebDeps {
  publicUrl: string;
  /** Reverse proxies whose X-Forwarded-For is trusted; default 1 (Caddy, nginx, Cloudflare Tunnel). */
  trustProxy?: number;
  sessionSecret: string;
  oauth: DiscordOAuth;
  music: Pick<MusicApi, "play" | "pause" | "resume" | "skip" | "stop" | "shuffle" | "setLoop" | "setVolume" | "seek" | "removeTrack" | "moveTrack" | "search" | "resolve" | "getQueue" | "enqueueTracks" | "clearQueue" | "playQueued" | "previous" | "getInfo" | "setLimits" | "setGuildOptions">;
  voice: Pick<VoiceHandoff, "join" | "rejoin" | "leave">;
  directory: GuildDirectory;
  hub: GuildHub;
  log: Logger;
  /** Last cleared queue per guild (shared with the Discord `/clear` Undo button). */
  undo: ClearUndoStore;
  /** Play history. */
  db: Pick<Database, "listHistory" | "listRecentDistinct" | "getHistory" | "playlists" | "favorites" | "trackChart" | "requesterChart" | "getPlayByUrl">;
  /** The clock for chart ranges; tests inject a fixed one. */
  now?: () => number;
  /** The saved (resumable) queue. */
  saved: Pick<SavedQueue, "stopped" | "restore" | "discardResumable" | "playbackStarted">;
  /** User prefs, guild settings and the instance limits/defaults. */
  settings: Pick<Settings, "getUserPrefs" | "setUserPrefs" | "getGuild" | "setGuild" | "getInstance" | "setInstance">;
  /** Discord user ids that may use the instance admin endpoints. */
  ownerIds?: readonly string[];
  /** Autoplay bookkeeping; undefined in tests that do not need it. */
  autoplay?: Pick<Autoplay, "suppress" | "userAdded" | "maybe">;
  /** Category radio; undefined in tests that do not need it (the radio endpoints then answer 404). */
  radio?: Pick<Radio, "stations" | "start" | "turnOff" | "station">;
  /** Shown on the admin page. */
  info?: { botVersion: string; commandScope: "guild" | "global" };
  /** Undefined when Spotify links are not configured. */
  spotify?: Pick<SpotifyClient, "resolve">;
  /** Undefined when lyrics are switched off (LYRICS_ENABLED=false). */
  lyrics?: Pick<LyricsService, "get" | "report">;
  /** The music quiz; undefined in tests that do not need it (the quiz endpoints then answer 404). */
  quiz?: {
    engine: Pick<
      QuizEngine,
      "isPlaying" | "has" | "state" | "myAnswer" | "myState" | "create" | "join" | "start" | "answer" | "usePowerup" | "submitDjTracks" | "close"
    >;
    loadSource: (spec: QuizSourceSpec, ctx: SourceContext) => Promise<SourceOutcome>;
    stats: Pick<QuizStore, "leaderboard">;
  };
  /** Fetches track artwork for `/api/cover`; tests inject a fake, production uses the real one. */
  fetchCover?: CoverFetcher;
  /** Serves the built frontend; omitted in tests and when running the API alone. */
  registerStatic?: (app: FastifyInstance) => Promise<void> | void;
}

declare module "fastify" {
  interface FastifyRequest {
    session: Session | null;
  }
}

const SESSION_COOKIE = "dcdj_session";
const OAUTH_COOKIE = "dcdj_oauth";
const OAUTH_TTL_SECONDS = 600;
const SNOWFLAKE = /^\d{5,25}$/;
/** After login, only these relative paths are allowed as a return target (no open redirects). */
const RETURN_TO = /^\/(g\/\d{5,25})?$/;

/**
 * Inline <style> content the page is allowed to apply, by hash (so `style-src` can stay strict
 * instead of allowing every inline style). This is a fixed string injected at runtime by a
 * dependency: React Aria's usePress adds one `@layer { [data-react-aria-pressable] { touch-action: ... } }`
 * element. When a dependency upgrade changes it, the browser smoke test (web/e2e/smoke.spec.ts)
 * fails and the console message names the new hash to add here.
 */
export const STYLE_HASHES = ["sha256-38RhXrc7EdReTKsOm23ZPOCUgniTUUcjky8QOOrQx6o="];

/**
 * Where the page may load images from. Track artwork comes through our own `/api/cover` proxy
 * (see cover.ts), so only Discord's CDN (avatars, server icons) is allowed besides ourselves.
 */
export const IMG_SRC = ["'self'", "https://cdn.discordapp.com"];

/** Longest stored title / search query, and url / thumbnail url, of a playlist track. */
const TITLE_MAX = 300;
const URL_MAX = 2000;

/** Results per web search (the command palette shows up to this many rows). */
export const SEARCH_LIMIT = 10;

/** Control routes that stay open while a quiz game plays. */
const QUIZ_OPEN_ROUTES = /^\/api\/g\/:guildId\/quiz(\/.*)?$/;

const RATE = {
  search: { max: 30, timeWindow: "1 minute" },
  control: { max: 60, timeWindow: "1 minute" },
  auth: { max: 20, timeWindow: "1 minute" },
  // A long queue shows many covers at once; the browser caches them, so this is a ceiling for
  // runaway pages rather than a normal-use limit.
  cover: { max: 300, timeWindow: "1 minute" },
  history: { max: 120, timeWindow: "1 minute" },
  admin: { max: 60, timeWindow: "1 minute" },
  lyrics: { max: 30, timeWindow: "1 minute" },
  lyricsReport: { max: 10, timeWindow: "1 minute" },
} as const;

/** How long a lyrics request waits for a lookup that is still running before answering 504. */
export const LYRICS_WAIT_MS = 8_000;

/** How often a live stream gets a `ping` event (the web treats ~12 s of silence as a dead stream). */
export const SSE_PING_MS = 5_000;

/**
 * Where the track the user meant to act on (remove or move) sits now (1-based), or null if it is no longer queued.
 * Keeps the requested position when it still holds that track; otherwise the nearest occurrence
 * of the id, the earlier one on a tie (mirrors the web client's `findRemovePosition`).
 */
export function resolveTrackPosition(upcoming: readonly { id: string }[], trackId: string, position: number): number | null {
  if (upcoming[position - 1]?.id === trackId) return position;
  let best: number | null = null;
  upcoming.forEach((t, i) => {
    if (t.id !== trackId) return;
    const at = i + 1;
    if (best === null || Math.abs(at - position) < Math.abs(best - position)) best = at;
  });
  return best;
}

export async function buildWebServer(deps: WebDeps): Promise<FastifyInstance> {
  const secure = deps.publicUrl.startsWith("https://");
  const origin = new URL(deps.publicUrl).origin;

  const app = Fastify({
    loggerInstance: deps.log as unknown as FastifyBaseLogger,
    // We log one line per request ourselves, without cookies or query strings (an OAuth `code`
    // lives in the callback's query).
    logController: new LogController({ disableRequestLogging: true }),
    // A hop count, not `true`: trusting every hop would let a client pick its own req.ip (and so
    // its rate-limit key) by sending its own X-Forwarded-For.
    trustProxy: (_addr: string, hop: number) => hop < (deps.trustProxy ?? 1),
    bodyLimit: 4 * 1024,
    // Validate strictly: reject unknown fields and wrong types instead of silently stripping or
    // coercing them (Fastify's defaults turn "2" into 2 and drop extra properties).
    ajv: { customOptions: { removeAdditional: false, coerceTypes: false, useDefaults: false, allErrors: false } },
  });

  // Fastify rejects an empty body that claims to be JSON; buttons like "pause" send no body, so
  // accept it as "no body" and let each route's schema decide whether one was required.
  app.addContentTypeParser("application/json", { parseAs: "string" }, (_req, body, done) => {
    if (!body) return done(null, undefined);
    try {
      done(null, JSON.parse(body as string));
    } catch {
      done(Object.assign(new Error("invalid JSON"), { statusCode: 400, code: "FST_ERR_CTP_INVALID_JSON_BODY" }), undefined);
    }
  });

  await app.register(cookie);
  await app.register(helmet, {
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", ...STYLE_HASHES.map((h) => `'${h}'`)],
        // React sets inline style attributes; allow those only, never inline <style> elements.
        styleSrcAttr: ["'unsafe-inline'"],
        imgSrc: IMG_SRC,
        fontSrc: ["'self'"],
        connectSrc: ["'self'"],
        objectSrc: ["'none'"],
        baseUri: ["'none'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
      },
    },
    referrerPolicy: { policy: "same-origin" },
    strictTransportSecurity: secure ? undefined : false,
  });

  /** Error text follows the web client's Accept-Language (it sends a plain `en` or `zh-TW`). */
  const msgs = (req: FastifyRequest) => messages(localeFromAcceptLanguage(req.headers["accept-language"]));

  // ---- session decoding runs before rate limiting so limits can key on the user ----
  app.decorateRequest("session", null);
  app.addHook("onRequest", async (req) => {
    const s = verifyToken<Session>(req.cookies[SESSION_COOKIE], deps.sessionSecret);
    // Every token is signed with the same secret, so check the shape: the pre-login OAuth cookie
    // (which anyone can get from /auth/login) is validly signed too, but it is not a session.
    req.session = s && typeof s.uid === "string" && SNOWFLAKE.test(s.uid) && typeof s.name === "string" ? s : null;
  });

  await app.register(rateLimit, {
    global: false,
    keyGenerator: (req) => req.session?.uid ?? req.ip,
    errorResponseBuilder: (req) => ({ statusCode: 429, error: "rate_limited", message: msgs(req).web.tooMany }),
  });

  // ---- cross-site request protection for anything that changes state ----
  app.addHook("onRequest", async (req, reply) => {
    if (req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS") return;
    if (req.headers.origin !== origin) return reply.code(403).send({ error: "bad_origin", message: msgs(req).web.forbidden });
  });

  app.addHook("onResponse", async (req, reply) => {
    // Route pattern, not the raw URL: no ids from query strings, nothing sensitive.
    deps.log.info({ method: req.method, route: req.routeOptions?.url ?? "(unmatched)", status: reply.statusCode, ms: Math.round(reply.elapsedTime) }, "http");
  });

  app.setErrorHandler((err, req, reply) => {
    // Fastify's own errors (schema validation, oversized bodies, bad JSON) carry a string code and
    // a 4xx status; music-server errors are gRPC errors with a numeric code.
    const e = err as { statusCode?: number; validation?: unknown; code?: unknown };
    if (err instanceof SpotifyError) {
      deps.log.warn({ route: req.routeOptions?.url, reason: err.message }, "spotify lookup failed");
      const locale = localeFromAcceptLanguage(req.headers["accept-language"]);
      return reply.code(httpStatusFor(err)).send({ error: err.kind === "not_found" ? "not_found" : "spotify_failed", message: userMessage(err, locale) });
    }
    if (e.statusCode === 429) return reply.code(429).send({ error: "rate_limited", message: msgs(req).web.tooMany });
    if (e.validation || (typeof e.code === "string" && e.statusCode && e.statusCode < 500)) {
      return reply.code(e.statusCode ?? 400).send({ error: "bad_request", message: msgs(req).web.badRequest });
    }
    deps.log.error({ err, route: req.routeOptions?.url }, "request failed");
    return reply.code(httpStatusFor(err)).send({ error: "failed", message: userMessage(err, localeFromAcceptLanguage(req.headers["accept-language"])) });
  });

  const setCookie = (reply: FastifyReply, name: string, value: string, maxAge: number) =>
    reply.setCookie(name, value, { httpOnly: true, secure, sameSite: "lax", path: "/", maxAge });

  // =========================== auth ===========================

  app.get("/auth/login", { config: { rateLimit: RATE.auth } }, async (req, reply) => {
    const returnTo = (req.query as { returnTo?: string }).returnTo;
    const state = randomToken(24);
    const verifier = randomToken(48);
    const exp = Math.floor(Date.now() / 1000) + OAUTH_TTL_SECONDS;
    setCookie(reply, OAUTH_COOKIE, signToken({ state, verifier, returnTo: returnTo && RETURN_TO.test(returnTo) ? returnTo : "/", exp }, deps.sessionSecret), OAUTH_TTL_SECONDS);
    return reply.redirect(deps.oauth.authorizeUrl(state, verifier));
  });

  app.get("/auth/callback", { config: { rateLimit: RATE.auth } }, async (req, reply) => {
    const { code, state, error } = req.query as { code?: string; state?: string; error?: string };
    const pending = verifyToken<{ state: string; verifier: string; returnTo: string; exp: number }>(req.cookies[OAUTH_COOKIE], deps.sessionSecret);
    reply.clearCookie(OAUTH_COOKIE, { path: "/" });

    if (error) return reply.redirect("/?login=denied");
    if (!pending || !code || !state || state !== pending.state) return reply.redirect("/?login=failed");

    try {
      const token = await deps.oauth.exchangeCode(code, pending.verifier);
      const user = await deps.oauth.fetchUser(token);
      void deps.oauth.revoke(token); // identity read; we keep nothing from Discord but the id and display name
      const session: Session = { uid: user.id, name: displayName(user), avatar: user.avatar ?? undefined, exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS };
      setCookie(reply, SESSION_COOKIE, signToken(session, deps.sessionSecret), SESSION_TTL_SECONDS);
      return reply.redirect(RETURN_TO.test(pending.returnTo) ? pending.returnTo : "/");
    } catch (err) {
      deps.log.warn({ err: (err as Error).message }, "oauth login failed");
      return reply.redirect("/?login=failed");
    }
  });

  app.post("/auth/logout", async (_req, reply) => {
    reply.clearCookie(SESSION_COOKIE, { path: "/" });
    return reply.code(204).send();
  });

  const owners = new Set(deps.ownerIds ?? []);

  const requireSession = (req: FastifyRequest, reply: FastifyReply): Session | null => {
    if (req.session) return req.session;
    void reply.code(401).send({ error: "unauthenticated", message: msgs(req).web.sessionExpired });
    return null;
  };

  const sessionAvatarUrl = (s: Session) =>
    s.avatar ? `https://cdn.discordapp.com/avatars/${s.uid}/${s.avatar}.png?size=64` : undefined;

  const resolveActor = async (guildId: string, s: Session): Promise<WebMember> => {
    const m = await deps.directory.member(guildId, s.uid).catch(() => null);
    if (m) return { id: m.id, name: m.name, ...(m.avatarUrl ? { avatarUrl: m.avatarUrl } : {}) };
    const avatarUrl = sessionAvatarUrl(s);
    return { id: s.uid, name: s.name, ...(avatarUrl ? { avatarUrl } : {}) };
  };

  const emitPlayActivity = async (
    guildId: string,
    s: Session,
    placement: RoomActivityPlacement,
    r: { added: number; playlistTitle?: string; track?: { title: string } },
  ): Promise<void> => {
    const title = r.playlistTitle || r.track?.title;
    deps.hub.emitActivity(guildId, {
      kind: "play",
      actor: await resolveActor(guildId, s),
      placement,
      ...(title ? { title } : {}),
      ...(r.added > 1 ? { count: r.added } : {}),
    });
  };

  app.get("/api/me", async (req, reply) => {
    const s = requireSession(req, reply);
    if (!s) return;
    return {
      id: s.uid,
      name: s.name,
      avatarUrl: sessionAvatarUrl(s),
      prefs: deps.settings.getUserPrefs(s.uid),
      owner: owners.has(s.uid),
    };
  });

  app.put<{
    Body: {
      theme?: (typeof THEMES)[number];
      locale?: (typeof PREF_LOCALES)[number];
      upNextOpen?: boolean;
      fxStyle?: (typeof FX_STYLES)[number];
      fxIntensity?: number;
      fxSpeed?: number;
      homeOrder?: (typeof HOME_SECTIONS)[number][];
      homeHidden?: (typeof HOME_SECTIONS)[number][];
      shareLikeActivity?: boolean;
    };
  }>("/api/me/prefs", {
    config: { rateLimit: RATE.control },
    schema: {
      body: {
        type: "object",
        additionalProperties: false,
        properties: {
          theme: { enum: [...THEMES] },
          locale: { enum: [...PREF_LOCALES] },
          upNextOpen: { type: "boolean" },
          fxStyle: { enum: [...FX_STYLES] },
          fxIntensity: { type: "integer", minimum: 0, maximum: 100 },
          fxSpeed: { type: "integer", minimum: 0, maximum: 300 },
          homeOrder: {
            type: "array",
            minItems: 1,
            maxItems: HOME_SECTIONS.length,
            uniqueItems: true,
            items: { enum: [...HOME_SECTIONS] },
          },
          homeHidden: {
            type: "array",
            maxItems: HOME_SECTIONS.length,
            uniqueItems: true,
            items: { enum: [...HOME_SECTIONS] },
          },
          shareLikeActivity: { type: "boolean" },
        },
      },
    },
  }, async (req, reply) => {
    const s = requireSession(req, reply);
    if (!s) return;
    deps.settings.setUserPrefs(s.uid, req.body ?? {});
    return reply.code(204).send();
  });

  // =========================== artwork proxy ===========================

  const fetchCover = deps.fetchCover ?? createCoverFetcher();
  const fetchLargeCover = createLargeCoverFetcher(fetchCover);
  app.get<{ Querystring: { u: string; size?: "large" } }>("/api/cover", {
    config: { rateLimit: RATE.cover },
    // `size` is strict: only "large" is accepted, anything else is a 400 like any other bad parameter.
    schema: { querystring: { type: "object", required: ["u"], additionalProperties: false, properties: { u: { type: "string", minLength: 1, maxLength: 512 }, size: { type: "string", enum: [...COVER_SIZES] } } } },
  }, async (req, reply) => {
    if (!requireSession(req, reply)) return;
    const url = parseCoverUrl(req.query.u);
    if (!url) return reply.code(400).send({ error: "bad_request", message: msgs(req).web.badRequest });
    const image = await (req.query.size === "large" ? fetchLargeCover : fetchCover)(url);
    if (!image) return reply.code(404).send({ error: "not_found", message: msgs(req).errors.notFound });
    return reply
      .header("content-type", image.type)
      // Artwork for a given URL never changes, and the response depends on the session only for access.
      .header("cache-control", "private, max-age=86400, immutable")
      // Opened directly, it is just an image: nothing may run or load alongside it.
      .header("content-security-policy", "default-src 'none'; sandbox")
      .send(image.body);
  });

  // =========================== guild access ===========================

  /** Resolves the caller's rights in a guild. Non-members get the same 404 as unknown guilds. */
  async function access(req: FastifyRequest, reply: FastifyReply, guildId: string): Promise<{ session: Session; access: Extract<Access, { view: true }>; userChannelId: string | null; botChannelId: string | null; dj: boolean } | null> {
    const session = requireSession(req, reply);
    if (!session) return null;
    const notFound = () => {
      void reply.code(404).send({ error: "not_found", message: msgs(req).web.notInGuild });
      return null;
    };
    if (!SNOWFLAKE.test(guildId) || !deps.directory.guild(guildId)) return notFound();

    const userChannelId = deps.directory.userChannelId(guildId, session.uid);
    const botChannelId = deps.directory.botChannelId(guildId);
    const decided = decideAccess({ isMember: await deps.directory.isMember(guildId, session.uid), userChannelId, botChannelId });
    if (!decided.view) return notFound();
    return { session, access: decided, userChannelId, botChannelId, dj: await isDjIn(guildId, session.uid) };
  }

  /** True when DJ mode is off for the guild, or the user counts as a DJ there. */
  async function isDjIn(guildId: string, userId: string): Promise<boolean> {
    return isDj(await djFactsFromDirectory(deps.settings.getGuild(guildId), deps.directory, guildId, userId));
  }

  /** Answers 403 `dj_required` and returns false unless the caller is a DJ (or DJ mode is off). */
  function djOnly(req: FastifyRequest, reply: FastifyReply, a: { dj: boolean }): boolean {
    if (a.dj) return true;
    void reply.code(403).send({ error: "dj_required", message: msgs(req).djRequired });
    return false;
  }

  /**
   * Like `djOnly`, but a non-DJ may also act on a track they requested themselves or autoplay added.
   * `requestedBy` is that track's requester; undefined means there is no such track, which the
   * action then reports by itself.
   */
  function djOrOwner(req: FastifyRequest, reply: FastifyReply, a: { session: Session; dj: boolean }, requestedBy: string | undefined): boolean {
    if (requestedBy === undefined || ownsTrack(a.session.uid, requestedBy)) return true;
    return djOnly(req, reply, a);
  }

  /** Same as `access`, then requires the right to control. */
  async function control(req: FastifyRequest, reply: FastifyReply, guildId: string) {
    const a = await access(req, reply, guildId);
    if (!a) return null;
    if (a.access.block) {
      void reply.code(403).send({ error: "blocked", block: a.access.block, message: a.access.block === "join-voice" ? msgs(req).needVoiceChannel : msgs(req).needSameChannel });
      return null;
    }
    // During a quiz game the player belongs to the game: only the quiz itself.
    if (deps.quiz?.engine.isPlaying(guildId) && !QUIZ_OPEN_ROUTES.test(req.routeOptions.url ?? "")) {
      void reply.code(409).send({ error: "quiz_active", message: msgs(req).quiz.active });
      return null;
    }
    return a;
  }

  app.get("/api/guilds", async (req, reply) => {
    const s = requireSession(req, reply);
    if (!s) return;
    const mine = await Promise.all(deps.directory.botGuilds().map(async (g) => ((await deps.directory.isMember(g.id, s.uid)) ? g : null)));
    const out: WebGuild[] = [];
    for (const g of mine) {
      if (!g) continue;
      let nowPlaying: string | undefined;
      try {
        nowPlaying = (await deps.hub.snapshot(g.id)).current?.title;
      } catch {
        /* the list still renders without it */
      }
      out.push({ id: g.id, name: g.name, iconUrl: g.iconUrl, nowPlaying });
    }
    return out;
  });

  const guildSchema = { params: { type: "object", required: ["guildId"], properties: { guildId: { type: "string", pattern: "^\\d{5,25}$" } } } } as const;

  app.get<{ Params: { guildId: string } }>("/api/g/:guildId", { schema: guildSchema }, async (req, reply) => {
    const a = await access(req, reply, req.params.guildId);
    if (!a) return;
    const guild = deps.directory.guild(req.params.guildId)!;
    return { guild, block: a.access.block, dj: a.dj, state: await deps.hub.snapshot(req.params.guildId), features: { spotify: deps.spotify !== undefined, lyrics: deps.lyrics !== undefined } };
  });

  // =========================== live stream (SSE) ===========================

  app.get<{ Params: { guildId: string } }>("/api/g/:guildId/events", { schema: guildSchema }, async (req, reply) => {
    const a = await access(req, reply, req.params.guildId);
    if (!a) return;
    const { guildId } = req.params;

    const raw = reply.raw;
    const uid = a.session.uid;
    let ended = false;
    const rawWrite = (event: string, data: unknown) => {
      if (ended) return;
      try {
        raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      } catch (err) {
        deps.log.debug({ err }, "stream write failed");
      }
    };

    // What this viewer may do changes with their own voice state, so it is computed for THIS user
    // each time we send (the hub broadcasts one message to everybody). Sends are chained so the
    // asynchronous membership lookup cannot reorder events.
    let chain: Promise<void> = Promise.resolve();
    const write = (event: string, data: unknown) => {
      chain = chain
        .then(async () => {
          if (ended) return;
          const now = decideAccess({
            isMember: await deps.directory.isMember(guildId, uid),
            userChannelId: deps.directory.userChannelId(guildId, uid),
            botChannelId: deps.directory.botChannelId(guildId),
          });
          if (!now.view) {
            // They left the server while connected: tell them, then end the stream.
            rawWrite("notice", { kind: "revoked" });
            end();
          } else if (event === "access") rawWrite("access", { block: now.block, dj: await isDjIn(guildId, uid) });
          else if (event === "state") rawWrite("state", { ...(data as object), block: now.block, dj: await isDjIn(guildId, uid) });
          else rawWrite(event, data);
        })
        .catch((err: unknown) => deps.log.debug({ err }, "stream write failed"));
    };
    // At the per-user limit the hub evicts this user's oldest stream: tell it why, then close it.
    const unsubscribe = deps.hub.subscribe(guildId, uid, write, () => {
      rawWrite("notice", { kind: "replaced" });
      end();
    });

    // We take over the raw socket, so Fastify must not try to send a response of its own.
    reply.hijack();
    raw.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    raw.write("retry: 3000\n\n");

    // Releases the slot and the timer exactly once, whichever way the stream goes away.
    const finish = (endResponse: boolean) => {
      if (ended) return;
      ended = true;
      clearInterval(heartbeat);
      unsubscribe();
      if (endResponse) {
        try {
          raw.end();
        } catch {
          /* already gone */
        }
      }
    };
    const end = () => finish(true);
    // A `ping` event keeps proxies (Cloudflare idles out after ~100s) from closing a quiet stream,
    // and lets the browser notice a stream that silently stopped delivering (see the web's watchdog).
    const heartbeat = setInterval(() => {
      if (ended) return;
      try {
        raw.write("event: ping\ndata: {}\n\n");
      } catch {
        finish(false);
      }
    }, SSE_PING_MS);
    heartbeat.unref?.();
    req.raw.on("close", () => finish(false));
    raw.on("close", () => finish(false));
    raw.on("error", () => finish(false));

    try {
      write("state", { state: await deps.hub.snapshot(guildId), serverTime: Date.now() });
    } catch (err) {
      deps.log.warn({ err, guildId }, "initial snapshot failed");
      write("notice", { kind: "stale" });
    }
    const quiz = deps.quiz?.engine.state(guildId);
    if (quiz) write("quiz", { quiz, serverTime: Date.now() });
    return reply; // the response stays open until the client disconnects
  });

  // =========================== commands ===========================

  const guildParam = { type: "object", required: ["guildId"], properties: { guildId: { type: "string", pattern: "^\\d{5,25}$" } } } as const;
  const control_ = { config: { rateLimit: RATE.control } } as const;

  type G = { Params: { guildId: string } };

  const playDeps = (over: { spotify?: WebDeps["spotify"] } = {}) => ({
    music: deps.music,
    voice: deps.voice,
    log: deps.log,
    saved: deps.saved,
    autoplay: deps.autoplay,
    defaultVolume: (g: string) => deps.settings.getGuild(g).defaultVolume,
    ...over,
  });

  const PLACEMENTS = { end: "PLACEMENT_END", next: "PLACEMENT_NEXT", now: "PLACEMENT_NOW" } as const satisfies Record<string, Placement>;

  app.post<G & { Body: { query: string; placement?: keyof typeof PLACEMENTS } }>("/api/g/:guildId/play", {
    ...control_,
    schema: {
      params: guildParam,
      body: {
        type: "object",
        required: ["query"],
        additionalProperties: false,
        properties: { query: { type: "string", minLength: 1, maxLength: 300 }, placement: { enum: Object.keys(PLACEMENTS) } },
      },
    },
  }, async (req, reply) => {
    const a = await control(req, reply, req.params.guildId);
    if (!a) return;
    if (!a.userChannelId) return reply.code(403).send({ error: "blocked", block: "join-voice", message: msgs(req).needVoiceChannel });
    if (PLACEMENTS[req.body.placement ?? "end"] !== "PLACEMENT_END" && !djOnly(req, reply, a)) return;
    const outcome = await playForUser(
      playDeps({ spotify: deps.spotify }),
      { guildId: req.params.guildId, userId: a.session.uid, userChannelId: a.userChannelId, botChannelId: a.botChannelId, query: req.body.query.trim(), placement: PLACEMENTS[req.body.placement ?? "end"] },
    );
    if (!outcome.ok && outcome.reason === "spotify-disabled") return reply.code(400).send({ error: "spotify_disabled", message: msgs(req).spotifyDisabled });
    if (!outcome.ok) return reply.code(503).send({ error: "join_failed", message: msgs(req).joinFailed });
    const r = outcome.result;
    await emitPlayActivity(req.params.guildId, a.session, req.body.placement ?? "end", r);
    return { track: r.track, position: r.position, added: r.added, skipped: r.skipped, playlistTitle: r.playlistTitle || undefined };
  });

  /** `rule`: "dj" needs a DJ; "current" lets a non-DJ act only on the playing track when it is theirs (or autoplay's). */
  const simple = (path: string, run: (g: string) => Promise<unknown>, rule?: "dj" | "current") =>
    app.post<G>(`/api/g/:guildId/${path}`, { ...control_, schema: { params: guildParam } }, async (req, reply) => {
      const a = await control(req, reply, req.params.guildId);
      if (!a) return;
        if (rule === "dj" && !djOnly(req, reply, a)) return;
      if (rule === "current" && !a.dj && !djOrOwner(req, reply, a, (await deps.music.getQueue(req.params.guildId)).current?.requestedBy)) return;
      await run(req.params.guildId);
      return reply.code(204).send();
    });

  simple("pause", (g) => deps.music.pause(g));
  simple("resume", (g) => deps.music.resume(g));
  app.post<G>("/api/g/:guildId/skip", { ...control_, schema: { params: guildParam } }, async (req, reply) => {
    const a = await control(req, reply, req.params.guildId);
    if (!a) return;
    let currentTitle: string | undefined;
    if (!a.dj) {
      const { current } = await deps.music.getQueue(req.params.guildId);
      if (!djOrOwner(req, reply, a, current?.requestedBy)) return;
      currentTitle = current?.title;
    }
    const skipped = await deps.music.skip(req.params.guildId);
    const title = skipped?.skipped?.title ?? currentTitle;
    deps.hub.emitActivity(req.params.guildId, {
      kind: "skip",
      actor: await resolveActor(req.params.guildId, a.session),
      ...(title ? { title } : {}),
    });
    return reply.code(204).send();
  });
  simple(
    "stop",
    async (g) => {
      deps.autoplay?.suppress(g); // before the call: its events must not trigger autoplay
      await deps.music.stop(g);
      deps.saved.stopped(g);
    },
    "dj",
  );

  app.post<G>("/api/g/:guildId/previous", { ...control_, schema: { params: guildParam } }, async (req, reply) => {
    const a = await control(req, reply, req.params.guildId);
    if (!a) return;
    const { restarted } = await deps.music.previous(req.params.guildId);
    deps.hub.emitActivity(req.params.guildId, {
      kind: "previous",
      actor: await resolveActor(req.params.guildId, a.session),
      restarted: !!restarted,
    });
    return { restarted: !!restarted };
  });

  app.post<G>("/api/g/:guildId/saved/resume", { ...control_, schema: { params: guildParam } }, async (req, reply) => {
    const a = await control(req, reply, req.params.guildId);
    if (!a) return;
    if (!a.userChannelId) return reply.code(403).send({ error: "blocked", block: "join-voice", message: msgs(req).needVoiceChannel });
    if (!djOnly(req, reply, a)) return;
    const r = await deps.saved.restore(req.params.guildId, a.userChannelId, a.botChannelId);
    if (!r.ok && r.reason === "nothing_saved") return reply.code(409).send({ error: "nothing_saved", message: msgs(req).web.nothingSaved });
    if (!r.ok) return reply.code(503).send({ error: "join_failed", message: msgs(req).joinFailed });
    deps.autoplay?.userAdded(req.params.guildId);
    return { restored: r.restored };
  });

  app.post<G>("/api/g/:guildId/saved/discard", { ...control_, schema: { params: guildParam } }, async (req, reply) => {
    const a = await control(req, reply, req.params.guildId);
    if (!a || !djOnly(req, reply, a)) return;
    deps.saved.discardResumable(req.params.guildId);
    return reply.code(204).send();
  });

  // =========================== lyrics ===========================

  /**
   * The playing track, if it is the one `trackId` names; otherwise answers 404 nothing_playing or
   * 409 track_changed itself and returns null. Read from the music server (not the hub's web
   * state) because the lookup needs the song metadata the web models leave out.
   */
  async function lyricsTrack(req: FastifyRequest, reply: FastifyReply, guildId: string, trackId: string): Promise<TrackInfo | null> {
    let current: TrackInfo | undefined;
    try {
      current = (await deps.music.getQueue(guildId)).current;
    } catch (err) {
      // No player yet in this guild just means nothing is playing.
      if (!isNotConnected(err)) throw err;
    }
    // A quiz round's lyrics would give the answer away.
    if (!current || current.requestedBy === QUIZ_REQUESTER) {
      void reply.code(404).send({ error: "nothing_playing", message: msgs(req).notPlaying });
      return null;
    }
    if (current.id !== trackId) {
      void reply.code(409).send({ error: "track_changed", message: msgs(req).web.lyricsTrackChanged });
      return null;
    }
    return current;
  }

  app.get<G & { Querystring: { trackId: string; source?: LyricsSource; lang?: string } }>("/api/g/:guildId/lyrics", {
    config: { rateLimit: RATE.lyrics },
    schema: {
      params: guildParam,
      querystring: {
        type: "object",
        required: ["trackId"],
        additionalProperties: false,
        properties: {
          trackId: { type: "string", minLength: 1, maxLength: 64 },
          source: { enum: ["lrclib", "youtube"] },
          lang: { type: "string", pattern: "^[a-zA-Z0-9_-]{1,20}$" },
        },
      },
    },
  }, async (req, reply) => {
    const a = await access(req, reply, req.params.guildId);
    if (!a) return;
    if (!deps.lyrics) return reply.code(404).send({ error: "lyrics_disabled", message: msgs(req).web.lyricsDisabled });
    const current = await lyricsTrack(req, reply, req.params.guildId, req.query.trackId);
    if (!current) return;
    try {
      const locale = localeFromAcceptLanguage(req.headers["accept-language"]);
      const found = await deps.lyrics.get(current, {
        waitMs: LYRICS_WAIT_MS,
        locale,
        ...(req.query.source ? { source: req.query.source } : {}),
        ...(req.query.lang ? { lang: req.query.lang } : {}),
      });
      const body: WebLyrics = {
        trackId: current.id,
        url: current.url,
        status: found.status,
        lines: found.lines,
        plain: found.plain,
        match: found.match,
        ...(found.source !== undefined ? { source: found.source } : {}),
        ...(found.lang !== undefined ? { lang: found.lang } : {}),
        ...(found.available !== undefined ? { available: found.available } : {}),
      };
      return body;
    } catch (err) {
      if (err instanceof LyricsTimeoutError) return reply.code(504).send({ error: "lyrics_timeout", message: msgs(req).web.lyricsTimeout });
      if (err instanceof LyricsUnavailableError) {
        deps.log.warn({ reason: err.message }, "lyrics lookup failed");
        return reply.code(502).send({ error: "lyrics_failed", message: msgs(req).web.lyricsFailed });
      }
      throw err;
    }
  });

  app.post<G & { Body: { trackId: string; source?: LyricsSource; lang?: string } }>("/api/g/:guildId/lyrics/report", {
    config: { rateLimit: RATE.lyricsReport },
    schema: {
      params: guildParam,
      body: {
        type: "object",
        required: ["trackId"],
        additionalProperties: false,
        properties: {
          trackId: { type: "string", minLength: 1, maxLength: 64 },
          source: { enum: ["lrclib", "youtube"] },
          lang: { type: "string", pattern: "^[a-zA-Z0-9_-]{1,20}$" },
        },
      },
    },
  }, async (req, reply) => {
    const a = await access(req, reply, req.params.guildId);
    if (!a) return;
    if (!deps.lyrics) return reply.code(404).send({ error: "lyrics_disabled", message: msgs(req).web.lyricsDisabled });
    const current = await lyricsTrack(req, reply, req.params.guildId, req.body.trackId);
    if (!current) return;
    if (req.body.source !== undefined) {
      deps.lyrics.report(current.url, req.body.source, req.body.lang);
    } else {
      deps.lyrics.report(current.url);
    }
    deps.log.info({ guildId: req.params.guildId, userId: a.session.uid, url: current.url, source: req.body.source, lang: req.body.lang }, "lyrics reported");
    return reply.code(204).send();
  });

  // =========================== history ===========================

  async function historyItems(guildId: string, rows: HistoryRow[], req: FastifyRequest): Promise<WebHistoryItem[]> {
    const locale = localeFromAcceptLanguage(req.headers["accept-language"]);
    const members = await resolveMembers(guildId, new Set(rows.map((r) => r.requestedBy)), deps.directory, locale, (id) => deps.radio?.station(id)?.name);
    return rows.map((r) => ({
      id: String(r.id),
      title: r.title,
      url: r.url,
      durationMs: r.durationMs,
      thumbnailUrl: r.thumbnailUrl || undefined,
      requestedBy: members.get(r.requestedBy) ?? { id: r.requestedBy, name: messages(locale).unknownUser },
      playedAt: new Date(r.playedAt).toISOString(),
    }));
  }

  app.get<G & { Querystring: { scope?: "all" | "mine"; before?: string; limit?: string } }>("/api/g/:guildId/history", {
    config: { rateLimit: RATE.history },
    schema: {
      params: guildParam,
      querystring: {
        type: "object",
        additionalProperties: false,
        properties: { scope: { enum: ["all", "mine"] }, before: { type: "string", pattern: "^\\d{1,15}$" }, limit: { type: "string", pattern: "^\\d{1,3}$" } },
      },
    },
  }, async (req, reply) => {
    const a = await access(req, reply, req.params.guildId);
    if (!a) return;
    const limit = req.query.limit === undefined ? 50 : Number(req.query.limit);
    if (limit < 1 || limit > 100) return reply.code(400).send({ error: "bad_request", message: msgs(req).web.badRequest });
    const rows = deps.db.listHistory({
      guildId: req.params.guildId,
      userId: req.query.scope === "mine" ? a.session.uid : undefined,
      before: req.query.before === undefined ? undefined : Number(req.query.before),
      limit: limit + 1,
    });
    const page = rows.slice(0, limit);
    const items = await historyItems(req.params.guildId, page, req);
    return { items, nextBefore: rows.length > limit ? items[items.length - 1]!.id : null };
  });

  app.post<{ Params: { guildId: string; entryId: string }; Body: { placement?: keyof typeof PLACEMENTS } }>("/api/g/:guildId/history/:entryId/play", {
    ...control_,
    schema: {
      params: { type: "object", required: ["guildId", "entryId"], properties: { guildId: { type: "string", pattern: "^\\d{5,25}$" }, entryId: { type: "string", pattern: "^\\d{1,15}$" } } },
      body: { type: "object", additionalProperties: false, properties: { placement: { enum: Object.keys(PLACEMENTS) } } },
    },
  }, async (req, reply) => {
    const a = await control(req, reply, req.params.guildId);
    if (!a) return;
    if (!a.userChannelId) return reply.code(403).send({ error: "blocked", block: "join-voice", message: msgs(req).needVoiceChannel });
    if (PLACEMENTS[req.body?.placement ?? "end"] !== "PLACEMENT_END" && !djOnly(req, reply, a)) return;
    const entry = deps.db.getHistory(req.params.guildId, Number(req.params.entryId));
    if (!entry) return reply.code(404).send({ error: "not_found", message: msgs(req).errors.notFound });
    const outcome = await playForUser(
      playDeps(),
      {
        guildId: req.params.guildId,
        userId: a.session.uid,
        userChannelId: a.userChannelId,
        botChannelId: a.botChannelId,
        placement: PLACEMENTS[req.body?.placement ?? "end"],
        tracks: [{ id: "", title: entry.title, url: entry.url, durationMs: entry.durationMs, requestedBy: a.session.uid, thumbnailUrl: entry.thumbnailUrl, searchQuery: "" }],
      },
    );
    if (!outcome.ok) return reply.code(503).send({ error: "join_failed", message: msgs(req).joinFailed });
    const r = outcome.result;
    await emitPlayActivity(req.params.guildId, a.session, req.body?.placement ?? "end", r);
    return { track: r.track, position: r.position, added: r.added, skipped: r.skipped, playlistTitle: r.playlistTitle || undefined };
  });

  // =========================== charts ===========================

  const nowMs = () => (deps.now ?? Date.now)();

  const chartTracks = (guildId: string, range: ChartRange) =>
    deps.db.trackChart(guildId, range, nowMs()).map((r) => ({ rank: r.rank, url: r.url, title: r.title, thumbnailUrl: r.thumbnailUrl || undefined, durationMs: r.durationMs, plays: r.plays, lastPlayedAt: new Date(r.lastPlayedAt).toISOString() }));

  app.get<G & { Querystring: { kind: "tracks" | "requesters"; range: ChartRange } }>("/api/g/:guildId/charts", {
    config: { rateLimit: RATE.history },
    schema: {
      params: guildParam,
      querystring: { type: "object", required: ["kind", "range"], additionalProperties: false, properties: { kind: { enum: ["tracks", "requesters"] }, range: { enum: ["week", "month", "all"] } } },
    },
  }, async (req, reply) => {
    const a = await access(req, reply, req.params.guildId);
    if (!a) return;
    const guildId = req.params.guildId;
    // `requestersEnabled` lets the page hide the requester option without asking for the settings.
    if (req.query.kind === "tracks") return { items: chartTracks(guildId, req.query.range), requestersEnabled: deps.settings.getGuild(guildId).showRequesterChart };
    if (!deps.settings.getGuild(guildId).showRequesterChart) return reply.code(404).send({ error: "disabled", message: msgs(req).web.chartDisabled });
    const rows = deps.db.requesterChart(guildId, req.query.range, nowMs());
    const locale = localeFromAcceptLanguage(req.headers["accept-language"]);
    const members = await resolveMembers(guildId, new Set(rows.map((r) => r.userId)), deps.directory, locale);
    return {
      items: rows.map((r) => ({
        rank: r.rank,
        user: members.get(r.userId) ?? { id: r.userId, name: messages(locale).unknownUser },
        plays: r.plays,
        listenedMs: r.listenedMs,
      })),
    };
  });

  app.post<G & { Body: { url: string; placement?: keyof typeof PLACEMENTS } }>("/api/g/:guildId/charts/play", {
    ...control_,
    schema: {
      params: guildParam,
      body: { type: "object", required: ["url"], additionalProperties: false, properties: { url: { type: "string", minLength: 1, maxLength: 2048 }, placement: { enum: Object.keys(PLACEMENTS) } } },
    },
  }, async (req, reply) => {
    const a = await control(req, reply, req.params.guildId);
    if (!a) return;
    if (!a.userChannelId) return reply.code(403).send({ error: "blocked", block: "join-voice", message: msgs(req).needVoiceChannel });
    if (PLACEMENTS[req.body.placement ?? "end"] !== "PLACEMENT_END" && !djOnly(req, reply, a)) return;
    const entry = deps.db.getPlayByUrl(req.params.guildId, req.body.url);
    if (!entry) return reply.code(404).send({ error: "not_found", message: msgs(req).errors.notFound });
    const outcome = await playForUser(playDeps(), {
      guildId: req.params.guildId,
      userId: a.session.uid,
      userChannelId: a.userChannelId,
      botChannelId: a.botChannelId,
      placement: PLACEMENTS[req.body.placement ?? "end"],
      tracks: [{ id: "", title: entry.title, url: entry.url, durationMs: entry.durationMs, requestedBy: a.session.uid, thumbnailUrl: entry.thumbnailUrl, searchQuery: "" }],
    });
    if (!outcome.ok) return reply.code(503).send({ error: "join_failed", message: msgs(req).joinFailed });
    const r = outcome.result;
    await emitPlayActivity(req.params.guildId, a.session, req.body.placement ?? "end", r);
    return { track: r.track, position: r.position, added: r.added, skipped: r.skipped, playlistTitle: r.playlistTitle || undefined };
  });

  simple("shuffle", (g) => deps.music.shuffle(g), "dj");

  app.post<G & { Body: { mode: "LOOP_OFF" | "LOOP_TRACK" | "LOOP_QUEUE" } }>("/api/g/:guildId/loop", {
    ...control_,
    schema: { params: guildParam, body: { type: "object", required: ["mode"], additionalProperties: false, properties: { mode: { enum: ["LOOP_OFF", "LOOP_TRACK", "LOOP_QUEUE"] } } } },
  }, async (req, reply) => {
    const a = await control(req, reply, req.params.guildId);
    if (!a) return;
    if (!djOnly(req, reply, a)) return;
    await deps.music.setLoop(req.params.guildId, req.body.mode);
    return reply.code(204).send();
  });

  app.post<G & { Body: { enabled: boolean } }>("/api/g/:guildId/autoplay", {
    ...control_,
    schema: { params: guildParam, body: { type: "object", required: ["enabled"], additionalProperties: false, properties: { enabled: { type: "boolean" } } } },
  }, async (req, reply) => {
    const a = await control(req, reply, req.params.guildId);
    if (!a || !djOnly(req, reply, a)) return;
    const guildId = req.params.guildId;
    const { autoplay } = deps.settings.setGuild(guildId, { autoplay: req.body.enabled });
    deps.hub.refreshGuild(guildId); // the setting is part of the state viewers see
    if (autoplay) void deps.autoplay?.maybe(guildId);
    return { autoplay };
  });

  // =========================== radio (docs/features/radio.md) ===========================

  app.get("/api/radio/stations", control_, async (req, reply) => {
    if (!requireSession(req, reply)) return;
    if (!deps.radio) return reply.code(404).send({ error: "not_found", message: msgs(req).web.radioUnknown });
    return { stations: deps.radio.stations() satisfies WebRadioStation[] };
  });

  app.put<G & { Body: { stationId: string } }>("/api/g/:guildId/radio", {
    ...control_,
    schema: {
      params: guildParam,
      body: { type: "object", required: ["stationId"], additionalProperties: false, properties: { stationId: { type: "string", pattern: "^[a-z0-9][a-z0-9-]{0,31}$" } } },
    },
  }, async (req, reply) => {
    const a = await control(req, reply, req.params.guildId);
    if (!a || !djOnly(req, reply, a)) return;
    if (!a.userChannelId) return reply.code(403).send({ error: "blocked", block: "join-voice", message: msgs(req).needVoiceChannel });
    if (!deps.radio) return reply.code(404).send({ error: "radio_unknown", message: msgs(req).web.radioUnknown });
    const out = await deps.radio.start(req.params.guildId, req.body.stationId, { userId: a.session.uid, userChannelId: a.userChannelId, botChannelId: a.botChannelId });
    if (!out.ok && out.reason === "unknown") return reply.code(404).send({ error: "radio_unknown", message: msgs(req).web.radioUnknown });
    if (!out.ok && out.reason === "unavailable") return reply.code(409).send({ error: "radio_unavailable", message: msgs(req).web.radioUnavailable });
    if (!out.ok) return reply.code(503).send({ error: "join_failed", message: msgs(req).joinFailed });
    return { stationId: req.body.stationId };
  });

  app.delete<G>("/api/g/:guildId/radio", { ...control_, schema: { params: guildParam } }, async (req, reply) => {
    const a = await control(req, reply, req.params.guildId);
    if (!a || !djOnly(req, reply, a)) return;
    await deps.radio?.turnOff(req.params.guildId);
    return reply.code(204).send();
  });

  app.post<G & { Body: { positionMs: number } }>("/api/g/:guildId/seek", {
    ...control_,
    schema: { params: guildParam, body: { type: "object", required: ["positionMs"], additionalProperties: false, properties: { positionMs: { type: "integer", minimum: 0, maximum: 86_400_000 } } } },
  }, async (req, reply) => {
    const a = await control(req, reply, req.params.guildId);
    if (!a) return;
    if (!djOnly(req, reply, a)) return;
    await deps.music.seek(req.params.guildId, req.body.positionMs);
    return reply.code(204).send();
  });

  app.post<G & { Body: { position: number; trackId?: string } }>("/api/g/:guildId/remove", {
    ...control_,
    schema: {
      params: guildParam,
      body: {
        type: "object",
        required: ["position"],
        additionalProperties: false,
        properties: { position: { type: "integer", minimum: 1, maximum: 10_000 }, trackId: { type: "string", minLength: 1, maxLength: 200 } },
      },
    },
  }, async (req, reply) => {
    const a = await control(req, reply, req.params.guildId);
    if (!a) return;
    let position = req.body.position;
    const { trackId } = req.body;
    if (trackId !== undefined || !a.dj) {
      // The client's position may come from a stale view (someone else removed an earlier track
      // before its update arrived), so check against the music server's current queue. A fresh
      // GetQueue is used rather than the hub's snapshot: the snapshot is itself refreshed
      // asynchronously and can lag the same change. Between this check and the RPC below another
      // change can still slip in; that small window is accepted.
      const { upcoming } = await deps.music.getQueue(req.params.guildId);
      if (trackId !== undefined) {
        const found = resolveTrackPosition(upcoming, trackId, position);
        if (found === null) return reply.code(409).send({ error: "queue_changed", message: msgs(req).web.queueChanged });
        position = found;
      }
      if (!djOrOwner(req, reply, a, upcoming[position - 1]?.requestedBy)) return;
    }
    await deps.music.removeTrack(req.params.guildId, position);
    return reply.code(204).send();
  });

  app.post<G & { Body: { from: number; to: number; trackId?: string } }>("/api/g/:guildId/move", {
    ...control_,
    schema: {
      params: guildParam,
      body: {
        type: "object",
        required: ["from", "to"],
        additionalProperties: false,
        properties: {
          from: { type: "integer", minimum: 1, maximum: 10_000 },
          to: { type: "integer", minimum: 1, maximum: 10_000 },
          trackId: { type: "string", minLength: 1, maxLength: 200 },
        },
      },
    },
  }, async (req, reply) => {
    const a = await control(req, reply, req.params.guildId);
    if (!a) return;
    let { from, to } = req.body;
    const { trackId } = req.body;
    // Same stale-view handling as remove: a fresh GetQueue, not the hub's snapshot.
    const { upcoming } = await deps.music.getQueue(req.params.guildId);
    if (trackId !== undefined) {
      const found = resolveTrackPosition(upcoming, trackId, from);
      if (found === null) return reply.code(409).send({ error: "queue_changed", message: msgs(req).web.queueChanged });
      from = found;
    }
    if (!djOrOwner(req, reply, a, upcoming[from - 1]?.requestedBy)) return;
    to = Math.max(1, Math.min(to, upcoming.length)); // dropping past the end means "last"
    await deps.music.moveTrack(req.params.guildId, from, to);
    return reply.code(204).send();
  });

  app.post<G>("/api/g/:guildId/clear", { ...control_, schema: { params: guildParam } }, async (req, reply) => {
    const a = await control(req, reply, req.params.guildId);
    if (!a) return;
    if (!djOnly(req, reply, a)) return;
    deps.autoplay?.suppress(req.params.guildId); // before the call: its event must not trigger autoplay
    const { cleared } = await deps.music.clearQueue(req.params.guildId);
    return { cleared: cleared.length, undoToken: cleared.length > 0 ? deps.undo.save(req.params.guildId, cleared) : null };
  });

  app.post<G & { Body: { undoToken: string } }>("/api/g/:guildId/clear/undo", {
    ...control_,
    schema: { params: guildParam, body: { type: "object", required: ["undoToken"], additionalProperties: false, properties: { undoToken: { type: "string", minLength: 1, maxLength: 200 } } } },
  }, async (req, reply) => {
    const a = await control(req, reply, req.params.guildId);
    if (!a) return;
    if (!djOnly(req, reply, a)) return;
    const restored = await restoreCleared(deps.music, deps.undo, req.params.guildId, req.body.undoToken);
    if (restored === null) return reply.code(410).send({ error: "undo_expired", message: msgs(req).web.undoExpired });
    deps.autoplay?.userAdded(req.params.guildId);
    return { restored };
  });

  app.post<G & { Body: { position: number; trackId: string } }>("/api/g/:guildId/jump", {
    ...control_,
    schema: {
      params: guildParam,
      body: {
        type: "object",
        required: ["position", "trackId"],
        additionalProperties: false,
        properties: { position: { type: "integer", minimum: 1, maximum: 10_000 }, trackId: { type: "string", minLength: 1, maxLength: 200 } },
      },
    },
  }, async (req, reply) => {
    const a = await control(req, reply, req.params.guildId);
    if (!a) return;
    // Same stale-view check as remove/move: the track must still be where the client saw it.
    const { upcoming } = await deps.music.getQueue(req.params.guildId);
    const found = resolveTrackPosition(upcoming, req.body.trackId, req.body.position);
    if (found === null) return reply.code(409).send({ error: "queue_changed", message: msgs(req).web.queueChanged });
    // Jumping ends the current track too, so it takes the right to skip it as well as to move this one.
    if (!a.dj) {
      const { current } = await deps.music.getQueue(req.params.guildId);
      if (!djOrOwner(req, reply, a, upcoming[found - 1]?.requestedBy) || !djOrOwner(req, reply, a, current?.requestedBy)) return;
    }
    const targetTitle = upcoming[found - 1]?.title;
    await deps.music.playQueued(req.params.guildId, found);
    deps.hub.emitActivity(req.params.guildId, {
      kind: "play",
      actor: await resolveActor(req.params.guildId, a.session),
      placement: "now",
      ...(targetTitle ? { title: targetTitle } : {}),
    });
    return reply.code(204).send();
  });

  // =========================== guild settings ===========================

  /** Manage Server, from the member lookup (the bot's own Discord data; no extra OAuth scope). */
  const canManage = async (guildId: string, userId: string) => (await deps.directory.member(guildId, userId).catch(() => null))?.manageGuild === true;

  app.get<G>("/api/g/:guildId/settings", { ...control_, schema: { params: guildParam } }, async (req, reply) => {
    const a = await access(req, reply, req.params.guildId);
    if (!a) return;
    return { settings: deps.settings.getGuild(req.params.guildId), canEdit: await canManage(req.params.guildId, a.session.uid), roles: deps.directory.roles(req.params.guildId) };
  });

  app.put<G & { Body: Partial<GuildSettings> }>("/api/g/:guildId/settings", {
    ...control_,
    schema: {
      params: guildParam,
      body: {
        type: "object",
        additionalProperties: false,
        properties: {
          djEnabled: { type: "boolean" },
          djRoleId: { anyOf: [{ type: "string", pattern: "^\\d{5,25}$" }, { type: "null" }] },
          autoplay: { type: "boolean" },
          defaultVolume: { type: "integer", minimum: RANGES.defaultVolume.min, maximum: RANGES.defaultVolume.max },
          idleLeaveSeconds: { type: "integer", minimum: RANGES.idleLeaveSeconds.min, maximum: RANGES.idleLeaveSeconds.max },
          loudnorm: { type: "boolean" },
          showRequesterChart: { type: "boolean" },
        },
      },
    },
  }, async (req, reply) => {
    const a = await access(req, reply, req.params.guildId);
    if (!a) return;
    const guildId = req.params.guildId;
    if (!(await canManage(guildId, a.session.uid))) return reply.code(403).send({ error: "forbidden", message: msgs(req).web.forbidden });
    const patch = req.body ?? {};
    if (patch.djRoleId && !deps.directory.roles(guildId).some((r) => r.id === patch.djRoleId)) {
      return reply.code(400).send({ error: "bad_request", message: msgs(req).web.badRequest });
    }
    let settings: GuildSettings;
    try {
      settings = deps.settings.setGuild(guildId, patch);
    } catch (err) {
      if (err instanceof SettingsError) return reply.code(400).send({ error: "bad_request", message: msgs(req).web.badRequest });
      throw err;
    }
    if (patch.loudnorm !== undefined) {
      // The music server keeps this in memory only; if it is down it gets it again after its next restart.
      await deps.music.setGuildOptions(guildId, settings.loudnorm).catch((err: unknown) => deps.log.warn({ err, guildId }, "could not push guild options"));
    }
    // The guild volume is the only volume control: apply it now while the bot is in voice.
    if (patch.defaultVolume !== undefined && deps.directory.botChannelId(guildId)) {
      await deps.music.setVolume(guildId, settings.defaultVolume).catch((err: unknown) => deps.log.warn({ err, guildId }, "could not apply guild volume"));
    }
    deps.hub.pokeAccess(guildId); // the DJ rule may have changed for everybody watching
    if (patch.autoplay !== undefined) deps.hub.refreshGuild(guildId);
    if (patch.autoplay) void deps.autoplay?.maybe(guildId);
    return { settings };
  });

  // =========================== playlists (per user, not per server) ===========================

  const playlistLimits = () => {
    const { maxPlaylists, maxPlaylistSize } = deps.settings.getInstance().limits;
    return { maxPlaylists, maxPlaylistSize };
  };
  const baseSummary = (p: PlaylistRow): WebPlaylistSummary => ({
    id: String(p.id),
    name: p.name,
    description: p.description,
    trackCount: p.trackCount,
    durationMs: p.durationMs,
    covers: p.covers,
    createdAt: new Date(p.createdAt).toISOString(),
    updatedAt: new Date(p.updatedAt).toISOString(),
  });
  /** The owner's view: `p` must be the owner's own playlist. */
  const toWebSummary = (p: PlaylistRow): WebOwnPlaylistSummary => ({ ...baseSummary(p), sharedGuildIds: deps.db.playlists.shares(p.ownerId, p.id) });
  const toSharedSummary = (p: PlaylistRow, owner: { id: string; name: string; avatarUrl?: string }, viewerId: string): WebSharedPlaylistSummary => ({
    ...baseSummary(p),
    owner: { id: owner.id, name: owner.name, avatarUrl: owner.avatarUrl },
    mine: p.ownerId === viewerId,
  });
  const toSharedFavoriteSummary = (req: FastifyRequest, f: SharedFavoritesRow, owner: { id: string; name: string; avatarUrl?: string }, viewerId: string): WebSharedPlaylistSummary => ({
    id: sharedFavoriteId(f.ownerId),
    kind: "favorites",
    name: msgs(req).favoritesName,
    description: "",
    trackCount: f.trackCount,
    durationMs: f.durationMs,
    covers: f.covers,
    createdAt: new Date(f.sharedAt).toISOString(),
    updatedAt: new Date(f.updatedAt).toISOString(),
    owner: { id: owner.id, name: owner.name, avatarUrl: owner.avatarUrl },
    mine: f.ownerId === viewerId,
  });
  const toWebPlaylistTrack = (t: PlaylistTrackRow): WebPlaylistTrack => ({ id: String(t.id), title: t.title, url: t.url, durationMs: t.durationMs, thumbnailUrl: t.thumbnailUrl, addedAt: new Date(t.addedAt).toISOString() });
  const toWebFavoriteAsPlaylistTrack = (t: FavoriteTrackRow): WebPlaylistTrack => ({ id: String(t.id), title: t.title, url: t.url, durationMs: t.durationMs, thumbnailUrl: t.thumbnailUrl, addedAt: new Date(t.likedAt).toISOString() });
  const toWebFavoriteTrack = (t: FavoriteTrackRow): WebFavoriteTrack => ({ id: String(t.id), title: t.title, url: t.url, durationMs: t.durationMs, thumbnailUrl: t.thumbnailUrl, likedAt: new Date(t.likedAt).toISOString() });

  const plNotFound = (req: FastifyRequest, reply: FastifyReply) => reply.code(404).send({ error: "not_found", message: msgs(req).playlistNotFound });
  const plLimit = (req: FastifyRequest, reply: FastifyReply) => reply.code(409).send({ error: "playlist_limit", message: msgs(req).web.playlistLimit });
  const plFull = (req: FastifyRequest, reply: FastifyReply) => reply.code(409).send({ error: "playlist_full", message: msgs(req).web.playlistFull });
  const badRequest = (req: FastifyRequest, reply: FastifyReply) => reply.code(400).send({ error: "bad_request", message: msgs(req).web.badRequest });

  /** Trimmed text of `min`..`max` characters; null when it does not fit. */
  const fitText = (text: string, max: number, min: number): string | null => {
    const t = text.trim();
    const n = [...t].length;
    return n >= min && n <= max ? t : null;
  };
  /** Cuts to at most `max` characters without splitting a character. */
  const clip = (text: string, max: number) => [...text].slice(0, max).join("");

  const trackInputSchema = {
    type: "object",
    required: ["title", "url", "durationMs", "thumbnailUrl"],
    additionalProperties: false,
    properties: {
      title: { type: "string", minLength: 1, maxLength: TITLE_MAX },
      url: { type: "string", pattern: "^https?://", maxLength: URL_MAX },
      durationMs: { type: "integer", minimum: 0, maximum: 86_400_000 * 7 },
      thumbnailUrl: { type: "string", pattern: "^(https?://.*)?$", maxLength: URL_MAX },
      searchQuery: { type: "string", maxLength: TITLE_MAX },
    },
  } as const;
  const plIdParams = { type: "object", required: ["id"], properties: { id: { type: "string", pattern: "^\\d{1,15}$" } } } as const;
  const sharedPlGuildParams = { type: "object", required: ["guildId", "id"], properties: { guildId: { type: "string", pattern: "^\\d{5,25}$" }, id: { type: "string", pattern: "^(\\d{1,15}|fav:\\d{5,25})$" } } } as const;
  const urlSchema = { type: "string", pattern: "^https?://", minLength: 8, maxLength: URL_MAX } as const;

  const asInput = (t: Pick<TrackInfo, "title" | "url" | "durationMs" | "thumbnailUrl" | "searchQuery">): TrackInput => ({
    title: clip(t.title, TITLE_MAX),
    url: t.url,
    durationMs: Math.max(0, Math.round(t.durationMs)),
    thumbnailUrl: t.thumbnailUrl ?? "",
    searchQuery: clip(t.searchQuery ?? "", TITLE_MAX),
  });
  const forMusic = (t: Pick<PlaylistTrackRow, "title" | "url" | "durationMs" | "thumbnailUrl" | "searchQuery">, userId: string): TrackInfo => ({ id: "", title: t.title, url: t.url, durationMs: t.durationMs, requestedBy: userId, thumbnailUrl: t.thumbnailUrl, searchQuery: t.searchQuery });

  interface Loaded {
    tracks: TrackInput[];
    /** The source's own title; empty when it has none. */
    title: string;
    skipped: number;
  }
  /**
   * Reads the tracks behind a URL, at most `room` of them. YouTube and SoundCloud go through the
   * music server (`Resolve`); Spotify albums, playlists and tracks through the Spotify module.
   * On failure the reply is already sent and null comes back.
   */
  async function loadUrl(req: FastifyRequest, reply: FastifyReply, userId: string, url: string, room: number): Promise<Loaded | null> {
    const link = parseSpotifyLink(url);
    let loaded: Loaded;
    if (link) {
      if (!deps.spotify) {
        void reply.code(400).send({ error: "spotify_disabled", message: msgs(req).spotifyDisabled });
        return null;
      }
      const r = await deps.spotify.resolve(link, userId, room);
      loaded = { tracks: r.tracks.map(asInput), title: r.title, skipped: r.skipped };
    } else {
      let r;
      try {
        r = await deps.music.resolve(url, room);
      } catch (err) {
        if ((err as { code?: number })?.code !== status.NOT_FOUND) throw err;
        void reply.code(422).send({ error: "nothing_found", message: msgs(req).web.nothingFound });
        return null;
      }
      loaded = { tracks: r.tracks.map(asInput), title: r.playlistTitle || (r.tracks.length === 1 ? r.tracks[0]!.title : ""), skipped: r.skipped };
    }
    if (loaded.tracks.length === 0) {
      void reply.code(422).send({ error: "nothing_found", message: msgs(req).web.nothingFound });
      return null;
    }
    return loaded;
  }

  const plRead = { config: { rateLimit: RATE.history } } as const;
  const plWrite = { config: { rateLimit: RATE.control } } as const;

  app.get("/api/playlists", plRead, async (req, reply) => {
    const s = requireSession(req, reply);
    if (!s) return;
    return { playlists: deps.db.playlists.list(s.uid).map(toWebSummary), limits: playlistLimits() };
  });

  app.post<{ Body: { name: string; description?: string } }>("/api/playlists", {
    ...plWrite,
    schema: { body: { type: "object", required: ["name"], additionalProperties: false, properties: { name: { type: "string", maxLength: 400 }, description: { type: "string", maxLength: 2000 } } } },
  }, async (req, reply) => {
    const s = requireSession(req, reply);
    if (!s) return;
    const name = fitText(req.body.name, NAME_MAX, 1);
    const description = fitText(req.body.description ?? "", DESCRIPTION_MAX, 0);
    if (name === null || description === null) return badRequest(req, reply);
    const made = deps.db.playlists.create(s.uid, name, description, playlistLimits().maxPlaylists);
    if (!made) return plLimit(req, reply);
    return reply.code(201).send(toWebSummary(made.playlist));
  });

  app.post<{ Body: { url: string; name?: string } }>("/api/playlists/import", {
    config: { rateLimit: RATE.search },
    bodyLimit: 16 * 1024,
    schema: { body: { type: "object", required: ["url"], additionalProperties: false, properties: { url: urlSchema, name: { type: "string", maxLength: 400 } } } },
  }, async (req, reply) => {
    const s = requireSession(req, reply);
    if (!s) return;
    const typed = req.body.name === undefined ? "" : fitText(req.body.name, NAME_MAX, 0);
    if (typed === null) return badRequest(req, reply);
    const limits = playlistLimits();
    if (deps.db.playlists.count(s.uid) >= limits.maxPlaylists) return plLimit(req, reply); // before fetching anything
    const loaded = await loadUrl(req, reply, s.uid, req.body.url, limits.maxPlaylistSize);
    if (!loaded) return;
    const name = typed || fitText(clip(loaded.title.trim(), NAME_MAX), NAME_MAX, 1) || msgs(req).web.importedPlaylist;
    const made = deps.db.playlists.create(s.uid, name, "", limits.maxPlaylists, { tracks: loaded.tracks, maxSize: limits.maxPlaylistSize });
    if (!made) return plLimit(req, reply);
    const { added, skipped, duplicates } = made.result;
    return reply.code(201).send({ playlist: toWebSummary(made.playlist), added, skipped: skipped + loaded.skipped, duplicates });
  });

  app.get<{ Params: { id: string } }>("/api/playlists/:id", { ...plRead, schema: { params: plIdParams } }, async (req, reply) => {
    const s = requireSession(req, reply);
    if (!s) return;
    const playlist = deps.db.playlists.get(s.uid, Number(req.params.id));
    if (!playlist) return plNotFound(req, reply);
    return { ...toWebSummary(playlist), tracks: deps.db.playlists.tracks(s.uid, playlist.id).map(toWebPlaylistTrack) };
  });

  app.patch<{ Params: { id: string }; Body: { name?: string; description?: string } }>("/api/playlists/:id", {
    ...plWrite,
    schema: { params: plIdParams, body: { type: "object", additionalProperties: false, properties: { name: { type: "string", maxLength: 400 }, description: { type: "string", maxLength: 2000 } } } },
  }, async (req, reply) => {
    const s = requireSession(req, reply);
    if (!s) return;
    const patch: { name?: string; description?: string } = {};
    if (req.body?.name !== undefined) {
      const name = fitText(req.body.name, NAME_MAX, 1);
      if (name === null) return badRequest(req, reply);
      patch.name = name;
    }
    if (req.body?.description !== undefined) {
      const description = fitText(req.body.description, DESCRIPTION_MAX, 0);
      if (description === null) return badRequest(req, reply);
      patch.description = description;
    }
    const id = Number(req.params.id);
    const playlist = patch.name === undefined && patch.description === undefined ? deps.db.playlists.get(s.uid, id) : deps.db.playlists.update(s.uid, id, patch);
    return playlist ? toWebSummary(playlist) : plNotFound(req, reply);
  });

  app.delete<{ Params: { id: string } }>("/api/playlists/:id", { ...plWrite, schema: { params: plIdParams } }, async (req, reply) => {
    const s = requireSession(req, reply);
    if (!s) return;
    if (!deps.db.playlists.delete(s.uid, Number(req.params.id))) return plNotFound(req, reply);
    return reply.code(204).send();
  });

  app.post<{ Params: { id: string } }>("/api/playlists/:id/duplicate", { ...plWrite, schema: { params: plIdParams } }, async (req, reply) => {
    const s = requireSession(req, reply);
    if (!s) return;
    const id = Number(req.params.id);
    const source = deps.db.playlists.get(s.uid, id);
    if (!source) return plNotFound(req, reply);
    const suffix = msgs(req).web.copySuffix;
    const name = `${clip(source.name, NAME_MAX - [...suffix].length)}${suffix}`;
    const copy = deps.db.playlists.duplicate(s.uid, id, name, playlistLimits().maxPlaylists);
    if (copy === "limit") return plLimit(req, reply);
    if (!copy) return plNotFound(req, reply);
    return reply.code(201).send(toWebSummary(copy));
  });

  const addTracksCheck = app.createRateLimit(RATE.search);
  app.post<{ Params: { id: string }; Body: { tracks: TrackInput[] } | { url: string } }>("/api/playlists/:id/tracks", {
    ...plWrite,
    bodyLimit: 1024 * 1024,
    schema: {
      params: plIdParams,
      body: {
        anyOf: [
          { type: "object", required: ["tracks"], additionalProperties: false, properties: { tracks: { type: "array", minItems: 1, maxItems: 100, items: trackInputSchema } } },
          { type: "object", required: ["url"], additionalProperties: false, properties: { url: urlSchema } },
        ],
      },
    },
  }, async (req, reply) => {
    const s = requireSession(req, reply);
    if (!s) return;
    const id = Number(req.params.id);
    const playlist = deps.db.playlists.get(s.uid, id);
    if (!playlist) return plNotFound(req, reply);
    const { maxPlaylistSize } = playlistLimits();

    let tracks: TrackInput[];
    let alsoSkipped = 0;
    if ("url" in req.body) {
      // Reading a URL costs a lookup, so it shares the search limit.
      const limit = await addTracksCheck(req);
      if (!limit.isAllowed && limit.isExceeded) return reply.code(429).send({ error: "rate_limited", message: msgs(req).web.tooMany });
      const room = maxPlaylistSize - playlist.trackCount;
      if (room <= 0) return plFull(req, reply); // before fetching anything
      const loaded = await loadUrl(req, reply, s.uid, req.body.url, room);
      if (!loaded) return;
      tracks = loaded.tracks;
      alsoSkipped = loaded.skipped;
    } else {
      tracks = req.body.tracks;
    }
    const out = deps.db.playlists.addTracks(s.uid, id, tracks, maxPlaylistSize);
    if (!out) return plNotFound(req, reply);
    const { added, skipped, duplicates } = out.result;
    if (added === 0 && skipped > 0) return plFull(req, reply);
    return { added, skipped: skipped + alsoSkipped, duplicates, playlist: toWebSummary(out.playlist) };
  });

  app.delete<{ Params: { id: string; trackId: string } }>("/api/playlists/:id/tracks/:trackId", {
    ...plWrite,
    schema: { params: { type: "object", required: ["id", "trackId"], properties: { id: { type: "string", pattern: "^\\d{1,15}$" }, trackId: { type: "string", pattern: "^\\d{1,15}$" } } } },
  }, async (req, reply) => {
    const s = requireSession(req, reply);
    if (!s) return;
    const id = Number(req.params.id);
    if (!deps.db.playlists.get(s.uid, id)) return plNotFound(req, reply);
    if (!deps.db.playlists.removeTrack(s.uid, id, Number(req.params.trackId))) return reply.code(404).send({ error: "not_found", message: msgs(req).errors.notFound });
    return reply.code(204).send();
  });

  app.post<{ Params: { id: string }; Body: { trackId: string; to: number } }>("/api/playlists/:id/move", {
    ...plWrite,
    schema: {
      params: plIdParams,
      body: { type: "object", required: ["trackId", "to"], additionalProperties: false, properties: { trackId: { type: "string", pattern: "^\\d{1,15}$" }, to: { type: "integer", minimum: 1, maximum: 100_000 } } },
    },
  }, async (req, reply) => {
    const s = requireSession(req, reply);
    if (!s) return;
    const id = Number(req.params.id);
    if (!deps.db.playlists.get(s.uid, id)) return plNotFound(req, reply);
    if (!deps.db.playlists.moveTrack(s.uid, id, Number(req.body.trackId), req.body.to)) return reply.code(404).send({ error: "not_found", message: msgs(req).errors.notFound });
    return reply.code(204).send();
  });

  app.post<G & { Body: { name: string } }>("/api/g/:guildId/playlists/from-queue", {
    ...plWrite,
    schema: { params: guildParam, body: { type: "object", required: ["name"], additionalProperties: false, properties: { name: { type: "string", maxLength: 400 } } } },
  }, async (req, reply) => {
    // Viewing is enough: this copies what is already visible, it does not touch playback.
    const a = await access(req, reply, req.params.guildId);
    if (!a) return;
    const name = fitText(req.body.name, NAME_MAX, 1);
    if (name === null) return badRequest(req, reply);
    const { current, upcoming } = await deps.music.getQueue(req.params.guildId);
    const queued = [...(current ? [current] : []), ...upcoming].filter((t) => /^https?:\/\//.test(t.url) && t.requestedBy !== QUIZ_REQUESTER);
    if (queued.length === 0) return reply.code(409).send({ error: "queue_empty", message: msgs(req).queueEmpty });
    const limits = playlistLimits();
    const made = deps.db.playlists.create(a.session.uid, name, "", limits.maxPlaylists, { tracks: queued.map(asInput), maxSize: limits.maxPlaylistSize });
    if (!made) return plLimit(req, reply);
    return reply.code(201).send(toWebSummary(made.playlist));
  });

  app.post<{ Params: { guildId: string; id: string }; Body?: { placement?: keyof typeof PLACEMENTS; shuffle?: boolean; trackId?: string } }>("/api/g/:guildId/playlists/:id/play", {
    ...control_,
    schema: {
      params: sharedPlGuildParams,
      body: {
        type: "object",
        additionalProperties: false,
        properties: { placement: { enum: Object.keys(PLACEMENTS) }, shuffle: { type: "boolean" }, trackId: { type: "string", pattern: "^\\d{1,15}$" } },
      },
    },
  }, async (req, reply) => {
    const a = await control(req, reply, req.params.guildId);
    if (!a) return;
    if (!a.userChannelId) return reply.code(403).send({ error: "blocked", block: "join-voice", message: msgs(req).needVoiceChannel });
    const placement = PLACEMENTS[req.body?.placement ?? "end"];
    if (placement !== "PLACEMENT_END" && !djOnly(req, reply, a)) return;

    const favOwner = parseSharedFavoriteId(req.params.id);
    let rows: { id: number; title: string; url: string; durationMs: number; thumbnailUrl: string; searchQuery: string }[];
    let playlistTitleName: string;
    if (favOwner !== null) {
      const found = await playableFavoriteIn(deps.db.favorites, deps.directory, req.params.guildId, a.session.uid, favOwner);
      if (!found) return plNotFound(req, reply);
      rows = found.tracks;
      playlistTitleName = found.own ? msgs(req).favoritesName : msgs(req).sharedFavoritesName(found.owner!.name);
    } else {
      const found = await playableIn(deps.db.playlists, deps.directory, req.params.guildId, a.session.uid, Number(req.params.id));
      if (!found) return plNotFound(req, reply);
      rows = found.tracks;
      playlistTitleName = found.playlist.name;
    }

    const wanted = req.body?.trackId;
    if (wanted !== undefined) {
      rows = rows.filter((t) => t.id === Number(wanted));
      if (rows.length === 0) return reply.code(404).send({ error: "not_found", message: msgs(req).errors.notFound });
    } else if (rows.length === 0) {
      return reply.code(409).send({ error: "playlist_empty", message: msgs(req).playlistEmpty });
    }
    const tracks = rows.map((t) => forMusic(t, a.session.uid));
    if (wanted === undefined && req.body?.shuffle) shuffleInPlace(tracks);

    const outcome = await playForUser(playDeps(), {
      guildId: req.params.guildId,
      userId: a.session.uid,
      userChannelId: a.userChannelId,
      botChannelId: a.botChannelId,
      placement,
      tracks,
      playlistTitle: wanted === undefined ? playlistTitleName : "",
    });
    if (!outcome.ok) return reply.code(503).send({ error: "join_failed", message: msgs(req).joinFailed });
    const r = outcome.result;
    await emitPlayActivity(req.params.guildId, a.session, req.body?.placement ?? "end", r);
    return { track: r.track, position: r.position, added: r.added, skipped: r.skipped, playlistTitle: r.playlistTitle || undefined };
  });

  // ---- sharing: playlists made visible to the members of a server ----

  app.put<{ Params: { id: string }; Body: { guildIds: string[] } }>("/api/playlists/:id/shares", {
    ...plWrite,
    schema: {
      params: plIdParams,
      body: { type: "object", required: ["guildIds"], additionalProperties: false, properties: { guildIds: { type: "array", maxItems: 100, items: { type: "string", pattern: "^\\d{5,25}$" } } } },
    },
  }, async (req, reply) => {
    const s = requireSession(req, reply);
    if (!s) return;
    const id = Number(req.params.id);
    if (!deps.db.playlists.get(s.uid, id)) return plNotFound(req, reply);
    const guildIds = [...new Set(req.body.guildIds)];
    // Both the bot and the user must be in every newly added guild (the same rule as the server switcher).
    // Guilds already shared to are kept as they are, even if the owner has left one (it comes back when they return).
    const already = new Set(deps.db.playlists.shares(s.uid, id));
    const added = guildIds.filter((g) => !already.has(g));
    const ok = await Promise.all(added.map(async (g) => deps.directory.guild(g) !== null && (await deps.directory.isMember(g, s.uid))));
    if (ok.includes(false)) return reply.code(400).send({ error: "bad_guild", message: msgs(req).web.badGuild });
    if (!deps.db.playlists.setShares(s.uid, id, guildIds)) return plNotFound(req, reply);
    return { guildIds: deps.db.playlists.shares(s.uid, id) };
  });

  const sharedLimit = 12;

  async function allVisibleShared(req: FastifyRequest, guildId: string, viewerId: string): Promise<WebSharedPlaylistSummary[]> {
    const [pls, favs] = await Promise.all([
      visibleShared(deps.db.playlists, deps.directory, guildId),
      visibleSharedFavorites(deps.db.favorites, deps.directory, guildId),
    ]);
    const items = [
      ...pls.map((x) => ({ ts: x.playlist.updatedAt, summary: toSharedSummary(x.playlist, x.owner, viewerId) })),
      ...favs.map((x) => ({ ts: x.favorites.updatedAt, summary: toSharedFavoriteSummary(req, x.favorites, x.owner, viewerId) })),
    ];
    items.sort((a, b) => b.ts - a.ts || (b.summary.id > a.summary.id ? 1 : b.summary.id < a.summary.id ? -1 : 0));
    return items.map((x) => x.summary);
  }

  app.get<G>("/api/g/:guildId/shared-playlists", { ...plRead, schema: { params: guildParam } }, async (req, reply) => {
    const a = await access(req, reply, req.params.guildId);
    if (!a) return;
    return { playlists: await allVisibleShared(req, req.params.guildId, a.session.uid) };
  });

  app.get<{ Params: { guildId: string; id: string } }>("/api/g/:guildId/shared-playlists/:id", { ...plRead, schema: { params: sharedPlGuildParams } }, async (req, reply) => {
    const a = await access(req, reply, req.params.guildId);
    if (!a) return;
    const favOwner = parseSharedFavoriteId(req.params.id);
    if (favOwner !== null) {
      const x = await visibleSharedFavoriteOne(deps.db.favorites, deps.directory, req.params.guildId, favOwner);
      if (!x) return plNotFound(req, reply);
      return {
        ...toSharedFavoriteSummary(req, x.favorites, x.owner, a.session.uid),
        tracks: deps.db.favorites.list(favOwner).map(toWebFavoriteAsPlaylistTrack),
      };
    }
    const id = Number(req.params.id);
    const x = await visibleSharedOne(deps.db.playlists, deps.directory, req.params.guildId, id);
    if (!x) return plNotFound(req, reply);
    return { ...toSharedSummary(x.playlist, x.owner, a.session.uid), tracks: deps.db.playlists.sharedTracks(req.params.guildId, id).map(toWebPlaylistTrack) };
  });

  app.post<{ Params: { guildId: string; id: string } }>("/api/g/:guildId/shared-playlists/:id/copy", { ...plWrite, schema: { params: sharedPlGuildParams } }, async (req, reply) => {
    const a = await access(req, reply, req.params.guildId);
    if (!a) return;
    const limits = playlistLimits();
    const favOwner = parseSharedFavoriteId(req.params.id);
    if (favOwner !== null) {
      const x = await visibleSharedFavoriteOne(deps.db.favorites, deps.directory, req.params.guildId, favOwner);
      if (!x) return plNotFound(req, reply);
      const srcTracks = deps.db.favorites.list(favOwner);
      const name = clip(msgs(req).sharedFavoritesName(x.owner.name), NAME_MAX);
      const made = deps.db.playlists.create(a.session.uid, name, "", limits.maxPlaylists, {
        tracks: srcTracks.map((t) => ({ title: t.title, url: t.url, durationMs: t.durationMs, thumbnailUrl: t.thumbnailUrl, searchQuery: t.searchQuery })),
        maxSize: limits.maxPlaylistSize,
      });
      if (!made) return plLimit(req, reply);
      return reply.code(201).send({ ...toWebSummary(made.playlist), skipped: Math.max(0, srcTracks.length - made.playlist.trackCount) });
    }
    const id = Number(req.params.id);
    if (!(await visibleSharedOne(deps.db.playlists, deps.directory, req.params.guildId, id))) return plNotFound(req, reply);
    const copy = deps.db.playlists.copyShared(req.params.guildId, id, a.session.uid, limits.maxPlaylists, limits.maxPlaylistSize);
    if (copy === "limit") return plLimit(req, reply);
    if (!copy) return plNotFound(req, reply);
    return reply.code(201).send({ ...toWebSummary(copy.playlist), skipped: copy.skipped });
  });

  // =========================== favorites (per user, not per server) ===========================

  app.get("/api/favorites", plRead, async (req, reply) => {
    const s = requireSession(req, reply);
    if (!s) return;
    const summary = deps.db.favorites.summary(s.uid);
    const tracks = deps.db.favorites.list(s.uid).map(toWebFavoriteTrack);
    return { ...summary, sharedGuildIds: deps.db.favorites.shares(s.uid), tracks, limit: playlistLimits().maxPlaylistSize };
  });

  app.put<{ Body: { guildIds: string[] } }>("/api/favorites/shares", {
    ...plWrite,
    schema: {
      body: { type: "object", required: ["guildIds"], additionalProperties: false, properties: { guildIds: { type: "array", maxItems: 100, items: { type: "string", pattern: "^\\d{5,25}$" } } } },
    },
  }, async (req, reply) => {
    const s = requireSession(req, reply);
    if (!s) return;
    const guildIds = [...new Set(req.body.guildIds)];
    const already = new Set(deps.db.favorites.shares(s.uid));
    const added = guildIds.filter((g) => !already.has(g));
    const ok = await Promise.all(added.map(async (g) => deps.directory.guild(g) !== null && (await deps.directory.isMember(g, s.uid))));
    if (ok.includes(false)) return reply.code(400).send({ error: "bad_guild", message: msgs(req).web.badGuild });
    deps.db.favorites.setShares(s.uid, guildIds);
    return { guildIds: deps.db.favorites.shares(s.uid) };
  });

  app.post<{ Body: TrackInput }>("/api/favorites", {
    ...plWrite,
    bodyLimit: 16 * 1024,
    schema: { body: trackInputSchema },
  }, async (req, reply) => {
    const s = requireSession(req, reply);
    if (!s) return;
    const out = deps.db.favorites.add(s.uid, req.body, playlistLimits().maxPlaylistSize);
    if (out === "full") return reply.code(409).send({ error: "favorites_full", message: msgs(req).web.favoritesFull });
    if (out.added) {
      try {
        if (deps.settings.getUserPrefs(s.uid).shareLikeActivity !== false) {
          const matchingGuilds = deps.directory.botGuilds().filter((g) => {
            const botCh = deps.directory.botChannelId(g.id);
            return botCh !== null && botCh === deps.directory.userChannelId(g.id, s.uid);
          });
          await Promise.all(
            matchingGuilds.map(async (g) => {
              try {
                if (!deps.hub.hasCurrentTrack(g.id)) {
                  const snap = await deps.music.getQueue(g.id).catch(() => null);
                  if (snap?.current && snap.current.requestedBy !== QUIZ_REQUESTER) {
                    deps.hub.syncCurrentTrack(g.id, {
                      id: snap.current.id,
                      url: snap.current.url,
                      title: snap.current.title,
                    });
                  }
                }
                const claimed = deps.hub.claimLike(g.id, s.uid, out.track.url);
                if (!claimed) return;
                const actor = await resolveActor(g.id, s);
                deps.hub.emitActivity(g.id, {
                  kind: "like",
                  actor,
                  title: claimed.title || out.track.title,
                });
              } catch {
                /* never fail /api/favorites */
              }
            }),
          );
        }
      } catch {
        /* never fail /api/favorites */
      }
    }
    return reply.code(out.added ? 201 : 200).send({ track: toWebFavoriteTrack(out.track), added: out.added });
  });

  app.post<{ Body: { url: string } }>("/api/favorites/remove", {
    ...plWrite,
    schema: { body: { type: "object", required: ["url"], additionalProperties: false, properties: { url: urlSchema } } },
  }, async (req, reply) => {
    const s = requireSession(req, reply);
    if (!s) return;
    deps.db.favorites.removeByUrl(s.uid, req.body.url);
    return reply.code(204).send();
  });

  app.post<G & { Body?: { placement?: keyof typeof PLACEMENTS; shuffle?: boolean; trackId?: string } }>("/api/g/:guildId/favorites/play", {
    ...control_,
    schema: {
      params: guildParam,
      body: {
        type: "object",
        additionalProperties: false,
        properties: { placement: { enum: Object.keys(PLACEMENTS) }, shuffle: { type: "boolean" }, trackId: { type: "string", pattern: "^\\d{1,15}$" } },
      },
    },
  }, async (req, reply) => {
    const a = await control(req, reply, req.params.guildId);
    if (!a) return;
    if (!a.userChannelId) return reply.code(403).send({ error: "blocked", block: "join-voice", message: msgs(req).needVoiceChannel });
    const placement = PLACEMENTS[req.body?.placement ?? "end"];
    if (placement !== "PLACEMENT_END" && !djOnly(req, reply, a)) return;

    const wanted = req.body?.trackId;
    let rows: FavoriteTrackRow[];
    if (wanted !== undefined) {
      const one = deps.db.favorites.getById(a.session.uid, Number(wanted));
      if (!one) return reply.code(404).send({ error: "not_found", message: msgs(req).errors.notFound });
      rows = [one];
    } else {
      rows = deps.db.favorites.list(a.session.uid);
      if (rows.length === 0) return reply.code(409).send({ error: "favorites_empty", message: msgs(req).favoritesEmpty });
    }
    const tracks = rows.map((t) => forMusic(t, a.session.uid));
    if (wanted === undefined && req.body?.shuffle) shuffleInPlace(tracks);

    const outcome = await playForUser(playDeps(), {
      guildId: req.params.guildId,
      userId: a.session.uid,
      userChannelId: a.userChannelId,
      botChannelId: a.botChannelId,
      placement,
      tracks,
      playlistTitle: wanted === undefined ? msgs(req).favoritesName : "",
    });
    if (!outcome.ok) return reply.code(503).send({ error: "join_failed", message: msgs(req).joinFailed });
    const r = outcome.result;
    await emitPlayActivity(req.params.guildId, a.session, req.body?.placement ?? "end", r);
    return { track: r.track, position: r.position, added: r.added, skipped: r.skipped, playlistTitle: r.playlistTitle || undefined };
  });

  /** The landing page of a server: shared playlists, the caller's own, and what was played lately. */
  app.get<G>("/api/g/:guildId/home", { ...plRead, schema: { params: guildParam } }, async (req, reply) => {
    const a = await access(req, reply, req.params.guildId);
    if (!a) return;
    const shared = (await allVisibleShared(req, req.params.guildId, a.session.uid)).slice(0, sharedLimit);
    const recent = deps.db.listRecentDistinct(req.params.guildId, 12);
    return {
      shared,
      mine: deps.db.playlists.list(a.session.uid).slice(0, 10).map(toWebSummary),
      favorites: deps.db.favorites.list(a.session.uid, 12).map(toWebFavoriteTrack),
      recent: await historyItems(req.params.guildId, recent, req),
      charts: chartTracks(req.params.guildId, "week").slice(0, 10),
    };
  });

  // =========================== music quiz (docs/features/quiz.md) ===========================

  const QUIZ_FAILURES: Record<Extract<ActionOutcome, { ok: false }>["reason"], [number, string, (m: ReturnType<typeof messages>) => string]> = {
    no_game: [404, "quiz_none", (m) => m.quiz.none],
    not_host: [403, "quiz_not_host", (m) => m.quiz.notHost],
    wrong_phase: [409, "quiz_wrong_phase", (m) => m.quiz.wrongPhase],
    not_ready: [409, "quiz_not_ready", (m) => m.quiz.notReady],
    not_in_voice: [403, "blocked", (m) => m.needSameChannel],
    not_player: [403, "quiz_not_player", (m) => m.quiz.notPlayer],
    already_answered: [409, "quiz_already_answered", (m) => m.quiz.wrongPhase],
    bad_round: [409, "quiz_bad_round", (m) => m.quiz.wrongPhase],
    take_over_failed: [503, "quiz_take_over_failed", (m) => m.quiz.takeOverFailed],
    is_dj: [403, "quiz_is_dj", (m) => m.quiz.isDj],
    powerup_unavailable: [409, "quiz_powerup_unavailable", (m) => m.quiz.powerupUnavailable],
    powerup_already_used: [409, "quiz_powerup_already_used", (m) => m.quiz.powerupAlreadyUsed],
  };
  const quizOutcome = (req: FastifyRequest, reply: FastifyReply, out: ActionOutcome) => {
    if (out.ok) return reply.code(204).send();
    const [code, error, message] = QUIZ_FAILURES[out.reason];
    return reply.code(code).send({ error, message: message(msgs(req)) });
  };
  const noQuiz = (req: FastifyRequest, reply: FastifyReply) => reply.code(404).send({ error: "quiz_disabled", message: msgs(req).quiz.none });

  app.get<G>("/api/g/:guildId/quiz", { config: { rateLimit: RATE.history }, schema: { params: guildParam } }, async (req, reply) => {
    const a = await access(req, reply, req.params.guildId);
    if (!a) return;
    if (!deps.quiz) return noQuiz(req, reply);
    const { engine } = deps.quiz;
    return {
      quiz: engine.state(req.params.guildId),
      myAnswer: engine.myAnswer(req.params.guildId, a.session.uid),
      myState: engine.myState(req.params.guildId, a.session.uid),
      serverTime: Date.now(),
    };
  });

  type QuizCreateBody = {
    source: "server" | "radio" | "playlist" | "url" | "dj";
    stationId?: string;
    playlistId?: string;
    url?: string;
    rounds?: QuizSettings["rounds"];
    answerSeconds?: QuizSettings["answerSeconds"];
    mode?: QuizSettings["mode"];
    questionType?: QuizSettings["questionType"];
  };
  app.post<G & { Body: QuizCreateBody }>("/api/g/:guildId/quiz", {
    ...control_,
    schema: {
      params: guildParam,
      body: {
        type: "object",
        required: ["source"],
        additionalProperties: false,
        properties: {
          source: { enum: ["server", "radio", "playlist", "url", "dj"] },
          stationId: { type: "string", pattern: "^[a-z0-9][a-z0-9-]{0,31}$" },
          playlistId: { type: "string", pattern: "^(\\d{1,15}|fav:\\d{5,25})$" },
          url: urlSchema,
          rounds: { enum: [...ROUND_COUNTS] },
          answerSeconds: { enum: [...ANSWER_SECONDS] },
          mode: { enum: [...QUIZ_MODES] },
          questionType: { enum: [...QUIZ_QUESTION_TYPES] },
        },
      },
    },
  }, async (req, reply) => {
    const guildId = req.params.guildId;
    const a = await control(req, reply, guildId);
    if (!a) return;
    if (!deps.quiz) return noQuiz(req, reply);
    if (!a.userChannelId) return reply.code(403).send({ error: "blocked", block: "join-voice", message: msgs(req).needVoiceChannel });
    const { engine, loadSource } = deps.quiz;
    // A game that only shows its results does not block: opening a new one replaces it
    if (engine.has(guildId) && engine.state(guildId)?.phase !== "results") return reply.code(409).send({ error: "quiz_exists", message: msgs(req).quiz.exists });
    // The game takes over the player: with something queued, that is a DJ's call.
    const queue = await deps.music.getQueue(guildId).catch(() => null);
    if ((queue?.current || (queue?.upcoming.length ?? 0) > 0) && !djOnly(req, reply, a)) return;

    const b = req.body;
    const spec: QuizSourceSpec | null =
      b.source === "server" ? { kind: "server" }
      : b.source === "dj" ? { kind: "dj" }
      : b.source === "radio" ? (b.stationId ? { kind: "radio", stationId: b.stationId } : null)
      : b.source === "playlist" ? (b.playlistId ? { kind: "playlist", id: b.playlistId } : null)
      : b.url ? { kind: "url", url: b.url } : null;
    if (!spec) return badRequest(req, reply);
    const locale = localeFromAcceptLanguage(req.headers["accept-language"]);
    let loaded: SourceOutcome;
    try {
      loaded = await loadSource(spec, { guildId, userId: a.session.uid, locale });
    } catch (err) {
      if (err instanceof SpotifyError) return reply.code(err.kind === "not_found" ? 422 : 502).send({ error: err.kind === "not_found" ? "nothing_found" : "spotify_failed", message: err.kind === "not_found" ? msgs(req).web.nothingFound : msgs(req).errors.spotifyFailed });
      throw err;
    }
    if (!loaded.ok) {
      if (loaded.reason === "spotify_disabled") return reply.code(400).send({ error: "spotify_disabled", message: msgs(req).spotifyDisabled });
      if (loaded.reason === "not_found") return reply.code(404).send({ error: "not_found", message: msgs(req).web.nothingFound });
      return reply.code(422).send({ error: "nothing_found", message: msgs(req).web.nothingFound });
    }

    const settings: QuizSettings = {
      rounds: b.rounds ?? DEFAULT_QUIZ_SETTINGS.rounds,
      answerSeconds: b.answerSeconds ?? DEFAULT_QUIZ_SETTINGS.answerSeconds,
      mode: b.mode ?? DEFAULT_QUIZ_SETTINGS.mode,
      questionType: b.questionType ?? DEFAULT_QUIZ_SETTINGS.questionType,
    };
    const host = await resolveActor(guildId, a.session);
    const created = engine.create(guildId, host, settings, loaded.source);
    if (!created.ok && created.reason === "already_active") return reply.code(409).send({ error: "quiz_exists", message: msgs(req).quiz.exists });
    if (!created.ok) return reply.code(422).send({ error: "quiz_not_enough", count: created.count, message: msgs(req).quiz.notEnough(created.count) });
    if (!a.botChannelId) {
      try {
        await deps.voice.join(guildId, a.userChannelId);
      } catch (err) {
        deps.log.warn({ err, guildId }, "quiz: could not join voice");
        await engine.close(guildId, a.session.uid);
        return reply.code(503).send({ error: "join_failed", message: msgs(req).joinFailed });
      }
    }
    return reply.code(201).send({ quiz: created.state, serverTime: Date.now() });
  });

  app.post<G>("/api/g/:guildId/quiz/join", { ...control_, schema: { params: guildParam } }, async (req, reply) => {
    const a = await control(req, reply, req.params.guildId);
    if (!a) return;
    if (!deps.quiz) return noQuiz(req, reply);
    return quizOutcome(req, reply, deps.quiz.engine.join(req.params.guildId, await resolveActor(req.params.guildId, a.session)));
  });

  app.post<G>("/api/g/:guildId/quiz/start", { ...control_, schema: { params: guildParam } }, async (req, reply) => {
    const a = await control(req, reply, req.params.guildId);
    if (!a) return;
    if (!deps.quiz) return noQuiz(req, reply);
    return quizOutcome(req, reply, await deps.quiz.engine.start(req.params.guildId, a.session.uid));
  });

  app.post<G & { Body: { round: number; choice: number } }>("/api/g/:guildId/quiz/answer", {
    ...control_,
    schema: {
      params: guildParam,
      body: {
        type: "object",
        required: ["round", "choice"],
        additionalProperties: false,
        properties: { round: { type: "integer", minimum: 1, maximum: Math.max(...ROUND_COUNTS) }, choice: { type: "integer", minimum: 0, maximum: 3 } },
      },
    },
  }, async (req, reply) => {
    const a = await control(req, reply, req.params.guildId);
    if (!a) return;
    if (!deps.quiz) return noQuiz(req, reply);
    return quizOutcome(req, reply, deps.quiz.engine.answer(req.params.guildId, a.session.uid, req.body.round, req.body.choice));
  });

  app.post<G & { Body: { round: number; powerup: QuizPowerup } }>("/api/g/:guildId/quiz/powerup", {
    ...control_,
    schema: {
      params: guildParam,
      body: {
        type: "object",
        required: ["round", "powerup"],
        additionalProperties: false,
        properties: {
          round: { type: "integer", minimum: 1, maximum: Math.max(...ROUND_COUNTS) },
          powerup: { enum: [...ALL_POWERUPS] },
        },
      },
    },
  }, async (req, reply) => {
    const a = await control(req, reply, req.params.guildId);
    if (!a) return;
    if (!deps.quiz) return noQuiz(req, reply);
    const out = deps.quiz.engine.usePowerup(req.params.guildId, a.session.uid, req.body.round, req.body.powerup);
    if (!out.ok) return quizOutcome(req, reply, out);
    return reply.code(200).send({ ...(out.eliminated ? { eliminated: out.eliminated } : {}), ...(out.peek ? { peek: out.peek } : {}) });
  });

  app.post<G & { Body: { playlistId: string } }>("/api/g/:guildId/quiz/dj-playlist", {
    ...control_,
    schema: {
      params: guildParam,
      body: {
        type: "object",
        required: ["playlistId"],
        additionalProperties: false,
        properties: { playlistId: { type: "string", pattern: "^(\\d{1,15}|fav:\\d{5,25})$" } },
      },
    },
  }, async (req, reply) => {
    const a = await control(req, reply, req.params.guildId);
    if (!a) return;
    if (!deps.quiz) return noQuiz(req, reply);
    const locale = localeFromAcceptLanguage(req.headers["accept-language"]);
    const loaded = await deps.quiz.loadSource({ kind: "playlist", id: req.body.playlistId }, { guildId: req.params.guildId, userId: a.session.uid, locale });
    if (!loaded.ok) {
      if (loaded.reason === "not_found") return reply.code(404).send({ error: "not_found", message: msgs(req).web.nothingFound });
      return reply.code(422).send({ error: "nothing_found", message: msgs(req).web.nothingFound });
    }
    return quizOutcome(req, reply, deps.quiz.engine.submitDjTracks(req.params.guildId, a.session.uid, loaded.source.label, loaded.source.candidates));
  });

  app.delete<G>("/api/g/:guildId/quiz", { ...control_, schema: { params: guildParam } }, async (req, reply) => {
    const a = await control(req, reply, req.params.guildId);
    if (!a) return;
    if (!deps.quiz) return noQuiz(req, reply);
    return quizOutcome(req, reply, await deps.quiz.engine.close(req.params.guildId, a.session.uid));
  });

  app.get<G>("/api/g/:guildId/quiz/leaderboard", { config: { rateLimit: RATE.history }, schema: { params: guildParam } }, async (req, reply) => {
    const a = await access(req, reply, req.params.guildId);
    if (!a) return;
    if (!deps.quiz) return noQuiz(req, reply);
    const rows = deps.quiz.stats.leaderboard(req.params.guildId);
    const locale = localeFromAcceptLanguage(req.headers["accept-language"]);
    const members = await resolveMembers(req.params.guildId, new Set(rows.map((r) => r.userId)), deps.directory, locale);
    return {
      items: rows.map((r) => ({
        rank: r.rank,
        user: members.get(r.userId) ?? { id: r.userId, name: messages(locale).unknownUser },
        games: r.games,
        wins: r.wins,
        points: r.points,
        rounds: r.rounds,
        correct: r.correct,
        avgCorrectMs: r.correct > 0 ? Math.round(r.correctMs / r.correct) : null,
        bestStreak: r.bestStreak,
      })),
    };
  });

  // =========================== instance admin (owners only) ===========================

  const owner = (req: FastifyRequest, reply: FastifyReply): Session | null => {
    const s = requireSession(req, reply);
    if (!s) return null;
    if (!owners.has(s.uid)) {
      void reply.code(403).send({ error: "forbidden", message: msgs(req).web.forbidden });
      return null;
    }
    return s;
  };
  const admin_ = { config: { rateLimit: RATE.admin } } as const;

  app.get("/api/admin", admin_, async (req, reply) => {
    if (!owner(req, reply)) return;
    const info = await deps.music.getInfo().catch((err: unknown) => {
      deps.log.warn({ err }, "could not read the music server info");
      return undefined;
    });
    const guilds = await Promise.all(
      deps.directory.botGuilds().map(async (g) => {
        const connected = deps.directory.botChannelId(g.id) !== null;
        const nowPlaying = connected ? (await deps.music.getQueue(g.id).catch(() => undefined))?.current?.title : undefined;
        return { id: g.id, name: g.name, iconUrl: g.iconUrl, memberCount: g.memberCount ?? 0, connected, nowPlaying };
      }),
    );
    return {
      info: { botVersion: deps.info?.botVersion ?? "", musicVersion: info?.version ?? "", ytdlpVersion: info?.ytdlpVersion ?? "", spotify: deps.spotify !== undefined, commandScope: deps.info?.commandScope ?? "guild" },
      ...deps.settings.getInstance(),
      guilds,
    };
  });

  app.put<{ Body: { limits?: Record<string, number>; defaults?: Record<string, number> } }>("/api/admin/settings", {
    ...admin_,
    schema: {
      body: {
        type: "object",
        additionalProperties: false,
        properties: {
          limits: {
            type: "object",
            additionalProperties: false,
            properties: {
              maxQueue: { type: "integer", minimum: RANGES.maxQueue.min, maximum: RANGES.maxQueue.max },
              maxTrackMinutes: { type: "integer", minimum: RANGES.maxTrackMinutes.min, maximum: RANGES.maxTrackMinutes.max },
              maxPlaylistTracks: { type: "integer", minimum: RANGES.maxPlaylistTracks.min, maximum: RANGES.maxPlaylistTracks.max },
              maxPlaylists: { type: "integer", minimum: RANGES.maxPlaylists.min, maximum: RANGES.maxPlaylists.max },
              maxPlaylistSize: { type: "integer", minimum: RANGES.maxPlaylistSize.min, maximum: RANGES.maxPlaylistSize.max },
            },
          },
          defaults: {
            type: "object",
            additionalProperties: false,
            properties: {
              idleLeaveSeconds: { type: "integer", minimum: RANGES.idleLeaveSeconds.min, maximum: RANGES.idleLeaveSeconds.max },
              defaultVolume: { type: "integer", minimum: RANGES.defaultVolume.min, maximum: RANGES.defaultVolume.max },
            },
          },
        },
      },
    },
  }, async (req, reply) => {
    if (!owner(req, reply)) return;
    const body = req.body ?? {};
    let next;
    try {
      next = deps.settings.setInstance(body);
    } catch (err) {
      if (err instanceof SettingsError) return reply.code(400).send({ error: "bad_request", message: msgs(req).web.badRequest });
      throw err;
    }
    // maxPlaylists and maxPlaylistSize live in the bot only; the music server has no use for them.
    if (body.limits && ["maxQueue", "maxTrackMinutes", "maxPlaylistTracks"].some((k) => k in body.limits!)) {
      await deps.music.setLimits(toMusicLimits(next.limits)).catch((err: unknown) => deps.log.warn({ err }, "could not push limits; they are sent again when the music server restarts"));
    }
    return next;
  });

  /** Stops playback and leaves voice in a guild, whatever its members think. */
  const forceStop = async (guildId: string) => {
    deps.autoplay?.suppress(guildId);
    await deps.music.stop(guildId).catch((err: unknown) => deps.log.debug({ err, guildId }, "admin stop: nothing to stop"));
    deps.saved.stopped(guildId);
    await deps.voice.leave(guildId).catch((err: unknown) => deps.log.warn({ err, guildId }, "admin stop: leave failed"));
    deps.hub.refreshGuild(guildId);
  };

  app.post<G>("/api/admin/guilds/:guildId/stop", { ...admin_, schema: { params: guildParam } }, async (req, reply) => {
    if (!owner(req, reply)) return;
    if (!deps.directory.guild(req.params.guildId)) return reply.code(404).send({ error: "not_found", message: msgs(req).web.notInGuild });
    await forceStop(req.params.guildId);
    return reply.code(204).send();
  });

  app.post<G>("/api/admin/guilds/:guildId/leave", { ...admin_, schema: { params: guildParam } }, async (req, reply) => {
    if (!owner(req, reply)) return;
    if (!deps.directory.guild(req.params.guildId)) return reply.code(404).send({ error: "not_found", message: msgs(req).web.notInGuild });
    await forceStop(req.params.guildId);
    await deps.directory.leaveGuild(req.params.guildId);
    return reply.code(204).send();
  });

  app.get<G & { Querystring: { q: string } }>("/api/g/:guildId/search", {
    config: { rateLimit: RATE.search },
    schema: { params: guildParam, querystring: { type: "object", required: ["q"], properties: { q: { type: "string", minLength: 1, maxLength: 200 } } } },
  }, async (req, reply) => {
    // Searching is read-only, so any member may search; adding a result needs control rights.
    if (!(await access(req, reply, req.params.guildId))) return;
    return (await deps.music.search(req.query.q.trim(), SEARCH_LIMIT)).map(toWebSearch);
  });

  await deps.registerStatic?.(app);
  return app;
}
