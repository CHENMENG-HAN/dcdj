import type { Logger } from "pino";
import { isNotConnected } from "./errors.js";
import type { MusicApi, Placement, PlayResult, TrackInfo } from "./musicClient.js";
import { parseSpotifyLink, SpotifyError, type SpotifyClient } from "./spotify.js";
import type { VoiceHandoff } from "./voiceHandoff.js";

export interface PlayDeps {
  music: Pick<MusicApi, "play" | "enqueueTracks"> & Partial<Pick<MusicApi, "setVolume">>;
  voice: Pick<VoiceHandoff, "join" | "rejoin">;
  log: Logger;
  /** Undefined when Spotify is not configured: Spotify links are then refused. */
  spotify?: Pick<SpotifyClient, "resolve">;
  /** Told after playback started successfully (drops a resumable saved queue, starts saving). */
  saved?: { playbackStarted(guildId: string): void };
  /** The guild default volume (0..150); applied whenever this call brings the bot into a voice channel. */
  defaultVolume?: (guildId: string) => number;
  /** Told when a user added tracks (lifts the autoplay suppression). */
  autoplay?: { userAdded(guildId: string): void };
}

interface PlayBase {
  guildId: string;
  userId: string;
  /** Voice channel the requester is in (must be set). */
  userChannelId: string;
  /** Voice channel the bot is in according to Discord, if any. */
  botChannelId: string | null;
  /** Defaults to the end of the queue. */
  placement?: Placement;
  /** Names the batch when `tracks` is a playlist (user playlists); empty otherwise. */
  playlistTitle?: string;
  /** With `tracks`: make them fail fast (the radio), see `MusicApi.enqueueTracks`. */
  startTimeoutMs?: number;
}

/** Either a query to resolve (URL or keywords), or tracks that are already described (history). */
export type PlayRequest = PlayBase & ({ query: string; tracks?: undefined } | { tracks: TrackInfo[]; query?: undefined });

export type PlayOutcome = { ok: true; result: PlayResult } | { ok: false; reason: "join-failed" | "spotify-disabled" };

/**
 * Run `run` with the bot in the user's voice channel: join when the bot is idle, and if the music
 * server lost its voice connection (restart) while Discord still shows the bot in the channel,
 * rejoin once and retry. Other errors propagate.
 */
export async function withVoice<T>(
  deps: Pick<PlayDeps, "voice" | "log">,
  a: { guildId: string; userChannelId: string; botChannelId: string | null },
  run: () => Promise<T>,
  /** Runs right after the bot joined (a new session), before `run`. A failure only gets logged. */
  onJoined?: () => Promise<void>,
): Promise<{ ok: true; value: T } | { ok: false; reason: "join-failed" }> {
  const { guildId, userChannelId } = a;
  // `fresh`: Discord already has the bot in this channel, so a plain join would stall.
  const join = async (fresh = false): Promise<boolean> => {
    try {
      await (fresh ? deps.voice.rejoin(guildId, userChannelId) : deps.voice.join(guildId, userChannelId));
    } catch (e) {
      deps.log.warn({ guildId, err: (e as Error).message }, "join failed");
      return false;
    }
    try {
      await onJoined?.();
    } catch (e) {
      deps.log.warn({ guildId, err: (e as Error).message }, "setup after joining failed");
    }
    return true;
  };

  if (!a.botChannelId && !(await join())) return { ok: false, reason: "join-failed" };

  try {
    return { ok: true, value: await run() };
  } catch (e) {
    if (isNotConnected(e)) {
      if (!(await join(true))) return { ok: false, reason: "join-failed" };
      return { ok: true, value: await run() };
    }
    throw e;
  }
}

/**
 * Shared by the `/play` slash command and the web console:
 * join the requester's channel when the bot is idle, then enqueue (see `withVoice`).
 * Spotify links are resolved to track descriptions first (before joining, so a bad link never
 * pulls the bot into a channel) and enqueued with EnqueueTracks.
 * Other errors (music server, Spotify) propagate so the caller can show a friendly message.
 */
export async function playForUser(deps: PlayDeps, req: PlayRequest): Promise<PlayOutcome> {
  const { guildId } = req;
  const placement = req.placement ?? "PLACEMENT_END";

  let enqueue: () => Promise<PlayResult>;
  if (req.tracks) {
    const tracks = req.tracks;
    const title = req.playlistTitle ?? "";
    enqueue = () =>
      req.startTimeoutMs
        ? deps.music.enqueueTracks(guildId, tracks, placement, title, 0, req.startTimeoutMs)
        : deps.music.enqueueTracks(guildId, tracks, placement, title);
  } else {
    const link = parseSpotifyLink(req.query);
    if (link) {
      if (!deps.spotify) return { ok: false, reason: "spotify-disabled" };
      const resolved = await deps.spotify.resolve(link, req.userId);
      if (resolved.tracks.length === 0) throw new SpotifyError("not_found", "Spotify link has no playable tracks");
      const playlistTitle = resolved.kind === "track" ? "" : resolved.title;
      enqueue = async () => {
        const r = await deps.music.enqueueTracks(guildId, resolved.tracks, placement, playlistTitle);
        return { ...r, skipped: r.skipped + resolved.skipped };
      };
    } else {
      enqueue = () => deps.music.play(guildId, req.query, req.userId, placement);
    }
  }

  const volume = deps.defaultVolume?.(guildId);
  // A new session starts at 100% on the music server, so only a different default needs a call.
  const applyDefaultVolume = volume === undefined || volume === 100 || !deps.music.setVolume ? undefined : () => deps.music.setVolume!(guildId, volume);
  const out = await withVoice(deps, req, enqueue, applyDefaultVolume);
  if (!out.ok) return out;
  deps.saved?.playbackStarted(guildId);
  deps.autoplay?.userAdded(guildId);
  return { ok: true, result: out.value };
}
