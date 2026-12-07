/**
 * Wires the quiz engine to the rest of the bot: taking playback over and giving it back through the
 * saved queue, who is in the voice channel, chorus lyrics, Spotify matching, and the Discord
 * announcement that becomes the podium.
 */
import type { Logger } from "pino";
import type { LyricsService } from "../lyrics/service.js";
import { type Locale, messages } from "../messages.js";
import type { MusicApi } from "../musicClient.js";
import type { NowPlaying, Posted } from "../nowPlaying.js";
import type { Radio } from "../radio/radio.js";
import type { SavedQueue } from "../savedQueue.js";
import { type SpotifyClient, spotifyTrackId } from "../spotify.js";
import { type QuizDeps, QuizEngine, type QuizPublicState, type QuizQuestionType, type QuizTimings } from "./engine.js";
import type { QuizStore } from "./store.js";

/** How long a round waits for synced lyrics before falling back to a default clip point. */
export const LYRICS_WAIT_MS = 1_500;

export interface QuizRuntimeDeps {
  music: Pick<MusicApi, "prepare" | "enqueueTracks" | "skip" | "pause" | "resume" | "stop" | "clearQueue" | "setLoop" | "search">;
  saved: Pick<SavedQueue, "suspend" | "restore">;
  radio: Pick<Radio, "stop">;
  stats: Pick<QuizStore, "recordGame" | "recentlyPlayed" | "recordPlayed">;
  lyrics?: Pick<LyricsService, "get">;
  /** Covers of Spotify playlist entries (their source lists none). */
  spotify?: Pick<SpotifyClient, "trackCover">;
  announcer?: Pick<NowPlaying, "postText" | "editText">;
  botChannelOf: (guildId: string) => string | null;
  userChannelOf: (guildId: string, userId: string) => string | null;
  humansIn: (guildId: string, channelId: string) => number;
  locale: (guildId: string) => Locale;
  /** The web console's quiz page for a guild, when there is a console. */
  webUrl?: (guildId: string) => string | undefined;
  /** The public state changed (null: the game is gone). */
  onState: (guildId: string, state: QuizPublicState | null) => void;
  /** A lobby closed for want of songs it can ask about (the web console says why). */
  notEnough?: (guildId: string, questionType: QuizQuestionType) => void;
  log: Logger;
  /** Shorter phases for the fake backend's browser tests. */
  timings?: Partial<QuizTimings>;
}

export function createQuiz(d: QuizRuntimeDeps): QuizEngine {
  return new QuizEngine(quizDeps(d));
}

/** The engine's dependencies, built from the bot's services. */
export function quizDeps(d: QuizRuntimeDeps): QuizDeps {
  /** The announcement of each guild's game, edited into the podium at the end. */
  const announced = new Map<string, { posted: Posted | null; done: boolean }>();

  const announce = async (guildId: string, state: QuizPublicState): Promise<void> => {
    if (announced.has(guildId) || !d.announcer) return;
    const entry = { posted: null as Posted | null, done: false };
    announced.set(guildId, entry);
    const m = messages(d.locale(guildId));
    entry.posted = await d.announcer.postText(guildId, m.quiz.announce(state.sourceLabel, state.total, d.webUrl?.(guildId))).catch((err: unknown) => {
      d.log.warn({ err, guildId }, "quiz: could not post the announcement");
      return null;
    });
  };

  const conclude = async (guildId: string, state: QuizPublicState | null): Promise<void> => {
    const entry = announced.get(guildId);
    if (!entry || entry.done) return;
    entry.done = true;
    const m = messages(d.locale(guildId));
    const text =
      state?.phase === "results"
        ? m.quiz.podium(state.players.slice(0, 3).map((p, i) => m.quiz.podiumLine(i, p.id, p.points)))
        : m.quiz.endedEarly;
    if (entry.posted) await d.announcer?.editText(entry.posted, text).catch((err: unknown) => d.log.warn({ err, guildId }, "quiz: could not edit the announcement"));
  };

  return {
    music: d.music,
    stats: d.stats,
    log: d.log,
    timings: d.timings,
    notEnough: d.notEnough,
    inVoice: (guildId, userId) => {
      const bot = d.botChannelOf(guildId);
      return bot !== null && d.userChannelOf(guildId, userId) === bot;
    },
    lyrics: d.lyrics
      ? async (track) => {
          const r = await d.lyrics!.get(track, { waitMs: LYRICS_WAIT_MS });
          return r.status === "synced" ? (r.lines ?? null) : null;
        }
      : undefined,
    match: async (query) => (await d.music.search(query, 1))[0]?.url ?? null,
    cover: d.spotify
      ? async (url) => {
          const id = spotifyTrackId(url);
          return id ? d.spotify!.trackCover(id) : "";
        }
      : undefined,
    takeOver: async (guildId) => {
      d.radio.stop(guildId);
      // What was playing becomes resumable, exactly as when everybody leaves; the quiz gives it back.
      await d.saved.suspend(guildId);
      await d.music.clearQueue(guildId).catch(() => undefined);
      await d.music.stop(guildId).catch(() => undefined);
      await d.music.setLoop(guildId, "LOOP_OFF").catch(() => undefined);
    },
    handBack: async (guildId) => {
      await d.music.stop(guildId).catch(() => undefined);
      const channel = d.botChannelOf(guildId);
      // Nobody left to listen: the saved queue stays resumable for later.
      if (!channel || d.humansIn(guildId, channel) === 0) return;
      const out = await d.saved.restore(guildId, channel, channel);
      d.log.info({ guildId, outcome: out }, "quiz: playback given back");
    },
    onChange: (guildId, state) => {
      if (state && state.phase !== "lobby") void (state.phase === "results" ? conclude(guildId, state) : announce(guildId, state));
      if (!state) {
        void conclude(guildId, null).finally(() => announced.delete(guildId));
      }
      d.onState(guildId, state);
    },
  };
}
