import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  type AutocompleteInteraction,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type Guild,
  type GuildMember,
  SlashCommandBuilder,
} from "discord.js";
import type { Logger } from "pino";
import { botVoiceChannel } from "./botVoice.js";
import { djFactsFromMember, djRestricted, isDj, ownsTrack } from "./dj.js";
import { userMessage } from "./errors.js";
import type { FavoritesStore } from "./favorites.js";
import { formatDuration, type Locale, type Messages, messages, requesterLabel, resolveLocale } from "./messages.js";
import type { LoopMode, MusicApi } from "./musicClient.js";
import { NP_PREFIX, type NpAction, type NowPlaying, nextLoopMode, renderEmbed } from "./nowPlaying.js";
import { playForUser } from "./playFlow.js";
import { type PlaylistStore, shuffleInPlace } from "./playlists.js";
import { parseSharedFavoriteId, playableFavoriteIn, playableIn, sharedFavoriteId, visibleShared, visibleSharedFavorites } from "./sharedPlaylists.js";
import type { GuildDirectory } from "./web/directory.js";
import type { WebMember, WebRoomActivity } from "./web/types.js";
import type { SavedQueue } from "./savedQueue.js";
import type { Settings } from "./settings.js";
import type { SpotifyClient } from "./spotify.js";
import { parseTimestamp } from "./time.js";
import { ClearUndoStore, restoreCleared, UNDO_TTL_MS } from "./undoStore.js";
import { consoleUrl } from "./web/welcome.js";
import type { VoiceHandoff } from "./voiceHandoff.js";

export interface Ctx {
  music: MusicApi;
  voice: VoiceHandoff;
  nowPlaying: NowPlaying;
  log: Logger;
  /** Last cleared queue per guild, shared with the web console. */
  undo: ClearUndoStore;
  /** Saved (resumable) queue; undefined in tests that do not need it. */
  saved?: SavedQueue;
  /** Undefined when Spotify links are not configured. */
  spotify?: SpotifyClient;
  /** Guild settings (DJ restriction, default volume); undefined in tests that do not need them. */
  settings?: Pick<Settings, "getGuild">;
  /** Autoplay bookkeeping: stop and clear suppress it, adding tracks lifts that. */
  autoplay?: { suppress(guildId: string): void; userAdded(guildId: string): void };
  /** Public origin of the web console; undefined when the console is disabled. */
  webUrl?: string;
  /** The user's playlists (`/playlist play`); undefined in tests that do not need them. */
  playlists?: Pick<PlaylistStore, "get" | "list" | "tracks" | "listShared" | "getShared" | "sharedTracks">;
  /** The user's liked songs (`/playlist play`); undefined in tests that do not need them. */
  favorites?: Pick<FavoritesStore, "count" | "list" | "listShared" | "getShared">;
  /** Owner membership of shared playlists; without it only the user's own playlists are offered. */
  directory?: Pick<GuildDirectory, "recentMember">;
  /** Emits a room activity event for the web console (when enabled). */
  onActivity?: (guildId: string, activity: Omit<WebRoomActivity, "id" | "at">) => void;
  /** A music quiz game plays in the guild: playback commands wait until it ends. */
  quizPlaying?: (guildId: string) => boolean;
}

/** Commands that stay open during a quiz game (they neither change playback nor show the songs). */
const QUIZ_OPEN_COMMANDS = new Set(["web"]);

/** Stands in when the console's directory is not wired (tests): nobody counts as a member, so only own playlists play. */
const NO_DIRECTORY: Pick<GuildDirectory, "recentMember"> = { recentMember: async () => null };

const QUEUE_PAGE = 10;
/** Custom id of the Undo button under a `/clear` reply; followed by the undo token. */
export const CLEAR_UNDO_PREFIX = "clear:undo:";

/** A command with no options: English base description plus the zh-TW localization. */
function simple(name: "skip" | "previous" | "stop" | "pause" | "resume" | "web" | "queue" | "nowplaying" | "shuffle" | "clear") {
  return new SlashCommandBuilder()
    .setName(name)
    .setDescription(en.commands[name].description)
    .setDescriptionLocalizations({ [ZH]: zh.commands[name].description });
}

const en = messages("en");
const zh = messages("zh-TW");
const ZH = "zh-TW" as const;

export const commandDefinitions = [
  new SlashCommandBuilder()
    .setName("play")
    .setDescription(en.commands.play.description)
    .setDescriptionLocalizations({ [ZH]: zh.commands.play.description })
    .addStringOption((o) =>
      o
        .setName("query")
        .setDescription(en.commands.play.query)
        .setDescriptionLocalizations({ [ZH]: zh.commands.play.query })
        .setRequired(true),
    )
    .addBooleanOption((o) =>
      o
        .setName("next")
        .setDescription(en.commands.play.next)
        .setDescriptionLocalizations({ [ZH]: zh.commands.play.next })
        .setRequired(false),
    ),
  simple("skip"),
  simple("previous"),
  simple("stop"),
  simple("pause"),
  simple("resume"),
  simple("web"),
  simple("queue"),
  simple("nowplaying"),
  new SlashCommandBuilder()
    .setName("loop")
    .setDescription(en.commands.loop.description)
    .setDescriptionLocalizations({ [ZH]: zh.commands.loop.description })
    .addStringOption((o) =>
      o
        .setName("mode")
        .setDescription(en.commands.loop.mode)
        .setDescriptionLocalizations({ [ZH]: zh.commands.loop.mode })
        .setRequired(true)
        .addChoices(
          ...(["LOOP_OFF", "LOOP_TRACK", "LOOP_QUEUE"] as const).map((value) => ({
            name: en.loopLabel[value],
            name_localizations: { [ZH]: zh.loopLabel[value] },
            value,
          })),
        ),
    ),
  simple("shuffle"),
  simple("clear"),
  new SlashCommandBuilder()
    .setName("remove")
    .setDescription(en.commands.remove.description)
    .setDescriptionLocalizations({ [ZH]: zh.commands.remove.description })
    .addIntegerOption((o) =>
      o
        .setName("position")
        .setDescription(en.commands.remove.position)
        .setDescriptionLocalizations({ [ZH]: zh.commands.remove.position })
        .setMinValue(1)
        .setRequired(true),
    ),
  new SlashCommandBuilder()
    .setName("seek")
    .setDescription(en.commands.seek.description)
    .setDescriptionLocalizations({ [ZH]: zh.commands.seek.description })
    .addStringOption((o) =>
      o
        .setName("time")
        .setDescription(en.commands.seek.time)
        .setDescriptionLocalizations({ [ZH]: zh.commands.seek.time })
        .setRequired(true),
    ),
  new SlashCommandBuilder()
    .setName("playlist")
    .setDescription(en.commands.playlist.description)
    .setDescriptionLocalizations({ [ZH]: zh.commands.playlist.description })
    .addSubcommand((sub) =>
      sub
        .setName("play")
        .setDescription(en.commands.playlist.play.description)
        .setDescriptionLocalizations({ [ZH]: zh.commands.playlist.play.description })
        .addStringOption((o) =>
          o
            .setName("name")
            .setDescription(en.commands.playlist.play.name)
            .setDescriptionLocalizations({ [ZH]: zh.commands.playlist.play.name })
            .setAutocomplete(true)
            .setRequired(true),
        )
        .addBooleanOption((o) =>
          o
            .setName("shuffle")
            .setDescription(en.commands.playlist.play.shuffle)
            .setDescriptionLocalizations({ [ZH]: zh.commands.playlist.play.shuffle })
            .setRequired(false),
        )
        .addBooleanOption((o) =>
          o
            .setName("next")
            .setDescription(en.commands.playlist.play.next)
            .setDescriptionLocalizations({ [ZH]: zh.commands.playlist.play.next })
            .setRequired(false),
        ),
    ),
].map((c) => c.setContexts(0).toJSON());

/** The invoking user's locale and its dictionary. */
interface L {
  locale: Locale;
  m: Messages;
}

/** A reply with components; `expireAfterMs` removes them again if nobody used them. */
interface ReplyWithComponents {
  content: string;
  components: ActionRowBuilder<ButtonBuilder>[];
  expireAfterMs?: number;
}

type HandlerOutput = string | { embeds: unknown[] } | ReplyWithComponents;
type Handler = (ctx: Ctx, i: ChatInputCommandInteraction<"cached">, l: L) => Promise<HandlerOutput>;

/**
 * Voice channel the bot is in: Discord's cache, else the channel it last joined itself (so a stale
 * cache cannot lock everyone out of the controls). Shared with the web console's access check.
 */
function botChannelId(ctx: Ctx, guild: Guild, guildId: string = guild.id): string | null {
  return botVoiceChannel(guild, ctx.voice.joinedChannel?.(guildId));
}

/** Control actions require the user to be in the same channel as the bot. */
function checkSameChannel(ctx: Ctx, guild: Guild, guildId: string, member: GuildMember, msg: Messages): string | null {
  const mine = member.voice.channelId;
  if (!mine) return msg.needVoiceChannel;
  const bot = botChannelId(ctx, guild, guildId);
  if (!bot) return msg.notPlaying;
  return bot === mine ? null : msg.needSameChannel;
}

const sameChannel = (ctx: Ctx, i: ChatInputCommandInteraction<"cached">, l: L) => checkSameChannel(ctx, i.guild, i.guildId, i.member, l.m);

/** The music server still holds a connection, a current track or queued tracks for this guild. */
async function serverHoldsGuild(ctx: Ctx, guildId: string): Promise<boolean> {
  try {
    const g = (await ctx.music.getState()).guilds.find((x) => x.guildId === guildId);
    if (g) return g.connected || !!g.snapshot.current || g.snapshot.upcoming.length > 0;
  } catch {
    // fall through to the queue
  }
  try {
    const q = await ctx.music.getQueue(guildId);
    return !!q.current || q.upcoming.length > 0;
  } catch {
    return false;
  }
}

/**
 * The "DJ required" message when the guild restricts playback control and `member` may not do
 * this; null when allowed. `requester` names who asked for the track the action targets: a non-DJ
 * may act on their own tracks and on those autoplay added (an undefined answer means there is no
 * such track, which the action reports by itself).
 */
async function djDenied(ctx: Ctx, guild: Guild, member: GuildMember, m: Messages, requester?: () => Promise<string | undefined>): Promise<string | null> {
  const settings = ctx.settings?.getGuild(guild.id);
  if (!settings || !djRestricted(settings)) return null;
  if (isDj(djFactsFromMember(settings, member, botChannelId(ctx, guild)))) return null;
  if (requester) {
    const by = await requester();
    if (by === undefined || ownsTrack(member.id, by)) return null;
  }
  return m.djRequired;
}

/** Who requested the track that is playing now. */
const currentRequester = (ctx: Ctx, guildId: string) => async () => (await ctx.music.getQueue(guildId)).current?.requestedBy;

function interactionActor(i: {
  user?: { id?: string; username?: string; displayAvatarURL?: (opts?: { size?: number }) => string };
  member: { id?: string; displayName?: string; nickname?: string | null; displayAvatarURL?: (opts?: { size?: number }) => string };
}): WebMember {
  const id = i.user?.id ?? i.member.id ?? "";
  const name = i.member.displayName ?? i.member.nickname ?? i.user?.username ?? id;
  const avatarUrl = i.member.displayAvatarURL?.({ size: 64 }) ?? i.user?.displayAvatarURL?.({ size: 64 });
  return { id, name, ...(avatarUrl ? { avatarUrl } : {}) };
}

const handlers: Record<string, Handler> = {
  async play(ctx, i, l) {
    const channelId = i.member.voice.channelId;
    if (!channelId) return l.m.needVoiceChannel;
    const bot = botChannelId(ctx, i.guild, i.guildId);
    if (bot && bot !== channelId) return l.m.needSameChannel;

    const next = i.options.getBoolean("next");
    if (next) {
      const denied = await djDenied(ctx, i.guild, i.member, l.m);
      if (denied) return denied;
    }
    const query = i.options.getString("query", true);
    const guildId = i.guildId;
    ctx.nowPlaying.setChannel(guildId, i.channelId);

    const outcome = await playForUser(
      { music: ctx.music, voice: ctx.voice, log: ctx.log, spotify: ctx.spotify, saved: ctx.saved, autoplay: ctx.autoplay, defaultVolume: ctx.settings && ((g) => ctx.settings!.getGuild(g).defaultVolume) },
      { guildId, userId: i.user.id, userChannelId: channelId, botChannelId: bot, query, placement: next ? "PLACEMENT_NEXT" : "PLACEMENT_END" },
    );
    if (!outcome.ok) return outcome.reason === "spotify-disabled" ? l.m.spotifyDisabled : l.m.joinFailed;
    const result = outcome.result;
    const title = result.playlistTitle || result.track?.title;
    ctx.onActivity?.(guildId, {
      kind: "play",
      actor: interactionActor(i),
      placement: next ? "next" : "end",
      ...(title ? { title } : {}),
      ...(result.added > 1 ? { count: result.added } : {}),
    });
    if (result.added > 1 || result.playlistTitle) {
      return l.m.playlistAdded(result.playlistTitle, result.added, result.skipped, result.track, result.position === 0);
    }
    return result.position === 0 ? l.m.nowPlaying(result.track) : l.m.queued(result.track, result.position);
  },

  async playlist(ctx, i, l) {
    const channelId = i.member.voice.channelId;
    if (!channelId) return l.m.needVoiceChannel;
    const bot = botChannelId(ctx, i.guild, i.guildId);
    if (bot && bot !== channelId) return l.m.needSameChannel;

    const next = i.options.getBoolean("next");
    if (next) {
      const denied = await djDenied(ctx, i.guild, i.member, l.m);
      if (denied) return denied;
    }
    // The value is a playlist id (or "favorites" / "fav:<ownerId>") picked from the autocomplete; typed text that was never picked is not one.
    const raw = i.options.getString("name", true).trim();
    const sharedFavOwner = parseSharedFavoriteId(raw);
    let title: string;
    let rows: readonly { title: string; url: string; durationMs: number; thumbnailUrl: string; searchQuery: string }[];
    if (raw === "favorites") {
      if (!ctx.favorites) return l.m.playlistNotFound;
      rows = ctx.favorites.list(i.user.id);
      if (rows.length === 0) return l.m.favoritesEmpty;
      title = l.m.favoritesName;
    } else if (sharedFavOwner !== null) {
      const found = ctx.favorites ? await playableFavoriteIn(ctx.favorites, ctx.directory ?? NO_DIRECTORY, i.guildId, i.user.id, sharedFavOwner) : null;
      if (!found) return l.m.playlistNotFound;
      if (found.tracks.length === 0) return found.own ? l.m.favoritesEmpty : l.m.playlistEmpty;
      title = found.own ? l.m.favoritesName : l.m.sharedFavoritesName(found.owner!.name);
      rows = found.tracks;
    } else {
      // Their own, or one shared to this server by a member.
      const found = ctx.playlists && /^\d{1,15}$/.test(raw) ? await playableIn(ctx.playlists, ctx.directory ?? NO_DIRECTORY, i.guildId, i.user.id, Number(raw)) : null;
      if (!found) return l.m.playlistNotFound;
      if (found.tracks.length === 0) return l.m.playlistEmpty;
      title = found.playlist.name;
      rows = found.tracks;
    }
    const tracks = rows.map((t) => ({ id: "", title: t.title, url: t.url, durationMs: t.durationMs, requestedBy: i.user.id, thumbnailUrl: t.thumbnailUrl, searchQuery: t.searchQuery }));
    if (i.options.getBoolean("shuffle")) shuffleInPlace(tracks);

    const guildId = i.guildId;
    ctx.nowPlaying.setChannel(guildId, i.channelId);
    const outcome = await playForUser(
      { music: ctx.music, voice: ctx.voice, log: ctx.log, spotify: ctx.spotify, saved: ctx.saved, autoplay: ctx.autoplay, defaultVolume: ctx.settings && ((g) => ctx.settings!.getGuild(g).defaultVolume) },
      { guildId, userId: i.user.id, userChannelId: channelId, botChannelId: bot, tracks, playlistTitle: title, placement: next ? "PLACEMENT_NEXT" : "PLACEMENT_END" },
    );
    if (!outcome.ok) return l.m.joinFailed;
    const r = outcome.result;
    const activityTitle = r.playlistTitle || r.track?.title;
    ctx.onActivity?.(guildId, {
      kind: "play",
      actor: interactionActor(i),
      placement: next ? "next" : "end",
      ...(activityTitle ? { title: activityTitle } : {}),
      ...(r.added > 1 ? { count: r.added } : {}),
    });
    return l.m.playlistAdded(title, r.added, r.skipped, r.track, r.position === 0);
  },

  async skip(ctx, i, l) {
    const err = sameChannel(ctx, i, l);
    if (err) return err;
    const denied = await djDenied(ctx, i.guild, i.member, l.m, currentRequester(ctx, i.guildId));
    if (denied) return denied;
    const { skipped } = await ctx.music.skip(i.guildId);
    if (skipped) {
      ctx.onActivity?.(i.guildId, {
        kind: "skip",
        actor: interactionActor(i),
        ...(skipped.title ? { title: skipped.title } : {}),
      });
    }
    return skipped ? l.m.skipped(skipped) : l.m.notPlaying;
  },

  async previous(ctx, i, l) {
    const err = sameChannel(ctx, i, l);
    if (err) return err;
    const { track, restarted } = await ctx.music.previous(i.guildId);
    if (!track) return l.m.notPlaying;
    ctx.onActivity?.(i.guildId, {
      kind: "previous",
      actor: interactionActor(i),
      restarted: !!restarted,
    });
    return restarted ? l.m.restartedTrack(track) : l.m.previousTrack(track);
  },

  async stop(ctx, i, l) {
    // Recovery path: the bot's channel is unknown to both Discord's cache and our own record, but
    // the music server still holds the guild. A member in voice may then still clear it.
    let stuck = false;
    if (i.member.voice.channelId && !botChannelId(ctx, i.guild, i.guildId)) stuck = await serverHoldsGuild(ctx, i.guildId);
    if (!stuck) {
      const err = sameChannel(ctx, i, l);
      if (err) return err;
    }
    const denied = await djDenied(ctx, i.guild, i.member, l.m);
    if (denied) return denied;
    ctx.autoplay?.suppress(i.guildId);
    await ctx.music.stop(i.guildId);
    if (stuck) await ctx.voice.leave(i.guildId).catch((err) => ctx.log.warn({ err, guildId: i.guildId }, "stop recovery: leave failed"));
    ctx.saved?.stopped(i.guildId);
    return l.m.stopped;
  },

  async pause(ctx, i, l) {
    const err = sameChannel(ctx, i, l);
    if (err) return err;
    await ctx.music.pause(i.guildId);
    return l.m.paused;
  },

  async resume(ctx, i, l) {
    // An idle bot with a saved queue: join the user's channel and restore it.
    if (ctx.saved?.resumableInfo(i.guildId)) {
      const channelId = i.member.voice.channelId;
      if (!channelId) return l.m.needVoiceChannel;
      const bot = botChannelId(ctx, i.guild, i.guildId);
      if (bot && bot !== channelId) return l.m.needSameChannel;
      const denied = await djDenied(ctx, i.guild, i.member, l.m);
      if (denied) return denied;
      ctx.nowPlaying.setChannel(i.guildId, i.channelId);
      const r = await ctx.saved.restore(i.guildId, channelId, bot);
      if (r.ok) {
        ctx.autoplay?.userAdded(i.guildId);
        return l.m.restoredQueue(r.restored);
      }
      if (r.reason === "join-failed") return l.m.joinFailed;
      // nothing_saved: it vanished meanwhile; fall through to the normal resume
    }
    const err = sameChannel(ctx, i, l);
    if (err) return err;
    await ctx.music.resume(i.guildId);
    return l.m.resumed;
  },

  async loop(ctx, i, l) {
    const err = sameChannel(ctx, i, l);
    if (err) return err;
    const denied = await djDenied(ctx, i.guild, i.member, l.m);
    if (denied) return denied;
    const mode = i.options.getString("mode", true) as LoopMode;
    await ctx.music.setLoop(i.guildId, mode);
    return l.m.loopSet(l.m.loopLabel[mode]);
  },

  async shuffle(ctx, i, l) {
    const err = sameChannel(ctx, i, l);
    if (err) return err;
    const denied = await djDenied(ctx, i.guild, i.member, l.m);
    if (denied) return denied;
    await ctx.music.shuffle(i.guildId);
    return l.m.shuffled;
  },

  async clear(ctx, i, l) {
    const err = sameChannel(ctx, i, l);
    if (err) return err;
    const denied = await djDenied(ctx, i.guild, i.member, l.m);
    if (denied) return denied;
    ctx.autoplay?.suppress(i.guildId); // before the call: its event must not trigger autoplay
    const { cleared } = await ctx.music.clearQueue(i.guildId);
    if (cleared.length === 0) return l.m.clearNothing;
    const token = ctx.undo.save(i.guildId, cleared);
    const undo = new ButtonBuilder().setCustomId(CLEAR_UNDO_PREFIX + token).setLabel(`↩ ${l.m.undo}`).setStyle(ButtonStyle.Secondary);
    return { content: l.m.cleared(cleared.length), components: [new ActionRowBuilder<ButtonBuilder>().addComponents(undo)], expireAfterMs: UNDO_TTL_MS };
  },

  async remove(ctx, i, l) {
    const err = sameChannel(ctx, i, l);
    if (err) return err;
    const position = i.options.getInteger("position", true);
    const denied = await djDenied(ctx, i.guild, i.member, l.m, async () => (await ctx.music.getQueue(i.guildId)).upcoming[position - 1]?.requestedBy);
    if (denied) return denied;
    const { removed } = await ctx.music.removeTrack(i.guildId, position);
    return removed ? l.m.removed(removed) : l.m.errors.noSuchPosition;
  },

  async seek(ctx, i, l) {
    const err = sameChannel(ctx, i, l);
    if (err) return err;
    const denied = await djDenied(ctx, i.guild, i.member, l.m);
    if (denied) return denied;
    const ms = parseTimestamp(i.options.getString("time", true));
    if (ms === null) return l.m.badTimestamp;
    await ctx.music.seek(i.guildId, ms);
    return l.m.seeked(ms);
  },

  async web(ctx, i, l) {
    return ctx.webUrl ? l.m.webLink(consoleUrl(ctx.webUrl, i.guildId)) : l.m.webDisabled;
  },

  async queue(ctx, i, l) {
    const q = await ctx.music.getQueue(i.guildId);
    if (!q.current && q.upcoming.length === 0) return l.m.queueEmpty;
    const lines: string[] = [];
    if (q.current) {
      lines.push(l.m.queueNowPlaying(q.current.title, formatDuration(q.current.durationMs, l.locale)));
    }
    q.upcoming.slice(0, QUEUE_PAGE).forEach((t, idx) => {
      lines.push(l.m.queueItem(idx + 1, t.title, formatDuration(t.durationMs, l.locale), requesterLabel(l.m, t.requestedBy)));
    });
    if (q.upcoming.length > QUEUE_PAGE) lines.push(l.m.queueMore(q.upcoming.length - QUEUE_PAGE));
    lines.push(`\n循環：${l.m.loopLabel[q.loopMode]}  音量：${q.volume}%`);
    return lines.join("\n");
  },

  async nowplaying(ctx, i, l) {
    const q = await ctx.music.getQueue(i.guildId);
    if (!q.current) return l.m.notPlaying;
    return { embeds: [renderEmbed(q.current, q, l.locale, q.positionMs)] };
  },
};

export async function handleCommand(ctx: Ctx, i: ChatInputCommandInteraction): Promise<void> {
  const locale = resolveLocale(i.locale);
  const m = messages(locale);
  if (!i.inCachedGuild()) {
    await i.reply({ content: m.guildOnly, ephemeral: true });
    return;
  }
  const handler = handlers[i.commandName];
  if (!handler) return;
  if (ctx.quizPlaying?.(i.guildId) && !QUIZ_OPEN_COMMANDS.has(i.commandName)) {
    await i.reply({ content: m.quiz.active, ephemeral: true });
    return;
  }

  // yt-dlp resolution can exceed Discord's 3s interaction window.
  // The console link is posted for everyone in the channel. Only the "console is disabled" notice
  // stays private, since it is useless to anyone but the person who asked.
  await i.deferReply({ ephemeral: i.commandName === "web" && !ctx.webUrl });
  try {
    const out = await handler(ctx, i, { locale, m });
    await i.editReply(typeof out === "string" ? out : (out as Parameters<typeof i.editReply>[0]));
    if (typeof out === "object" && "expireAfterMs" in out && out.expireAfterMs) {
      // Take the Undo button away once it can no longer work (content stays as it is).
      setTimeout(() => void i.editReply({ components: [] }).catch(() => undefined), out.expireAfterMs).unref?.();
    }
  } catch (e) {
    ctx.log.error({ err: e, command: i.commandName, guildId: i.guildId }, "command failed");
    await i.editReply(userMessage(e, locale)).catch(() => undefined);
  }
}

/** Discord's limit for the visible text of one autocomplete choice. */
const CHOICE_MAX = 100;

/** Shortens the name so the whole label fits Discord's limit. */
function fitChoice(name: string, label: (name: string) => string): string {
  const full = label(name);
  if (full.length <= CHOICE_MAX) return full;
  return label(`${name.slice(0, Math.max(1, CHOICE_MAX - (full.length - name.length) - 1))}…`);
}

/** `/playlist play name:` suggestions: the user's own playlists, then other members' playlists shared to this server. */
export async function handleAutocomplete(ctx: Ctx, i: AutocompleteInteraction): Promise<void> {
  if (i.commandName !== "playlist") return;
  const m = messages(resolveLocale(i.locale));
  try {
    const typed = i.options.getFocused().trim().toLowerCase();
    const matches = (name: string) => name.toLowerCase().includes(typed);
    const choices: { name: string; value: string }[] = [];
    const favCount = ctx.favorites?.count(i.user.id) ?? 0;
    if (
      favCount > 0 &&
      (typed === "" || m.favoritesName.toLowerCase().includes(typed) || "喜歡的歌曲".includes(typed) || "liked songs".includes(typed))
    ) {
      choices.push({ name: fitChoice(m.favoritesName, (n) => m.playlistChoice(n, favCount)), value: "favorites" });
    }
    for (const p of ctx.playlists?.list(i.user.id) ?? []) {
      if (choices.length >= 25) break;
      if (!matches(p.name)) continue;
      choices.push({ name: fitChoice(p.name, (n) => m.playlistChoice(n, p.trackCount)), value: String(p.id) });
    }
    if (choices.length < 25 && ctx.playlists && ctx.directory && i.guildId) {
      for (const { playlist: p, owner } of await visibleShared(ctx.playlists, ctx.directory, i.guildId)) {
        if (choices.length >= 25) break;
        if (p.ownerId === i.user.id || !matches(p.name)) continue; // the user's own are listed above
        choices.push({ name: fitChoice(p.name, (n) => m.sharedPlaylistChoice(n, p.trackCount, owner.name)), value: String(p.id) });
      }
    }
    if (choices.length < 25 && ctx.favorites?.listShared && ctx.directory && i.guildId) {
      for (const { favorites: f, owner } of await visibleSharedFavorites(ctx.favorites, ctx.directory, i.guildId)) {
        if (choices.length >= 25) break;
        if (f.ownerId === i.user.id || f.trackCount === 0) continue;
        const favMatches =
          typed === "" || matches(m.favoritesName) || matches(owner.name) || "喜歡的歌曲".includes(typed) || "liked songs".includes(typed);
        if (!favMatches) continue;
        choices.push({
          name: fitChoice(m.favoritesName, (n) => m.sharedPlaylistChoice(n, f.trackCount, owner.name)),
          value: sharedFavoriteId(f.ownerId),
        });
      }
    }
    await i.respond(choices);
  } catch (e) {
    ctx.log.warn({ err: e }, "autocomplete failed");
    await i.respond([]).catch(() => undefined);
  }
}

/** Buttons on the Now Playing message. State changes come back as events that edit it. */
export async function handleButton(ctx: Ctx, i: ButtonInteraction): Promise<void> {
  if (i.guildId && ctx.quizPlaying?.(i.guildId)) {
    await i.reply({ content: messages(resolveLocale(i.locale)).quiz.active, ephemeral: true });
    return;
  }
  if (i.customId.startsWith(CLEAR_UNDO_PREFIX)) return handleClearUndo(ctx, i);
  if (!i.customId.startsWith(NP_PREFIX) || !i.inCachedGuild()) return;
  const action = i.customId.slice(NP_PREFIX.length) as NpAction;

  const locale = resolveLocale(i.locale);
  const err = checkSameChannel(ctx, i.guild, i.guildId, i.member, messages(locale));
  if (err) {
    await i.reply({ content: err, ephemeral: true });
    return;
  }
  try {
    const guildId = i.guildId;
    // Previous and pause/resume are open to everyone; skipping depends on whose track is playing.
    if (action === "skip" || action === "stop" || action === "loop") {
      const denied = await djDenied(ctx, i.guild, i.member, messages(locale), action === "skip" ? currentRequester(ctx, guildId) : undefined);
      if (denied) {
        await i.reply({ content: denied, ephemeral: true });
        return;
      }
    }
    switch (action) {
      case "previous": {
        const prev = await ctx.music.previous(guildId);
        if (prev?.track) {
          ctx.onActivity?.(guildId, {
            kind: "previous",
            actor: interactionActor(i),
            restarted: !!prev.restarted,
          });
        }
        break;
      }
      case "toggle": {
        const q = await ctx.music.getQueue(guildId);
        await (q.paused ? ctx.music.resume(guildId) : ctx.music.pause(guildId));
        break;
      }
      case "skip": {
        const res = await ctx.music.skip(guildId);
        if (res?.skipped) {
          ctx.onActivity?.(guildId, {
            kind: "skip",
            actor: interactionActor(i),
            ...(res.skipped.title ? { title: res.skipped.title } : {}),
          });
        }
        break;
      }
      case "stop":
        ctx.autoplay?.suppress(guildId);
        await ctx.music.stop(guildId);
        ctx.saved?.stopped(guildId);
        break;
      case "loop": {
        const q = await ctx.music.getQueue(guildId);
        await ctx.music.setLoop(guildId, nextLoopMode(q.loopMode));
        break;
      }
      default:
        return;
    }
    await i.deferUpdate();
  } catch (e) {
    ctx.log.error({ err: e, action, guildId: i.guildId }, "button failed");
    await i.reply({ content: userMessage(e, locale), ephemeral: true }).catch(() => undefined);
  }
}

/** The Undo button under a `/clear` reply: restores the cleared tracks once, within 60 seconds. */
async function handleClearUndo(ctx: Ctx, i: ButtonInteraction): Promise<void> {
  if (!i.inCachedGuild()) return;
  const locale = resolveLocale(i.locale);
  const m = messages(locale);
  const err = checkSameChannel(ctx, i.guild, i.guildId, i.member, m);
  if (err) {
    await i.reply({ content: err, ephemeral: true });
    return;
  }
  const denied = await djDenied(ctx, i.guild, i.member, m);
  if (denied) {
    await i.reply({ content: denied, ephemeral: true });
    return;
  }
  try {
    const restored = await restoreCleared(ctx.music, ctx.undo, i.guildId, i.customId.slice(CLEAR_UNDO_PREFIX.length));
    if (restored !== null) ctx.autoplay?.userAdded(i.guildId);
    if (restored === null) {
      await i.update({ components: [] });
      await i.followUp({ content: m.undoExpired, ephemeral: true });
      return;
    }
    await i.update({ content: m.undone(restored), components: [] });
  } catch (e) {
    ctx.log.error({ err: e, guildId: i.guildId }, "undo failed");
    await i.reply({ content: userMessage(e, locale), ephemeral: true }).catch(() => undefined);
  }
}
