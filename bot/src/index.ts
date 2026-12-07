import { readFileSync } from "node:fs";
import { Client, Events, GatewayIntentBits } from "discord.js";
import type { FastifyInstance } from "fastify";
import { pino } from "pino";
import { Autoplay } from "./autoplay.js";
import { botVoiceChannel } from "./botVoice.js";
import { commandDefinitions, handleAutocomplete, handleButton, handleCommand } from "./commands.js";
import { ConfigError, loadConfig } from "./config.js";
import { Database } from "./database.js";
import { recordHistory } from "./history.js";
import { PlayCounter } from "./plays.js";
import { IdleLeave } from "./idleLeave.js";
import { createLrclibClient } from "./lyrics/lrclib.js";
import { LyricsService } from "./lyrics/service.js";
import { resolveLocale } from "./messages.js";
import { MusicClient } from "./musicClient.js";
import { NowPlaying } from "./nowPlaying.js";
import { type PlayOutcome, playForUser } from "./playFlow.js";
import { QUIZ_REQUESTER, type QuizEngine } from "./quiz/engine.js";
import { createQuiz } from "./quiz/runtime.js";
import { loadQuizSource } from "./quiz/sources.js";
import { Radio } from "./radio/radio.js";
import { loadStations, loadStationsIfPresent } from "./radio/stations.js";
import { SavedQueue } from "./savedQueue.js";
import { ServerSync } from "./serverSync.js";
import { Settings } from "./settings.js";
import { SettingsSync } from "./settingsSync.js";
import { createSpotifyClient } from "./spotify.js";
import { SpotifyCovers } from "./spotifyCovers.js";
import { ClearUndoStore } from "./undoStore.js";
import { VoiceHandoff, type RawPacket } from "./voiceHandoff.js";
import { type StationNames, toWebState } from "./web/adapter.js";
import { DiscordDirectory } from "./web/directory.js";
import { createDiscordOAuth } from "./web/discordOAuth.js";
import { GuildHub } from "./web/hub.js";
import { resolveListeners } from "./web/listeners.js";
import { buildWebServer } from "./web/server.js";
import { registerStatic } from "./web/static.js";
import type { WebRoomActivity } from "./web/types.js";
import { announceConsole, isJustJoined } from "./web/welcome.js";

const log = pino({ level: process.env.LOG_LEVEL ?? "info" });
const cfg = (() => {
  try {
    return loadConfig();
  } catch (e) {
    if (!(e instanceof ConfigError)) throw e;
    // A plain list, not a stack trace: this is for whoever is setting up the bot.
    console.error(`${e.message}\nCheck again with \`npm run check-config\` (Docker: \`docker compose run --rm bot check-config\`).`);
    process.exit(1);
  }
})();

const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates],
});
const db = new Database(cfg.databasePath);
const music = new MusicClient(cfg.musicAddr, cfg.musicAuthToken, cfg.protoPath, log);
const undo = new ClearUndoStore();
const settings = new Settings(db, cfg.instance);
const settingsSync = new SettingsSync(music, settings, log);
const stations = cfg.radioStations.required ? loadStations(cfg.radioStations.path) : loadStationsIfPresent(cfg.radioStations.path);
if (stations.length === 0) log.info("no radio stations file (see bot/stations.example.json): the radio is off");
const radio: Radio = new Radio({
  stations,
  store: db.radio,
  music,
  db,
  play: (req): Promise<PlayOutcome> =>
    playForUser(
      // Called only after the client is ready, when `voice`, `saved` and `hub` (declared below) are set.
      { music, voice, log, saved, autoplay, defaultVolume: (g) => settings.getGuild(g).defaultVolume },
      req,
    ),
  log,
  onChange: (guildId) => hub?.refreshGuild(guildId),
});
/** Station names for radio requesters in the web state, history and charts. */
const stationNames: StationNames = (id) => radio.station(id)?.name;
// A quiz game owns the player like the radio does: autoplay keeps out of both.
const autoplay: Autoplay = new Autoplay({ music, db, settings, log, radioOn: (g): boolean => radio.isOn(g) || (quiz?.isPlaying(g) ?? false), onSuppress: (g): void => radio.stop(g) });
// The playlist/album cap is an instance setting the owners can change while the bot runs.
const spotify = cfg.spotify ? createSpotifyClient({ ...cfg.spotify, maxTracks: () => settings.getInstance().limits.maxPlaylistTracks }) : undefined;
const botVersion = (() => {
  try {
    return (JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version?: string }).version ?? "";
  } catch {
    return "";
  }
})();
if (!spotify) log.info("Spotify links disabled (set SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET to enable)");
// Spotify playlists list no covers: the saved tracks get theirs in the background.
const spotifyCovers = spotify ? new SpotifyCovers(db, spotify, log) : undefined;
spotifyCovers?.start();
// Lyrics only matter to the web console, so there is nothing to fetch without it.
const lyrics =
  cfg.lyricsEnabled && cfg.web
    ? new LyricsService({
        client: createLrclibClient({ userAgent: `dcdj/${botVersion || "0"} (+https://github.com/CHENMENG-HAN/dcdj)` }),
        cache: db.lyrics,
        subtitles: { list: (url) => music.getSubtitles(url) },
        log,
      })
    : undefined;
if (cfg.web && !lyrics) log.info("lyrics disabled (LYRICS_ENABLED=false)");

let voice: VoiceHandoff;
/** Where the bot is in voice: Discord's cache, else the channel it joined itself. */
const botChannelOf = (guildId: string): string | null => {
  const guild = client.guilds.cache.get(guildId);
  return guild ? botVoiceChannel(guild, voice?.joinedChannel(guildId)) : null;
};
let nowPlaying: NowPlaying;
let idle: IdleLeave;
let saved: SavedQueue;
let quiz: QuizEngine | undefined;
let hub: GuildHub | undefined;
let webApp: FastifyInstance | undefined;
/** Only with the web console (it is also how playlists get shared). */
let directory: DiscordDirectory | undefined;

client.once(Events.ClientReady, async (c) => {
  log.info({ user: c.user.tag }, "discord ready");

  voice = new VoiceHandoff(
    c.user.id,
    music,
    (guildId, channelId) => {
      // Gateway op 4: update this bot's voice state. Discord replies with the voice events.
      c.guilds.cache.get(guildId)?.shard.send({
        op: 4,
        d: { guild_id: guildId, channel_id: channelId, self_mute: false, self_deaf: true },
      });
    },
    log,
  );
  nowPlaying = new NowPlaying(client, log);
  saved = new SavedQueue({
    db,
    music,
    voice,
    botChannelId: botChannelOf,
    humansIn: (guildId, channelId) => {
      const ch = c.guilds.cache.get(guildId)?.channels.cache.get(channelId);
      return ch?.isVoiceBased() ? ch.members.filter((m) => !m.user.bot).size : 0;
    },
    onChange: (guildId) => hub?.refreshGuild(guildId),
    defaultVolume: (guildId) => settings.getGuild(guildId).defaultVolume,
    log,
  });
  saved.start();

  const humansIn = (guildId: string, channelId: string): number => {
    const ch = c.guilds.cache.get(guildId)?.channels.cache.get(channelId);
    return ch?.isVoiceBased() ? ch.members.filter((m) => !m.user.bot).size : 0;
  };
  quiz = createQuiz({
    music,
    saved,
    radio,
    stats: db.quiz,
    lyrics,
    spotify,
    announcer: nowPlaying,
    botChannelOf,
    userChannelOf: (guildId, userId) => c.guilds.cache.get(guildId)?.voiceStates.cache.get(userId)?.channelId ?? null,
    humansIn,
    locale: (guildId) => resolveLocale(c.guilds.cache.get(guildId)?.preferredLocale),
    webUrl: cfg.web ? (guildId) => `${cfg.web!.publicUrl}/g/${guildId}/quiz` : undefined,
    notEnough: (guildId, questionType) => hub?.notify(guildId, { kind: "quizNotEnough", questionType }),
    onState: (guildId, state) => {
      hub?.quiz(guildId, state);
      // An open game keeps the bot in voice (the lobby plays nothing); once it is gone, an idle bot
      // (say, one a lobby brought into voice) leaves as usual.
      if (state) idle.cancel(guildId, "idle");
      else if (botChannelOf(guildId)) {
        void music
          .getQueue(guildId)
          .catch(() => null)
          .then((q) => {
            if (!q?.current && !quiz?.has(guildId)) idle.start(guildId, "idle");
          });
      }
    },
    log,
  });

  idle = new IdleLeave(async (guildId, reason) => {
    log.info({ guildId, reason }, "leaving voice channel");
    radio.stop(guildId);
    await quiz?.end(guildId, "left");
    // Nobody listening: keep what was playing so /resume (or the web console) can bring it back.
    const kept = reason === "alone" && (await saved.suspend(guildId));
    await nowPlaying.notify(guildId, (m) => (reason === "idle" ? m.leftIdle : kept ? m.leftAloneSaved : m.leftAlone));
    await voice.leave(guildId).catch((err) => log.warn({ err, guildId }, "leave failed"));
    hub?.clearActivities(guildId);
    hub?.refreshGuild(guildId);
  }, (guildId) => settings.getGuild(guildId).idleLeaveSeconds * 1000);

  const sync = new ServerSync(
    music,
    voice,
    nowPlaying,
    () => [...c.guilds.cache.keys()].filter((g) => botChannelOf(g)),
    log,
    saved,
    // The music server keeps limits and loudnorm in memory: send them to every new process.
    () => settingsSync.pushAll(),
  );

  if (cfg.commandScope === "guild") {
    await c.application.commands.set(commandDefinitions, cfg.devGuildId!);
    log.info({ guild: cfg.devGuildId }, "registered guild commands");
  } else {
    await c.application.commands.set(commandDefinitions);
    log.info("registered global commands");
  }

  // The web console shares this process, so it reuses the gRPC client, voice handoff and Discord cache.
  if (cfg.web) {
    const web = cfg.web;
    const dir = new DiscordDirectory(client, Date.now, (guildId) => voice.joinedChannel(guildId));
    directory = dir;
    const buildListeners = (guildId: string, webUserIds: ReadonlySet<string>) =>
      resolveListeners(guildId, dir, settings, webUserIds, resolveLocale(c.guilds.cache.get(guildId)?.preferredLocale));
    hub = new GuildHub(
      music,
      (guildId, snap) =>
        toWebState(
          guildId,
          snap,
          dir,
          resolveLocale(c.guilds.cache.get(guildId)?.preferredLocale),
          saved.resumableInfo(guildId),
          settings.getGuild(guildId).autoplay,
          [],
          radio.stationOf(guildId)?.id ?? null,
          stationNames,
        ),
      log,
      undefined,
      buildListeners,
      (guildId) => dir.botChannelName(guildId),
    );
    hub.start();
    try {
      webApp = await buildWebServer({
        publicUrl: web.publicUrl,
        trustProxy: web.trustProxy,
        sessionSecret: web.sessionSecret,
        oauth: createDiscordOAuth({
          clientId: web.clientId ?? c.application.id,
          clientSecret: web.clientSecret,
          redirectUri: `${web.publicUrl}/auth/callback`,
        }),
        music,
        voice,
        directory: dir,
        hub,
        log,
        undo,
        db,
        saved,
        settings,
        ownerIds: cfg.ownerIds,
        autoplay,
        radio,
        quiz: {
          engine: quiz,
          loadSource: (spec, ctx) =>
            loadQuizSource(
              { db, directory: dir, stations: () => stations, music, spotify },
              spec,
              ctx,
            ),
          stats: db.quiz,
        },
        info: { botVersion, commandScope: cfg.commandScope },
        spotify,
        lyrics,
        registerStatic: async (app) => {
          if (!(await registerStatic(app, web.staticDir))) log.warn({ dir: web.staticDir }, "no built frontend found; serving the API only");
        },
      });
      await webApp.listen({ host: web.host, port: web.port });
      log.info({ host: web.host, port: web.port, publicUrl: web.publicUrl }, "web console listening");
    } catch (err) {
      // A port clash must not take the music bot down with it.
      log.error({ err }, "web console failed to start; continuing without it");
      hub.stop();
      hub = undefined;
    }
  } else {
    log.info("web console disabled (set DISCORD_CLIENT_SECRET and SESSION_SECRET to enable)");
  }

  /** The url playing in each guild, as far as the music events say; lets a lyrics prefetch notice its track was skipped. */
  const plays = new PlayCounter(db, log);
  const playingUrl = new Map<string, string>();
  const refreshViewers = () => {
    void sync.run();
    hub?.resyncAll();
    radio.startBackground(); // pools and warm-ups need the music server
  };
  music.subscribe(
    (e) => {
      log.info({ event: e }, "music event");
      // Between quiz rounds the queue can run dry for a moment: that is not idling.
      if (e.queueEmpty && !quiz?.isPlaying(e.guildId)) idle.start(e.guildId, "idle");
      else if (e.trackStarted) idle.cancel(e.guildId, "idle");
      // Quiz rounds are not plays: no history, charts, lyrics or Now Playing (their titles are the answers).
      const quizRound = (e.trackStarted ?? e.trackEnded ?? e.trackError)?.track.requestedBy === QUIZ_REQUESTER;
      quiz?.onEvent(e);
      if (!quizRound) {
        recordHistory(db, e, log);
        plays.handle(e);
      }
      // Background lookup so the lyrics are ready by the time somebody opens the tab; it gives up once the track is gone.
      if (e.trackStarted && !quizRound) {
        const { guildId } = e;
        const { url } = e.trackStarted.track;
        playingUrl.set(guildId, url);
        lyrics?.prefetch(e.trackStarted.track, () => playingUrl.get(guildId) === url);
      } else if (e.trackEnded && playingUrl.get(e.guildId) === e.trackEnded.track.url) playingUrl.delete(e.guildId);
      if (e.queueEmpty) playingUrl.delete(e.guildId);
      autoplay.onEvent(e);
      radio.onEvent(e);
      if (!quizRound) {
        saved.onEvent(e);
        void nowPlaying.onEvent(e);
      }
      hub?.onMusicEvent(e);
    },
    {
      onConnected: refreshViewers,
      onGap: refreshViewers,
    },
  );
});

client.on(Events.Raw, (packet: RawPacket) => voice?.handleRaw(packet));

// Start/stop the "alone in the channel" timer whenever anyone joins or leaves voice.
client.on(Events.VoiceStateUpdate, (oldState, state) => {
  // Anyone joining or leaving voice can change who may control playback from the web.
  hub?.pokeAccess(state.guild.id);
  // The bot itself left voice (kicked, channel deleted): nothing to resume later.
  if (state.id === client.user?.id && !state.channelId && !voice?.isJoining(state.guild.id)) {
    saved?.botLeft(state.guild.id);
    radio.stop(state.guild.id);
    void quiz?.end(state.guild.id, "bot_left");
    hub?.clearActivities(state.guild.id);
  }
  if (state.id !== client.user?.id && !state.member?.user.bot) {
    const botCh = botChannelOf(state.guild.id);
    if (botCh) {
      const joined = oldState.channelId !== botCh && state.channelId === botCh;
      const left = oldState.channelId === botCh && state.channelId !== botCh;
      if (joined || left) {
        const avatarUrl = state.member?.displayAvatarURL({ size: 64 });
        hub?.emitActivity(state.guild.id, {
          kind: joined ? "join" : "leave",
          actor: {
            id: state.id,
            name: state.member?.displayName ?? state.id,
            ...(avatarUrl ? { avatarUrl } : {}),
          },
        });
      }
    }
  }
  if (!idle) return;
  const channelId = botChannelOf(state.guild.id);
  const channel = channelId ? state.guild.channels.cache.get(channelId) : undefined;
  if (!channel?.isVoiceBased()) {
    idle.cancelAll(state.guild.id);
    return;
  }
  const humans = channel.members.filter((m) => !m.user.bot).size;
  if (humans === 0) idle.start(state.guild.id, "alone");
  else idle.cancel(state.guild.id, "alone");
  // Nobody left to play: the game ends (what was playing stays resumable); otherwise the host may change.
  if (humans === 0) void quiz?.end(state.guild.id, "alone");
  else quiz?.voiceChanged(state.guild.id);
});

// Hand a new server its console link. Existing servers also fire this on every restart, so only
// act when the bot has just been added.
client.on(Events.GuildCreate, (guild) => {
  if (cfg.web && hub && isJustJoined(guild.joinedTimestamp)) {
    void announceConsole(guild, cfg.web.publicUrl, log);
  }
});

client.on(Events.InteractionCreate, (i) => {
  const ctx = {
    music,
    voice,
    nowPlaying,
    log,
    undo,
    saved,
    spotify,
    settings,
    autoplay,
    webUrl: hub ? cfg.web?.publicUrl : undefined,
    playlists: db.playlists,
    favorites: db.favorites,
    directory,
    onActivity: (guildId: string, activity: Omit<WebRoomActivity, "id" | "at">) => hub?.emitActivity(guildId, activity),
    quizPlaying: (guildId: string) => quiz?.isPlaying(guildId) ?? false,
  };
  if (i.isChatInputCommand()) void handleCommand(ctx, i);
  else if (i.isButton()) void handleButton(ctx, i);
  else if (i.isAutocomplete()) void handleAutocomplete(ctx, i);
});

const shutdown = () => {
  log.info("shutting down");
  hub?.stop();
  saved?.stop();
  radio.stopBackground();
  spotifyCovers?.stop();
  music.close();
  void Promise.allSettled([webApp?.close(), client.destroy()]).finally(() => {
    db.close();
    process.exit(0);
  });
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

await client.login(cfg.discordToken);
