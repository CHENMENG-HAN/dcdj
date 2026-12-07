/**
 * The music quiz game (docs/features/quiz.md): one game per guild, in memory only. The engine owns
 * the rules and the timing; everything that touches Discord, the web or the saved queue comes in
 * through `QuizDeps`, so it can be driven with fake timers in tests.
 *
 * Playback uses the ordinary queue: the current track is the round being played. The next round goes
 * behind it when the round is revealed (not before: a track opened and left paused for long can come
 * up dead, and nothing must be able to slide into the next round's song while a round is guessed),
 * opened early by the music server (`openEarly`), so moving on is a plain `skip`.
 * Nothing waits for yt-dlp once the game has started: tracks are extracted (`prepare`) in the lobby
 * and, for later rounds, while earlier ones play.
 */
import type { Logger } from "pino";
import type { LyricLine } from "../lyrics/lrc.js";
import { type MusicApi, type MusicEvent, type TrackInfo, YOUTUBE_BLOCKED_MESSAGE } from "../musicClient.js";
import { pickChoices, type Choice, type RoundChoices, shuffled } from "./choices.js";
import { type Clip, type ClipMode, planClip } from "./clip.js";
import { artistKey, quizName, type QuizName, songKey, titleKey } from "./names.js";
import { DJ_BONUS_POINTS, type QuizPowerup, scoreAnswer } from "./scoring.js";
import type { QuizGameResult, QuizStore } from "./store.js";

export type { QuizPowerup } from "./scoring.js";

/** `requestedBy` of quiz tracks: history, charts, Now Playing and the web state treat them as hidden. */
export const QUIZ_REQUESTER = "quiz";

export const ROUND_COUNTS = [5, 10, 15, 20] as const;
export const ANSWER_SECONDS = [10, 15, 20, 30] as const;
export const QUIZ_MODES = ["intro", "chorus", "mixed"] as const;
export type QuizMode = (typeof QUIZ_MODES)[number];
export const QUIZ_QUESTION_TYPES = ["song", "artist"] as const;
export type QuizQuestionType = (typeof QUIZ_QUESTION_TYPES)[number];
export const ALL_POWERUPS: readonly QuizPowerup[] = ["double", "eliminate", "shield", "peek"] as const;

export interface QuizSettings {
  rounds: (typeof ROUND_COUNTS)[number];
  answerSeconds: (typeof ANSWER_SECONDS)[number];
  mode: QuizMode;
  questionType?: QuizQuestionType;
}

export const DEFAULT_SETTINGS: QuizSettings = { rounds: 10, answerSeconds: 15, mode: "mixed", questionType: "song" };

/** Extra tracks prepared beyond the rounds, to replace ones that fail without anybody noticing. */
export const SPARE_ROUNDS = 3;
/**
 * Rounds kept prepared ahead of the one being played. Every prepared round costs YouTube requests
 * (a search for Spotify songs, then an extraction), and asking for a whole game at once gets the
 * server flagged as a bot: the rest are prepared as the game goes on.
 */
export const LOOKAHEAD_ROUNDS = 4;
/** A source needs this many tracks beyond the rounds (spares and some slack for unplayable ones). */
export const SOURCE_SLACK = 4;
/** The host can start once this many rounds are ready; the rest are prepared during the game. */
export const READY_TO_START = 3;
/** Prepare calls: a small first batch so the lobby gets ready fast, then bigger ones. */
const FIRST_BATCH = 4;
const BATCH = 6;
/** Fewer playable rounds than this and the game cannot go on. */
const MIN_ROUNDS = 3;

export interface QuizTimings {
  countdownMs: number;
  revealMs: number;
  /** A round whose track has not started by then is replaced by the next one. */
  loadTimeoutMs: number;
  /** A lobby that is not started by then is closed. */
  lobbyIdleMs: number;
  /** How long the results stay up. */
  resultsMs: number;
}

export const DEFAULT_TIMINGS: QuizTimings = {
  countdownMs: 5_000,
  revealMs: 5_000,
  loadTimeoutMs: 8_000,
  lobbyIdleMs: 10 * 60_000,
  resultsMs: 3 * 60_000,
};

/** A song a game can ask about (from a source: charts, a playlist, a station, a pasted link). */
export interface QuizCandidate {
  url: string;
  title: string;
  durationMs: number;
  thumbnailUrl: string;
  /** Known before extraction (Spotify); wins over yt-dlp's. */
  artist?: string;
  trackName?: string;
  channel?: string;
  /** Set for Spotify tracks: matched to a playable source (YouTube) only when the song is prepared. */
  searchQuery?: string;
  /** Player who submitted this track in DJ-Pick mode. */
  djId?: string;
}

export interface QuizSource {
  /** Shown in the lobby and the Discord announcement. */
  label: string;
  candidates: QuizCandidate[];
  /** More names for distractors when the source has too few (same-language radio pools). */
  backup?: QuizName[];
  /** True for DJ-Pick mode where each player submits a playlist in the lobby. */
  djMode?: boolean;
}

export interface QuizPlayerInfo {
  id: string;
  name: string;
  avatarUrl?: string;
}

export type QuizPhase = "lobby" | "countdown" | "loading" | "guessing" | "reveal" | "results";

export interface QuizStanding extends QuizPlayerInfo {
  points: number;
  streak: number;
  /** Points of the last revealed round (for the "+850" flash). */
  lastGain: number;
  /** Answered the round being played. */
  answered: boolean;
  /** Submitted a playlist in DJ-Pick mode. */
  djReady?: boolean;
  /** Submitted playlist label in DJ-Pick mode. */
  djLabel?: string;
}

export interface QuizRevealTrack {
  title: string;
  artist: string;
  url: string;
  thumbnailUrl: string;
  durationMs: number;
}

export interface QuizRoundSummary {
  track: QuizRevealTrack;
  correctCount: number;
  eligibleCount: number;
  fastest: { userId: string; ms: number } | null;
  djId?: string;
}

export interface QuizAward {
  kind: "gambler" | "close_second" | "best_dj";
  userId: string;
  value: number;
}

/** Private state for a single viewer (never broadcast on SSE). */
export interface QuizViewerState {
  answer: number | null;
  remainingPowerups: QuizPowerup[];
  roundPowerup: QuizPowerup | null;
  eliminated: number[];
  peek: number[] | null;
  isDj: boolean;
}

/** What every viewer may see. The answer of a round is in it only from its reveal on. */
export interface QuizPublicState {
  id: string;
  phase: QuizPhase;
  hostId: string;
  settings: QuizSettings;
  sourceLabel: string;
  djMode: boolean;
  /** Rounds this game plays (may shrink when the source runs out of playable tracks). */
  total: number;
  /** Rounds prepared so far. */
  ready: number;
  canStart: boolean;
  /** 1-based; 0 before the first round. */
  round: number;
  /** Countdown and guessing deadlines are server times (ms since epoch). */
  countdownEndsAt: number | null;
  question: {
    choices: Choice[];
    startedAt: number | null;
    endsAt: number | null;
    answered: number;
    eligible: number;
  } | null;
  reveal: {
    correct: number;
    track: QuizRevealTrack;
    picks: string[][];
    gains: Record<string, number>;
    powerups: Record<string, QuizPowerup>;
    djId?: string;
  } | null;
  results: QuizResults | null;
  players: QuizStanding[];
}

export interface QuizResults {
  /** Fastest correct answer of the game. */
  fastest: { userId: string; ms: number } | null;
  longestStreak: { userId: string; streak: number } | null;
  /** Answered every round they were in correctly. */
  perfect: string[];
  tracks: QuizRevealTrack[];
  /** Cumulative score of each player after each played round (index 0 = after round 1). */
  scoreHistory: Record<string, number[]>;
  rounds: QuizRoundSummary[];
  awards: QuizAward[];
}

export type CreateOutcome = { ok: true; state: QuizPublicState } | { ok: false; reason: "already_active" } | { ok: false; reason: "not_enough_tracks"; count: number };
export type ActionOutcome =
  | { ok: true }
  | {
      ok: false;
      reason:
        | "no_game"
        | "not_host"
        | "wrong_phase"
        | "not_ready"
        | "not_in_voice"
        | "not_player"
        | "already_answered"
        | "bad_round"
        | "take_over_failed"
        | "is_dj"
        | "powerup_unavailable"
        | "powerup_already_used";
    };
export type PowerupOutcome =
  | { ok: true; eliminated?: number[]; peek?: number[] }
  | Extract<ActionOutcome, { ok: false }>;

export interface QuizDeps {
  music: Pick<MusicApi, "prepare" | "enqueueTracks" | "skip" | "pause" | "resume">;
  /** Synced lyrics of a track for chorus rounds, waiting a bounded time; null when there are none. */
  lyrics?: (track: TrackInfo) => Promise<LyricLine[] | null>;
  /** A playable url for a search query (Spotify tracks); null when nothing matches. */
  match?: (query: string) => Promise<string | null>;
  /** The album cover of a track its source listed without one (Spotify playlist entries); empty when unknown. */
  cover?: (url: string) => Promise<string>;
  /** Save and clear what the guild was playing (and pause autoplay / radio) before the first round. */
  takeOver: (guildId: string) => Promise<void>;
  /** Stop the quiz audio and give the guild back what it was playing. */
  handBack: (guildId: string) => Promise<void>;
  /** Long-term results, and the songs the guild's games already asked about (asked again only after the others). */
  stats: Pick<QuizStore, "recordGame" | "recentlyPlayed" | "recordPlayed">;
  /** A lobby closed because its source has too few songs that can be asked about with these settings. */
  notEnough?: (guildId: string, questionType: QuizQuestionType) => void;
  /** Whether a user is in the bot's voice channel (hears the clips): only they may answer. */
  inVoice: (guildId: string, userId: string) => boolean;
  /** The public state changed (null: the game is gone). */
  onChange: (guildId: string, state: QuizPublicState | null) => void;
  log: Logger;
  now?: () => number;
  random?: () => number;
  timings?: Partial<QuizTimings>;
}

interface Round {
  /** The candidate's url (a Spotify track's differs from the playable `track.url`). */
  sourceUrl: string;
  track: TrackInfo;
  name: QuizName;
  choices: RoundChoices;
  clip: Clip;
  djId?: string;
}

interface Player extends QuizPlayerInfo {
  points: number;
  streak: number;
  bestStreak: number;
  lastGain: number;
  rounds: number;
  correct: number;
  correctMs: number;
  fastestMs: number | null;
  powerups: Set<QuizPowerup>;
  /** Biggest positive gain achieved via Double Down or Wager (for the Gambler award). */
  gamblerGain: number;
  /** Total DJ bonus points earned in DJ-Pick mode. */
  djPoints: number;
  djLabel?: string;
  djCandidates?: QuizCandidate[];
}

interface Answer {
  choice: number;
  ms: number;
}

interface Game {
  id: string;
  guildId: string;
  hostId: string;
  settings: Required<QuizSettings>;
  source: QuizSource;
  phase: QuizPhase;
  total: number;
  /** Players in join order (the host hand-over goes to the earliest still in voice). */
  players: Map<string, Player>;
  /** Candidates not yet sent to `prepare`, in play order. */
  pending: QuizCandidate[];
  /** Prepared rounds in play order; `index` is the one being played. */
  rounds: Round[];
  index: number;
  /** Rounds already in the music server's queue (as `index`, and the one after it). */
  queued: number;
  /** Names for distractors, by url (a prepared track's metadata replaces the title guess). */
  names: Map<string, QuizName>;
  preparing: boolean;
  /** Guess-the-Artist rounds held back because their artist is already an answer (used when no other artist is left). */
  deferred: Round[];
  /** Guess-the-Artist: an artist may be the answer again (the source has run out of other artists). */
  artistRepeat: boolean;
  /** Distractors already offered (name keys), offered again only when nothing else fits. */
  shown: Set<string>;
  countdownEndsAt: number | null;
  startedAt: number | null;
  endsAt: number | null;
  answers: Map<string, Answer>;
  /** Power-ups activated for the round being played. */
  roundPowerups: Map<string, QuizPowerup>;
  /** Wrong indices privately removed by 50/50 for each player this round. */
  eliminated: Map<string, number[]>;
  /** Private crowd-peek snapshots taken by each player this round. */
  peeks: Map<string, number[]>;
  /** Players who could answer the round being played (in the game and in voice when it started). */
  eligible: Set<string>;
  /** The round's track was restarted once after it stopped early (one retry per round). */
  retried: boolean;
  /** A later round whose track started on its own (the round before it ended early): held paused. */
  held: number | null;
  reveal: QuizPublicState["reveal"];
  results: QuizResults | null;
  played: Round[];
  /** Per-player cumulative score after each played round. */
  scoreHistory: Map<string, number[]>;
  roundSummaries: QuizRoundSummary[];
  timer: ReturnType<typeof setTimeout> | undefined;
  /** Serialises the music calls of the game. */
  chain: Promise<void>;
}

let nextGameId = 1;

export class QuizEngine {
  private readonly games = new Map<string, Game>();
  private readonly now: () => number;
  private readonly random: () => number;
  private readonly t: QuizTimings;

  constructor(private readonly d: QuizDeps) {
    this.now = d.now ?? Date.now;
    this.random = d.random ?? Math.random;
    this.t = { ...DEFAULT_TIMINGS, ...d.timings };
  }

  /** The guild has a game (in any phase, results included). */
  has(guildId: string): boolean {
    return this.games.has(guildId);
  }

  /** A game is playing: the guild's player belongs to the quiz (anti-spoiler, no other playback). */
  isPlaying(guildId: string): boolean {
    const g = this.games.get(guildId);
    return g !== undefined && g.phase !== "lobby" && g.phase !== "results";
  }

  state(guildId: string): QuizPublicState | null {
    const g = this.games.get(guildId);
    return g ? this.publicState(g) : null;
  }

  /** The viewer's own pick in the round being played (kept off the public state until the reveal). */
  myAnswer(guildId: string, userId: string): number | null {
    const g = this.games.get(guildId);
    if (!g || g.phase !== "guessing") return null;
    return g.answers.get(userId)?.choice ?? null;
  }

  /** Private per-viewer state (never broadcast on SSE): answer, remaining power-ups, 50/50, peek, DJ flag. */
  myState(guildId: string, userId: string): QuizViewerState | null {
    const g = this.games.get(guildId);
    if (!g) return null;
    const p = g.players.get(userId);
    const round = g.phase === "guessing" || g.phase === "reveal" ? g.rounds[g.index] : undefined;
    return {
      answer: g.phase === "guessing" ? (g.answers.get(userId)?.choice ?? null) : null,
      remainingPowerups: p ? ALL_POWERUPS.filter((k) => p.powerups.has(k)) : [],
      roundPowerup: g.phase === "guessing" ? (g.roundPowerups.get(userId) ?? null) : null,
      eliminated: g.phase === "guessing" ? (g.eliminated.get(userId) ?? []) : [],
      peek: g.phase === "guessing" ? (g.peeks.get(userId) ?? null) : null,
      isDj: Boolean(round?.djId && round.djId === userId),
    };
  }

  // ---- lobby -----------------------------------------------------------------------------------

  create(guildId: string, host: QuizPlayerInfo, settings: QuizSettings, source: QuizSource): CreateOutcome {
    const existing = this.games.get(guildId);
    if (existing && existing.phase !== "results") return { ok: false, reason: "already_active" };
    const normalizedSettings: Required<QuizSettings> = {
      rounds: settings.rounds,
      answerSeconds: settings.answerSeconds,
      mode: settings.mode,
      questionType: settings.questionType ?? "song",
    };
    // One song once: the same url, or the same name and artist under another url (a lyric video, a re-upload).
    const seen = new Set<string>();
    const names = new Map<string, QuizName>();
    const unique = source.candidates.filter((c) => {
      if (!c.url || seen.has(c.url)) return false;
      const name = quizName(c);
      const key = songKey(name);
      if (key && seen.has(key)) return false;
      seen.add(c.url).add(key);
      names.set(c.url, name);
      return true;
    });
    if (!source.djMode && unique.length < normalizedSettings.rounds + SOURCE_SLACK) {
      return { ok: false, reason: "not_enough_tracks", count: unique.length };
    }

    const candidates = this.playOrder(guildId, unique, names, normalizedSettings.questionType);
    const g: Game = {
      id: `${nextGameId++}`,
      guildId,
      hostId: host.id,
      settings: normalizedSettings,
      source,
      phase: "lobby",
      total: normalizedSettings.rounds,
      players: new Map([[host.id, newPlayer(host)]]),
      pending: candidates,
      rounds: [],
      index: -1,
      queued: 0,
      names,
      preparing: false,
      deferred: [],
      artistRepeat: false,
      shown: new Set(),
      countdownEndsAt: null,
      startedAt: null,
      endsAt: null,
      answers: new Map(),
      roundPowerups: new Map(),
      eliminated: new Map(),
      peeks: new Map(),
      eligible: new Set(),
      retried: false,
      held: null,
      reveal: null,
      results: null,
      played: [],
      scoreHistory: new Map(),
      roundSummaries: [],
      timer: undefined,
      chain: Promise.resolve(),
    };
    // A finished game's results linger for everyone; opening a new game closes them (playback was handed back already).
    if (existing) void this.end(guildId, "replaced");
    this.games.set(guildId, g);
    this.arm(g, this.t.lobbyIdleMs, () => void this.end(guildId, "idle"));
    this.d.log.info({ guildId, game: g.id, settings: normalizedSettings, source: source.label, candidates: candidates.length }, "quiz: created");
    if (candidates.length > 0) void this.prepareMore(g);
    this.changed(g);
    return { ok: true, state: this.publicState(g) };
  }

  /** Submit a player's playlist tracks in DJ-Pick mode while in the lobby. */
  submitDjTracks(guildId: string, userId: string, label: string, candidates: QuizCandidate[]): ActionOutcome {
    const g = this.games.get(guildId);
    if (!g) return { ok: false, reason: "no_game" };
    if (g.phase !== "lobby" || !g.source.djMode) return { ok: false, reason: "wrong_phase" };
    const p = g.players.get(userId);
    if (!p) return { ok: false, reason: "not_player" };
    if (!this.d.inVoice(guildId, userId)) return { ok: false, reason: "not_in_voice" };
    const seen = new Set<string>();
    const clean = candidates.filter((c) => c.url && !seen.has(c.url) && seen.add(c.url)).map((c) => ({ ...c, djId: userId }));
    if (clean.length === 0) return { ok: false, reason: "not_ready" };
    p.djLabel = label;
    p.djCandidates = shuffled(clean, this.random);
    for (const c of clean) g.names.set(c.url, quizName(c));

    // Rebuild pending queue interleaved across all players who submitted tracks, skipping already-prepared ones
    // (by their candidate url: a prepared track's own url can differ, e.g. a Spotify track matched on YouTube).
    const preparedUrls = new Set([...g.rounds, ...g.deferred].map((r) => r.sourceUrl));
    const lists = [...g.players.values()].map((pl) => (pl.djCandidates ?? []).filter((c) => !preparedUrls.has(c.url)));
    const interleaved: QuizCandidate[] = [];
    const added = new Set<string>();
    let idx = 0;
    let progressed = true;
    while (progressed) {
      progressed = false;
      for (const list of lists) {
        const item = list[idx];
        if (!item) continue;
        progressed = true;
        if (added.has(item.url)) continue;
        added.add(item.url);
        interleaved.push(item);
      }
      idx++;
    }
    g.pending = interleaved;
    void this.prepareMore(g);
    this.changed(g);
    return { ok: true };
  }

  /** Join (or re-join) a game in any phase but the results; joining mid-game starts from 0 points. */
  join(guildId: string, player: QuizPlayerInfo): ActionOutcome {
    const g = this.games.get(guildId);
    if (!g) return { ok: false, reason: "no_game" };
    if (g.phase === "results") return { ok: false, reason: "wrong_phase" };
    if (!this.d.inVoice(guildId, player.id)) return { ok: false, reason: "not_in_voice" };
    if (!g.players.has(player.id)) g.players.set(player.id, newPlayer(player));
    this.changed(g);
    return { ok: true };
  }

  /** The host starts the game once enough rounds are ready. */
  async start(guildId: string, userId: string): Promise<ActionOutcome> {
    const g = this.games.get(guildId);
    if (!g) return { ok: false, reason: "no_game" };
    if (g.hostId !== userId) return { ok: false, reason: "not_host" };
    if (g.phase !== "lobby") return { ok: false, reason: "wrong_phase" };
    if (!this.canStart(g)) return { ok: false, reason: "not_ready" };
    g.phase = "countdown"; // claimed: a second start finds the wrong phase
    this.clearTimer(g);
    let failed = false;
    await this.serial(g, async () => {
      try {
        await this.d.takeOver(guildId);
        // The first round starts now, paused: it is playable by the end of the countdown.
        await this.queueUpTo(g, 1, "PLACEMENT_NOW");
        await this.d.music.pause(guildId);
      } catch (err) {
        this.d.log.warn({ err, guildId }, "quiz: could not take over playback");
        failed = true;
      }
    });
    if (!this.alive(g)) return { ok: false, reason: "no_game" };
    if (failed) {
      g.phase = "lobby";
      g.queued = 0;
      this.arm(g, this.t.lobbyIdleMs, () => void this.end(guildId, "idle"));
      this.changed(g);
      await this.d.handBack(guildId).catch(() => undefined);
      return { ok: false, reason: "take_over_failed" };
    }
    g.index = 0;
    g.countdownEndsAt = this.now() + this.t.countdownMs;
    this.arm(g, this.t.countdownMs, () => void this.serial(g, () => this.beginFirstRound(g)));
    this.d.log.info({ guildId, game: g.id, ready: g.rounds.length, total: g.total }, "quiz: started");
    this.changed(g);
    return { ok: true };
  }

  // ---- answers, power-ups & wagers -------------------------------------------------------------

  answer(guildId: string, userId: string, round: number, choice: number): ActionOutcome {
    const g = this.games.get(guildId);
    if (!g) return { ok: false, reason: "no_game" };
    if (g.phase !== "guessing" || g.startedAt === null) return { ok: false, reason: "wrong_phase" };
    const current = g.rounds[g.index];
    if (!current || round !== g.index + 1 || !Number.isInteger(choice) || choice < 0 || choice >= current.choices.choices.length) {
      return { ok: false, reason: "bad_round" };
    }
    if (!g.players.has(userId)) return { ok: false, reason: "not_player" };
    if (!this.d.inVoice(guildId, userId)) return { ok: false, reason: "not_in_voice" };
    if (current.djId && current.djId === userId) return { ok: false, reason: "is_dj" };
    if (g.answers.has(userId)) return { ok: false, reason: "already_answered" };
    if (g.eliminated.get(userId)?.includes(choice)) return { ok: false, reason: "bad_round" };
    g.answers.set(userId, { choice, ms: Math.max(0, this.now() - g.startedAt) });
    if (!g.eligible.has(userId)) {
      // Joined (or came back to voice) after the round started, but heard it.
      g.eligible.add(userId);
      g.players.get(userId)!.rounds++;
    }
    if (this.everybodyAnswered(g)) void this.serial(g, () => this.revealRound(g));
    else this.changed(g);
    return { ok: true };
  }

  /** Activate a one-per-game power-up before answering the current round. */
  usePowerup(guildId: string, userId: string, round: number, powerup: QuizPowerup): PowerupOutcome {
    const g = this.games.get(guildId);
    if (!g) return { ok: false, reason: "no_game" };
    if (g.phase !== "guessing" || g.startedAt === null) return { ok: false, reason: "wrong_phase" };
    const current = g.rounds[g.index];
    if (!current || round !== g.index + 1) return { ok: false, reason: "bad_round" };
    const p = g.players.get(userId);
    if (!p) return { ok: false, reason: "not_player" };
    if (!this.d.inVoice(guildId, userId)) return { ok: false, reason: "not_in_voice" };
    if (current.djId && current.djId === userId) return { ok: false, reason: "is_dj" };
    if (g.answers.has(userId)) return { ok: false, reason: "already_answered" };
    if (g.roundPowerups.has(userId)) return { ok: false, reason: "powerup_already_used" };
    if (!p.powerups.has(powerup)) return { ok: false, reason: "powerup_unavailable" };

    p.powerups.delete(powerup);
    g.roundPowerups.set(userId, powerup);

    if (powerup === "eliminate") {
      const wrongs = current.choices.choices.map((_, i) => i).filter((i) => i !== current.choices.correct);
      const removed = shuffled(wrongs, this.random).slice(0, 2);
      g.eliminated.set(userId, removed);
      return { ok: true, eliminated: removed };
    }
    if (powerup === "peek") {
      const counts = current.choices.choices.map(() => 0);
      for (const a of g.answers.values()) counts[a.choice] = (counts[a.choice] ?? 0) + 1;
      g.peeks.set(userId, counts);
      return { ok: true, peek: counts };
    }
    return { ok: true };
  }

  // ---- ending ----------------------------------------------------------------------------------

  /** End the game (host's "end now", voice channel empty, bot left, idle lobby) and give playback back. */
  async end(guildId: string, reason: string): Promise<void> {
    const g = this.games.get(guildId);
    if (!g) return;
    this.games.delete(guildId);
    this.clearTimer(g);
    const playing = g.phase !== "lobby" && g.phase !== "results";
    this.d.log.info({ guildId, game: g.id, reason, phase: g.phase, round: g.index + 1 }, "quiz: ended");
    this.d.onChange(guildId, null);
    if (playing) await this.d.handBack(guildId).catch((err: unknown) => this.d.log.warn({ err, guildId }, "quiz: could not give playback back"));
  }

  /** Close the results (or anything else) on request of the host. */
  close(guildId: string, userId: string): Promise<ActionOutcome> {
    const g = this.games.get(guildId);
    if (!g) return Promise.resolve({ ok: false, reason: "no_game" });
    if (g.hostId !== userId) return Promise.resolve({ ok: false, reason: "not_host" });
    return this.end(guildId, "closed").then(() => ({ ok: true }) as const);
  }

  /**
   * Somebody's voice state changed: hand the game to the earliest player still in voice when the host
   * left, and refresh who can answer. The caller ends the game when nobody is left in voice.
   */
  voiceChanged(guildId: string): void {
    const g = this.games.get(guildId);
    if (!g || g.phase === "results") return;
    if (!this.d.inVoice(guildId, g.hostId)) {
      const next = [...g.players.keys()].find((id) => this.d.inVoice(guildId, id));
      if (next) {
        this.d.log.info({ guildId, from: g.hostId, to: next }, "quiz: host handed over");
        g.hostId = next;
      }
    }
    if (g.phase === "guessing" && this.everybodyAnswered(g)) void this.serial(g, () => this.revealRound(g));
    else this.changed(g);
  }

  /** Feed every music-server event here. */
  onEvent(e: MusicEvent): void {
    const g = this.games.get(e.guildId);
    if (!g || g.phase === "lobby" || g.phase === "results") return;
    if (e.trackStarted?.track.requestedBy === QUIZ_REQUESTER) {
      const at = this.roundIndexOf(g, e.trackStarted.track.url);
      if (at === null) return;
      if (g.phase === "loading") void this.serial(g, () => this.beginRound(g, at));
      else void this.serial(g, () => this.holdEarly(g, at));
    } else if (e.trackError?.track.requestedBy === QUIZ_REQUESTER) {
      void this.serial(g, () => this.roundFailed(g, e.trackError!.track.url, e.trackError!.message));
    } else if (e.trackEnded?.track.requestedBy === QUIZ_REQUESTER && e.trackEnded.reason === "FINISHED") {
      void this.serial(g, () => this.restartIfGuessing(g, e.trackEnded!.track.url));
    }
  }

  // ---- rounds ----------------------------------------------------------------------------------

  private async beginFirstRound(g: Game): Promise<void> {
    if (!this.alive(g) || g.phase !== "countdown") return;
    g.countdownEndsAt = null;
    if (g.rounds.length === 0) {
      await this.finish(g); // every prepared round failed during the countdown
      return;
    }
    try {
      await this.d.music.resume(g.guildId);
    } catch (err) {
      this.d.log.warn({ err, guildId: g.guildId }, "quiz: first round could not resume, replacing it");
      await this.replaceAndLoad(g, 0);
      return;
    }
    // The first track started (paused) during the countdown: its TrackStarted is long gone.
    await this.beginRound(g, 0);
  }

  /** The round's track is audible: open the question. */
  private async beginRound(g: Game, index: number): Promise<void> {
    if (!this.alive(g)) return;
    g.index = index;
    g.phase = "guessing";
    g.reveal = null;
    g.retried = false;
    g.held = null;
    g.answers = new Map();
    g.roundPowerups = new Map();
    g.eliminated = new Map();
    g.peeks = new Map();
    const round = g.rounds[index];
    g.eligible = new Set(
      [...g.players.keys()].filter((id) => this.d.inVoice(g.guildId, id) && (!round?.djId || round.djId !== id)),
    );
    for (const id of g.eligible) g.players.get(id)!.rounds++;
    for (const p of g.players.values()) p.lastGain = 0;
    g.startedAt = this.now();
    g.endsAt = g.startedAt + g.settings.answerSeconds * 1000;
    this.arm(g, g.endsAt - g.startedAt, () => void this.serial(g, () => this.revealRound(g)));
    this.changed(g);
    void this.prepareMore(g); // one round further ahead
  }

  /**
   * The round's track stopped (ended or failed) while it is being guessed: start it again once, from
   * its clip, freshly opened. The answer window keeps running.
   */
  private async restartIfGuessing(g: Game, url: string): Promise<void> {
    if (!this.alive(g) || g.phase !== "guessing" || g.retried) return;
    const round = g.rounds[g.index];
    if (!round || round.track.url !== url) return;
    g.retried = true;
    this.d.log.warn({ guildId: g.guildId, round: g.index + 1, url }, "quiz: the round's track stopped early, restarting it");
    await this.d.music.enqueueTracks(g.guildId, [{ ...round.track, openEarly: false }], "PLACEMENT_NOW", "");
  }

  /** The next round's track started before its turn (the current one ended early): keep it for its round. */
  private async holdEarly(g: Game, at: number): Promise<void> {
    if (!this.alive(g) || at !== g.index + 1 || (g.phase !== "guessing" && g.phase !== "reveal")) return;
    g.held = at;
    await this.d.music.pause(g.guildId).catch((err: unknown) => this.d.log.warn({ err, guildId: g.guildId }, "quiz: could not pause"));
  }

  private async revealRound(g: Game): Promise<void> {
    if (!this.alive(g) || g.phase !== "guessing") return;
    const round = g.rounds[g.index]!;
    const picks: string[][] = round.choices.choices.map(() => []);
    const gains: Record<string, number> = {};
    const powerups: Record<string, QuizPowerup> = {};

    let correctCount = 0;
    let fastest: { userId: string; ms: number } | null = null;
    for (const id of g.eligible) {
      const p = g.players.get(id);
      if (!p) continue;
      const a = g.answers.get(id);
      if (a) picks[a.choice]!.push(id);
      const correct = a?.choice === round.choices.correct;
      const pu = g.roundPowerups.get(id) ?? null;
      if (pu) powerups[id] = pu;
      const { points, streak } = scoreAnswer({
        correct,
        answerMs: a?.ms ?? 0,
        windowMs: g.settings.answerSeconds * 1000,
        streak: p.streak,
        powerup: pu,
      });
      const before = p.points;
      p.points = Math.max(0, p.points + points);
      const actualDelta = p.points - before;
      p.streak = streak;
      p.bestStreak = Math.max(p.bestStreak, streak);
      p.lastGain = actualDelta;
      gains[id] = actualDelta;
      if (pu === "double" && actualDelta > p.gamblerGain) {
        p.gamblerGain = actualDelta;
      }
      if (correct && a) {
        correctCount++;
        p.correct++;
        p.correctMs += a.ms;
        p.fastestMs = p.fastestMs === null ? a.ms : Math.min(p.fastestMs, a.ms);
        if (!fastest || a.ms < fastest.ms) fastest = { userId: id, ms: a.ms };
      }
    }

    // DJ-Pick bonus: reward a well-calibrated track when some, but not all, players guess right.
    if (round.djId && correctCount > 0 && correctCount < g.eligible.size) {
      const dj = g.players.get(round.djId);
      if (dj) {
        dj.points += DJ_BONUS_POINTS;
        dj.lastGain = DJ_BONUS_POINTS;
        dj.djPoints += DJ_BONUS_POINTS;
        gains[round.djId] = DJ_BONUS_POINTS;
      }
    }

    // Record cumulative score history for every player and per-round summary.
    for (const p of g.players.values()) {
      const hist = g.scoreHistory.get(p.id) ?? [];
      hist.push(p.points);
      g.scoreHistory.set(p.id, hist);
    }
    const track = revealTrack(round);
    g.roundSummaries.push({
      track,
      correctCount,
      eligibleCount: g.eligible.size,
      fastest,
      ...(round.djId ? { djId: round.djId } : {}),
    });

    g.played.push(round);
    this.remember(g, round);
    g.phase = "reveal";
    g.reveal = {
      correct: round.choices.correct,
      track,
      picks,
      gains,
      powerups,
      ...(round.djId ? { djId: round.djId } : {}),
    };
    g.startedAt = null;
    g.endsAt = null;
    this.arm(g, this.t.revealMs, () => void this.serial(g, () => this.nextRound(g)));
    this.changed(g);
    // The next round goes behind this one now: the music server opens it during the reveal.
    await this.queueUpTo(g, g.index + 2, "PLACEMENT_END");
  }

  private async nextRound(g: Game): Promise<void> {
    if (!this.alive(g) || g.phase !== "reveal") return;
    if (g.played.length >= g.total || (g.index + 1 >= g.rounds.length && !this.morePossible(g))) {
      await this.finish(g);
      return;
    }
    if (g.held === g.index + 1) {
      // Its track is already the current one, paused.
      g.held = null;
      try {
        await this.d.music.resume(g.guildId);
      } catch (err) {
        this.d.log.warn({ err, guildId: g.guildId }, "quiz: held round could not resume, replacing it");
        await this.replaceAndLoad(g, g.index + 1);
        return;
      }
      await this.beginRound(g, g.index + 1);
      return;
    }
    g.phase = "loading";
    g.reveal = null;
    this.arm(g, this.t.loadTimeoutMs, () => void this.serial(g, () => this.loadTimedOut(g)));
    this.changed(g);
    // The next round waits at the queue front, already opened: skipping to it is near instant.
    await this.d.music.skip(g.guildId).catch((err: unknown) => this.d.log.warn({ err, guildId: g.guildId }, "quiz: could not skip to the next round"));
  }

  /** Drop a round that failed to start/resume and load the next prepared one instead of opening in silence. */
  private async replaceAndLoad(g: Game, dropIndex: number): Promise<void> {
    if (!this.alive(g)) return;
    if (g.phase === "guessing" && dropIndex === g.index) {
      for (const id of g.eligible) {
        const p = g.players.get(id);
        if (p && p.rounds > 0) p.rounds--;
      }
      g.eligible = new Set();
      g.answers = new Map();
      g.startedAt = null;
      g.endsAt = null;
    }
    if (dropIndex < g.rounds.length) {
      g.rounds.splice(dropIndex, 1);
      if (dropIndex < g.queued) g.queued--;
      this.shrinkIfShort(g);
      void this.prepareMore(g);
    }
    if (dropIndex <= g.index) g.index = dropIndex - 1;
    if (g.played.length >= g.total || (dropIndex >= g.rounds.length && !this.morePossible(g))) {
      await this.finish(g);
      return;
    }
    g.phase = "loading";
    g.reveal = null;
    g.held = null;
    this.arm(g, this.t.loadTimeoutMs, () => void this.serial(g, () => this.loadTimedOut(g)));
    this.changed(g);
    await this.queueUpTo(g, dropIndex + 1, "PLACEMENT_NOW");
  }

  /** A quiz track failed: drop its round; the music server moves on to the next queued one by itself. */
  private async roundFailed(g: Game, url: string, message = ""): Promise<void> {
    if (!this.alive(g)) return;
    if (message === YOUTUBE_BLOCKED_MESSAGE) {
      // No round can play until the block passes (everybody gets a notice about it).
      await this.end(g.guildId, "youtube_blocked");
      return;
    }
    const at = g.rounds.findIndex((r, i) => i >= g.index && r.track.url === url);
    if (at < 0) return;
    this.d.log.info({ guildId: g.guildId, url, round: at + 1 }, "quiz: a round's track failed, replacing it");
    // A round being heard is started again once; if it failed before ever becoming playable and
    // nobody has answered yet, replace it with a spare round instead of playing in silence.
    if (at === g.index && g.phase !== "countdown") {
      if (g.phase === "guessing" && g.answers.size === 0 && isStartupFailure(message)) {
        await this.replaceAndLoad(g, at);
        return;
      }
      await this.restartIfGuessing(g, url);
      return;
    }
    if (g.held === at) g.held = null;
    else if (g.held !== null && g.held > at) g.held--;
    g.rounds.splice(at, 1);
    if (at < g.queued) g.queued--;
    this.shrinkIfShort(g);
    void this.prepareMore(g);
    if (g.phase === "countdown") {
      // The first round failed before anybody heard it: the next one takes its place, paused.
      await this.queueUpTo(g, 1, "PLACEMENT_NOW");
      await this.d.music.pause(g.guildId).catch(() => undefined);
    } else {
      // Whatever plays next takes this round's number.
      await this.queueUpTo(g, g.index + 2, "PLACEMENT_END");
    }
    this.changed(g);
  }

  /** The round's track never started: play the next prepared one in its place. */
  private async loadTimedOut(g: Game): Promise<void> {
    if (!this.alive(g) || g.phase !== "loading") return;
    const next = g.index + 1;
    if (next >= g.rounds.length && g.preparing) {
      // Still being prepared (a slow source): keep waiting for it.
      this.arm(g, this.t.loadTimeoutMs, () => void this.serial(g, () => this.loadTimedOut(g)));
      return;
    }
    this.d.log.warn({ guildId: g.guildId, round: next + 1 }, "quiz: a round did not start in time");
    if (next < g.rounds.length) {
      g.rounds.splice(next, 1);
      if (next < g.queued) g.queued--;
      this.shrinkIfShort(g);
    }
    void this.prepareMore(g);
    if (g.played.length >= g.total || (next >= g.rounds.length && !this.morePossible(g))) {
      await this.finish(g);
      return;
    }
    this.arm(g, this.t.loadTimeoutMs, () => void this.serial(g, () => this.loadTimedOut(g)));
    await this.queueUpTo(g, next + 1, "PLACEMENT_NOW");
  }

  private async finish(g: Game): Promise<void> {
    g.phase = "results";
    g.reveal = null;
    g.startedAt = null;
    g.endsAt = null;
    g.results = this.results(g);
    this.record(g);
    this.arm(g, this.t.resultsMs, () => void this.end(g.guildId, "results_done"));
    this.d.log.info({ guildId: g.guildId, game: g.id, rounds: g.played.length, players: g.players.size }, "quiz: finished");
    this.changed(g);
    await this.d.handBack(g.guildId).catch((err: unknown) => this.d.log.warn({ err, guildId: g.guildId }, "quiz: could not give playback back"));
  }

  // ---- preparation -----------------------------------------------------------------------------

  /** Prepare candidates until the game has its rounds and spares (one batch at a time per game). */
  private async prepareMore(g: Game): Promise<void> {
    if (g.preparing) return;
    g.preparing = true;
    try {
      while (this.alive(g) && g.phase !== "results" && g.rounds.length < this.prepareTarget(g) && g.pending.length > 0) {
        const wanted = this.prepareTarget(g) - g.rounds.length;
        const batch = g.pending.splice(0, Math.min(g.rounds.length === 0 ? FIRST_BATCH : BATCH, wanted));
        const started = this.now();
        const urls = await Promise.all(batch.map((c) => (c.searchQuery ? this.matchUrl(c.searchQuery) : Promise.resolve(c.url))));
        const matched = urls.filter((u): u is string => u !== null);
        let prepared: Awaited<ReturnType<MusicApi["prepare"]>>;
        try {
          prepared = matched.length > 0 ? await this.d.music.prepare(matched) : [];
        } catch (err) {
          this.d.log.warn({ err, guildId: g.guildId }, "quiz: prepare failed");
          continue; // those candidates are lost; try the next ones
        }
        const byUrl = new Map(prepared.map((p) => [p.url, p]));
        const built = await Promise.all(
          batch.map((c, i) => {
            const p = urls[i] ? byUrl.get(urls[i]) : undefined;
            return p?.playable && p.track ? this.buildRound(g, c, p.track) : Promise.resolve(null);
          }),
        );
        if (!this.alive(g)) return;
        for (const r of built) if (r) this.accept(g, r);
        this.releaseDeferred(g);
        this.d.log.info({ guildId: g.guildId, batch: batch.length, ready: g.rounds.length, ms: this.now() - started }, "quiz: prepared");
        this.changed(g);
        // A round that became ready while the game waits for it goes into the queue now.
        if (g.phase === "reveal" || g.phase === "loading") {
          await this.serial(g, () => this.queueUpTo(g, g.index + 2, "PLACEMENT_END"));
        }
      }
      if (this.alive(g) && g.pending.length === 0) {
        this.releaseDeferred(g);
        this.shrinkIfShort(g);
      }
    } finally {
      g.preparing = false;
    }
  }

  /** How many rounds should be prepared by now: the ones played, the current one and the lookahead. */
  private prepareTarget(g: Game): number {
    return Math.min(g.total + SPARE_ROUNDS, g.index + 1 + LOOKAHEAD_ROUNDS);
  }

  private async matchUrl(query: string): Promise<string | null> {
    if (!this.d.match) return null;
    return this.d.match(query).catch(() => null);
  }

  private async buildRound(g: Game, c: QuizCandidate, prepared: TrackInfo): Promise<Round | null> {
    // The source's own cover first, like the distractors': a video frame among album covers stands out.
    // Looked up before the name is known to the other rounds being built, which may offer it as a distractor.
    const cover = c.thumbnailUrl || (g.settings.questionType === "song" ? await this.lookUpCover(c.url) : "");
    // Metadata known up front (Spotify) wins over yt-dlp's, which wins over parsing the title.
    const name = quizName({
      title: prepared.title || c.title,
      artist: c.artist || prepared.artist,
      trackName: c.trackName || prepared.trackName,
      channel: prepared.channel || c.channel,
      thumbnailUrl: cover || prepared.thumbnailUrl,
    });
    g.names.set(c.url, name);
    // A confident name always has a clean artist, from metadata or parsed from "Artist - Song": both question types can ask about it.
    if (!name.confident) return null;
    const durationMs = prepared.durationMs || c.durationMs;
    const track: TrackInfo = {
      id: "",
      title: prepared.title || c.title,
      url: prepared.url || c.url,
      durationMs,
      requestedBy: QUIZ_REQUESTER,
      thumbnailUrl: prepared.thumbnailUrl || c.thumbnailUrl,
      artist: prepared.artist ?? "",
      trackName: prepared.trackName ?? "",
      channel: prepared.channel ?? "",
    };
    // Both modes use the lyrics: they tell where the singing starts. Without them a mixed game asks
    // for the middle of the song (the start of a music video is often talk, noise or a long intro).
    const lyrics: LyricLine[] | null = this.d.lyrics ? await this.d.lyrics(track).catch(() => null) : null;
    const clipMode: ClipMode = g.settings.mode !== "mixed" ? g.settings.mode : lyrics?.length && this.random() < 0.5 ? "intro" : "chorus";
    const needMs = g.settings.answerSeconds * 1000 + this.t.revealMs + 2_000;
    const clip = planClip(clipMode, durationMs, needMs, lyrics, this.random);
    const pool = [...g.names.entries()].filter(([url]) => url !== c.url).map(([, n]) => n);
    const choices = pickChoices(name, pool, g.source.backup ?? [], this.random, g.settings.questionType, g.shown);
    if (!choices) return null;
    if (g.settings.questionType === "song") await this.coverChoices(g, choices.choices);
    // Artist rounds show the artist as the choice's title: either way the title is the name key.
    choices.choices.forEach((ch, i) => i !== choices.correct && g.shown.add(titleKey(ch)));
    return {
      sourceUrl: c.url,
      track: { ...track, startPositionMs: clip.startMs, skipLeadingSilence: clip.skipSilence, openEarly: true },
      name,
      choices,
      clip,
      ...(c.djId ? { djId: c.djId } : {}),
    };
  }

  private async lookUpCover(url: string): Promise<string> {
    if (!this.d.cover) return "";
    return this.d.cover(url).catch(() => "");
  }

  /**
   * Covers for the distractors their source listed without one (remembered for later rounds). The
   * choices show covers only when every one of them has one: the answer, the song being played, is
   * the one most likely to have a cover, so a lone cover would give it away.
   */
  private async coverChoices(g: Game, choices: Choice[]): Promise<void> {
    if (this.d.cover && choices.some((ch) => !ch.thumbnailUrl)) {
      const urlOf = new Map<string, string>();
      for (const [url, n] of g.names) urlOf.set(songKey(n), url);
      await Promise.all(
        choices.map(async (ch) => {
          const url = ch.thumbnailUrl ? undefined : urlOf.get(songKey(ch));
          if (!url) return;
          const cover = await this.lookUpCover(url);
          if (!cover) return;
          ch.thumbnailUrl = cover;
          const known = g.names.get(url);
          if (known) known.thumbnailUrl = cover;
        }),
      );
    }
    if (choices.some((ch) => !ch.thumbnailUrl)) for (const ch of choices) delete ch.thumbnailUrl;
  }

  /** Fewer playable rounds than planned and nothing left to prepare: play what there is, or stop. */
  private shrinkIfShort(g: Game): void {
    if (g.rounds.length >= g.total || g.pending.length > 0) return;
    if (g.source.djMode && g.phase === "lobby") return;
    const playable = Math.max(g.rounds.length, g.played.length);
    if (playable < MIN_ROUNDS && g.phase === "lobby") {
      this.d.log.warn({ guildId: g.guildId, ready: g.rounds.length, questionType: g.settings.questionType }, "quiz: not enough playable tracks");
      this.d.notEnough?.(g.guildId, g.settings.questionType);
      void this.end(g.guildId, "not_enough_playable");
      return;
    }
    g.total = Math.max(g.played.length, Math.min(g.total, g.rounds.length));
  }

  /**
   * The order candidates are prepared in: songs this guild's games never asked about first, then the
   * others from the longest ago; clean titles before less certain ones (yt-dlp metadata may still
   * rescue those) in both. Guess-the-Artist spreads the artists: one song of each before a second one.
   */
  private playOrder(guildId: string, list: readonly QuizCandidate[], names: ReadonlyMap<string, QuizName>, questionType: QuizQuestionType): QuizCandidate[] {
    let recent = new Map<string, number>();
    try {
      recent = this.d.stats.recentlyPlayed(guildId);
    } catch (err) {
      this.d.log.warn({ err, guildId }, "quiz: could not read the songs asked about before");
    }
    const lastAsked = new Map(list.map((c) => [c, Math.max(-1, ...playedKeys(c.url, names.get(c.url)!).map((k) => recent.get(k) ?? -1))]));
    const confident = (c: QuizCandidate) => names.get(c.url)!.confident;
    const never = list.filter((c) => lastAsked.get(c)! < 0);
    const asked = shuffled(
      list.filter((c) => lastAsked.get(c)! >= 0),
      this.random,
    ).sort((a, b) => lastAsked.get(a)! - lastAsked.get(b)!);
    const ordered = [
      ...shuffled(never.filter(confident), this.random),
      ...shuffled(
        never.filter((c) => !confident(c)),
        this.random,
      ),
      ...asked.filter(confident),
      ...asked.filter((c) => !confident(c)),
    ];
    if (questionType !== "artist") return ordered;
    const count = new Map<string, number>();
    const turn = new Map(
      ordered.map((c) => {
        const k = artistKey(names.get(c.url)!);
        const n = k ? (count.get(k) ?? 0) : 0;
        if (k) count.set(k, n + 1);
        return [c, n];
      }),
    );
    return ordered.sort((a, b) => turn.get(a)! - turn.get(b)!);
  }

  /** Add a built round, unless its song is already in the game; Guess-the-Artist holds back an artist that already is an answer. */
  private accept(g: Game, r: Round): void {
    const key = songKey(r.name);
    const have = [...g.rounds, ...g.deferred];
    if (have.some((x) => x.sourceUrl === r.sourceUrl || x.track.url === r.track.url || (key && songKey(x.name) === key))) return;
    if (g.settings.questionType === "artist" && !g.artistRepeat && g.rounds.some((x) => artistKey(x.name) === artistKey(r.name))) {
      g.deferred.push(r);
      return;
    }
    g.rounds.push(r);
  }

  /** Guess-the-Artist: once no candidate left can bring another artist, the held-back rounds are used after all. */
  private releaseDeferred(g: Game): void {
    if (g.artistRepeat || g.settings.questionType !== "artist") return;
    const used = new Set(g.rounds.map((r) => artistKey(r.name)));
    const another = g.pending.some((c) => {
      const k = artistKey(g.names.get(c.url) ?? quizName(c));
      return !k || !used.has(k);
    });
    if (another) return;
    g.artistRepeat = true;
    g.rounds.push(...g.deferred);
    g.deferred = [];
  }

  /** A round was played: later games ask about other songs first. */
  private remember(g: Game, r: Round): void {
    try {
      this.d.stats.recordPlayed(g.guildId, [...new Set([...playedKeys(r.sourceUrl, r.name), `url:${r.track.url}`])], this.now());
    } catch (err) {
      this.d.log.warn({ err, guildId: g.guildId }, "quiz: could not remember the song");
    }
  }

  // ---- music -----------------------------------------------------------------------------------

  /** Send the rounds not yet in the music server's queue, up to (not including) round index `upTo`. */
  private async queueUpTo(g: Game, upTo: number, placement: "PLACEMENT_NOW" | "PLACEMENT_END"): Promise<void> {
    if (!this.alive(g)) return;
    const from = g.queued;
    const tracks = g.rounds.slice(from, Math.min(upTo, g.total)).map((r) => r.track);
    if (tracks.length === 0) return;
    await this.d.music.enqueueTracks(g.guildId, tracks, placement, "");
    g.queued = from + tracks.length;
  }

  // ---- helpers ---------------------------------------------------------------------------------

  private canStart(g: Game): boolean {
    return g.phase === "lobby" && g.rounds.length >= Math.min(READY_TO_START, g.total);
  }

  private everybodyAnswered(g: Game): boolean {
    const round = g.rounds[g.index];
    const able = [...g.players.keys()].filter((id) => this.d.inVoice(g.guildId, id) && (!round?.djId || round.djId !== id));
    return able.length > 0 && able.every((id) => g.answers.has(id));
  }

  /** More rounds may still become ready. */
  private morePossible(g: Game): boolean {
    return g.preparing || g.pending.length > 0;
  }

  private roundIndexOf(g: Game, url: string): number | null {
    const at = g.rounds.findIndex((r, i) => i > g.index && r.track.url === url);
    return at < 0 ? null : at;
  }

  private alive(g: Game): boolean {
    return this.games.get(g.guildId) === g;
  }

  private arm(g: Game, ms: number, run: () => void): void {
    this.clearTimer(g);
    g.timer = setTimeout(run, Math.max(0, ms));
    g.timer.unref?.();
  }

  private clearTimer(g: Game): void {
    if (g.timer) clearTimeout(g.timer);
    g.timer = undefined;
  }

  /** Run a step after the game's earlier ones (music calls must not interleave). */
  private serial(g: Game, run: () => Promise<void>): Promise<void> {
    g.chain = g.chain.then(run).catch((err: unknown) => this.d.log.warn({ err, guildId: g.guildId }, "quiz: step failed"));
    return g.chain;
  }

  private changed(g: Game): void {
    if (this.alive(g)) this.d.onChange(g.guildId, this.publicState(g));
  }

  private results(g: Game): QuizResults {
    const players = [...g.players.values()];
    let fastest: QuizResults["fastest"] = null;
    let longestStreak: QuizResults["longestStreak"] = null;
    let bestGambler: { userId: string; value: number } | null = null;
    let bestDj: { userId: string; value: number } | null = null;
    for (const p of players) {
      if (p.fastestMs !== null && (!fastest || p.fastestMs < fastest.ms)) fastest = { userId: p.id, ms: p.fastestMs };
      if (p.bestStreak >= 2 && (!longestStreak || p.bestStreak > longestStreak.streak)) longestStreak = { userId: p.id, streak: p.bestStreak };
      if (p.gamblerGain > 0 && (!bestGambler || p.gamblerGain > bestGambler.value)) bestGambler = { userId: p.id, value: p.gamblerGain };
      if (p.djPoints > 0 && (!bestDj || p.djPoints > bestDj.value)) bestDj = { userId: p.id, value: p.djPoints };
    }
    const awards: QuizAward[] = [];
    if (bestGambler) awards.push({ kind: "gambler", userId: bestGambler.userId, value: bestGambler.value });
    const ranked = [...players].sort((a, b) => b.points - a.points);
    if (ranked.length >= 2 && ranked[0]!.points > 0) {
      const gap = ranked[0]!.points - ranked[1]!.points;
      if (gap > 0 && gap <= 500) awards.push({ kind: "close_second", userId: ranked[1]!.id, value: gap });
    }
    if (bestDj) awards.push({ kind: "best_dj", userId: bestDj.userId, value: bestDj.value });

    const scoreHistory: Record<string, number[]> = {};
    for (const p of players) scoreHistory[p.id] = g.scoreHistory.get(p.id) ?? [];

    return {
      fastest,
      longestStreak,
      perfect: players.filter((p) => p.rounds > 0 && p.correct === p.rounds).map((p) => p.id),
      tracks: g.played.map(revealTrack),
      scoreHistory,
      rounds: g.roundSummaries,
      awards,
    };
  }

  /** Long-term stats, for games of two players or more. */
  private record(g: Game): void {
    const players = [...g.players.values()].filter((p) => p.rounds > 0);
    if (players.length < 2) return;
    const top = Math.max(...players.map((p) => p.points));
    const results: QuizGameResult[] = players.map((p) => ({
      userId: p.id,
      points: p.points,
      won: top > 0 && p.points === top,
      rounds: p.rounds,
      correct: p.correct,
      correctMs: p.correctMs,
      bestStreak: p.bestStreak,
    }));
    try {
      this.d.stats.recordGame(g.guildId, results, this.now());
    } catch (err) {
      this.d.log.warn({ err, guildId: g.guildId }, "quiz: could not record the game");
    }
  }

  private publicState(g: Game): QuizPublicState {
    const round = g.phase === "guessing" || g.phase === "loading" || g.phase === "reveal" ? g.rounds[g.index] : undefined;
    const players: QuizStanding[] = [...g.players.values()]
      .map((p) => ({
        id: p.id,
        name: p.name,
        ...(p.avatarUrl ? { avatarUrl: p.avatarUrl } : {}),
        points: p.points,
        streak: p.streak,
        lastGain: p.lastGain,
        answered: g.phase === "guessing" && g.answers.has(p.id),
        ...(g.source.djMode ? { djReady: Boolean(p.djCandidates?.length), ...(p.djLabel ? { djLabel: p.djLabel } : {}) } : {}),
      }))
      .sort((a, b) => b.points - a.points);
    return {
      id: g.id,
      phase: g.phase,
      hostId: g.hostId,
      settings: g.settings,
      sourceLabel: g.source.label,
      djMode: Boolean(g.source.djMode),
      total: g.total,
      ready: Math.min(g.rounds.length, g.total),
      canStart: this.canStart(g),
      round: g.phase === "lobby" ? 0 : g.index + 1,
      countdownEndsAt: g.countdownEndsAt,
      // The choices never say which one is right; that comes with the reveal (which keeps them, to show who picked what).
      question:
        round && (g.phase === "guessing" || g.phase === "reveal")
          ? {
              choices: round.choices.choices,
              startedAt: g.startedAt,
              endsAt: g.endsAt,
              answered: g.answers.size,
              eligible: g.eligible.size,
            }
          : null,
      reveal: g.phase === "reveal" ? g.reveal : null,
      results: g.phase === "results" ? g.results : null,
      players,
    };
  }
}

function newPlayer(p: QuizPlayerInfo): Player {
  return {
    ...p,
    points: 0,
    streak: 0,
    bestStreak: 0,
    lastGain: 0,
    rounds: 0,
    correct: 0,
    correctMs: 0,
    fastestMs: null,
    powerups: new Set(ALL_POWERUPS),
    gamblerGain: 0,
    djPoints: 0,
  };
}

/** The keys a song is remembered under: its url, and its name and artist (the same song under another url). */
function playedKeys(url: string, name: QuizName): string[] {
  const key = songKey(name);
  return key ? [`url:${url}`, `song:${key}`] : [`url:${url}`];
}

function isStartupFailure(message: string): boolean {
  return message === "playback failed before becoming playable" || message === "could not start playback";
}

function revealTrack(r: Round): QuizRevealTrack {
  return { title: r.name.title, artist: r.name.artist, url: r.track.url, thumbnailUrl: r.track.thumbnailUrl, durationMs: r.track.durationMs };
}
