import { pino } from "pino";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MusicEvent, PreparedTrack, TrackInfo } from "../musicClient.js";
import { YOUTUBE_BLOCKED_MESSAGE } from "../musicClient.js";
import { DEFAULT_TIMINGS, LOOKAHEAD_ROUNDS, QUIZ_REQUESTER, QuizEngine, type QuizCandidate, type QuizSettings, SPARE_ROUNDS } from "./engine.js";
import { quizName } from "./names.js";

const log = pino({ level: "silent" });
const G = "g1";
const url = (i: number | string) => `https://www.youtube.com/watch?v=v${i}`;
const SETTINGS: QuizSettings = { rounds: 5, answerSeconds: 10, mode: "intro" };
const ANSWER_MS = SETTINGS.answerSeconds * 1000;

/** Songs with clean metadata; `bad` ones are unplayable, `vague` ones have no usable name. */
function candidates(n: number, opts: { bad?: number[]; vague?: number[] } = {}): QuizCandidate[] {
  return Array.from({ length: n }, (_, i) => ({
    url: opts.bad?.includes(i) ? `${url(i)}&bad` : url(i),
    title: opts.vague?.includes(i) ? `Some upload ${i} (live) | whatever` : `Artist ${i} - Song ${i}`,
    durationMs: 200_000,
    thumbnailUrl: "",
    ...(opts.vague?.includes(i) ? {} : { artist: `Artist ${i}`, trackName: `Song ${i}` }),
  }));
}

function setup(
  opts: {
    inVoice?: string[];
    prepareDelayMs?: number;
    match?: (query: string) => Promise<string | null>;
    cover?: (url: string) => Promise<string>;
    played?: Map<string, number>;
    prepareTitle?: (url: string) => string;
    prepareThumb?: (url: string) => string;
  } = {},
) {
  const voice = new Set(opts.inVoice ?? ["host", "p2"]);
  const queued: TrackInfo[] = [];
  const music = {
    prepare: vi.fn(async (urls: string[]): Promise<PreparedTrack[]> => {
      if (opts.prepareDelayMs) await new Promise((r) => setTimeout(r, opts.prepareDelayMs));
      return urls.map((u) =>
        u.includes("bad") ? { url: u, playable: false } : { url: u, playable: true, track: { id: "", title: opts.prepareTitle?.(u) ?? "x", url: u, durationMs: 180_000, requestedBy: "", thumbnailUrl: opts.prepareThumb?.(u) ?? "" } },
      );
    }),
    enqueueTracks: vi.fn(async (_g: string, tracks: TrackInfo[], ..._rest: unknown[]) => {
      queued.push(...tracks);
      return { track: tracks[0]!, position: 1, added: tracks.length, skipped: 0, playlistTitle: "" };
    }),
    skip: vi.fn(async (_g: string) => ({})),
    pause: vi.fn(async (_g: string) => undefined),
    resume: vi.fn(async (_g: string) => undefined),
  };
  const takeOver = vi.fn(async (_g: string) => undefined);
  const handBack = vi.fn(async (_g: string) => undefined);
  /** The guild's remembered songs (shared by the games of one setup, as the database is). */
  const played = opts.played ?? new Map<string, number>();
  const stats = {
    recordGame: vi.fn(),
    recentlyPlayed: vi.fn((_g: string) => new Map(played)),
    recordPlayed: vi.fn((_g: string, keys: readonly string[], at: number) => {
      for (const k of keys) played.set(k, at);
    }),
  };
  const notEnough = vi.fn();
  const onChange = vi.fn();
  const engine = new QuizEngine({
    music,
    takeOver,
    handBack,
    stats,
    notEnough,
    inVoice: (_g, id) => voice.has(id),
    onChange,
    log,
    random: () => 0, // no shuffling; the answer is always choice 0
    ...(opts.match ? { match: opts.match } : {}),
    ...(opts.cover ? { cover: opts.cover } : {}),
  });
  const started = (track: TrackInfo): MusicEvent => ({ seq: 0, guildId: G, trackStarted: { track: { ...track, id: "q" } } });
  const failed = (track: TrackInfo): MusicEvent => ({ seq: 0, guildId: G, trackError: { track: { ...track, id: "q" }, message: "boom" } });
  return { engine, music, takeOver, handBack, stats, notEnough, played, onChange, voice, queued, started, failed };
}

type Setup = ReturnType<typeof setup>;
const flush = () => vi.advanceTimersByTimeAsync(0);

/** Create a game with the host and p2, prepare it and start it, up to the first question. */
async function playing(s: Setup, n = 12) {
  expect(s.engine.create(G, { id: "host", name: "Host" }, SETTINGS, { label: "Charts", candidates: candidates(n) }).ok).toBe(true);
  await flush();
  expect(s.engine.join(G, { id: "p2", name: "P2" })).toEqual({ ok: true });
  expect(await s.engine.start(G, "host")).toEqual({ ok: true });
  await vi.advanceTimersByTimeAsync(DEFAULT_TIMINGS.countdownMs);
  expect(s.engine.state(G)?.phase).toBe("guessing");
}

/** Reveal by timeout, then move on and let the next queued round start. */
async function nextRound(s: Setup) {
  const before = s.engine.state(G)!.round;
  if (s.engine.state(G)?.phase === "guessing") await vi.advanceTimersByTimeAsync(ANSWER_MS);
  await vi.advanceTimersByTimeAsync(DEFAULT_TIMINGS.revealMs);
  if (s.engine.state(G)?.phase !== "loading") return;
  s.engine.onEvent(s.started(s.queued[before]!));
  await flush();
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("QuizEngine: lobby", () => {
  it("refuses a second game and sources too small for the rounds", () => {
    const s = setup();
    expect(s.engine.create(G, { id: "host", name: "H" }, SETTINGS, { label: "x", candidates: candidates(8) })).toEqual({ ok: false, reason: "not_enough_tracks", count: 8 });
    // Duplicates count once.
    expect(s.engine.create(G, { id: "host", name: "H" }, SETTINGS, { label: "x", candidates: [...candidates(8), ...candidates(8)] }).ok).toBe(false);
    expect(s.engine.create(G, { id: "host", name: "H" }, SETTINGS, { label: "x", candidates: candidates(9) }).ok).toBe(true);
    expect(s.engine.create(G, { id: "host", name: "H" }, SETTINGS, { label: "x", candidates: candidates(9) })).toEqual({ ok: false, reason: "already_active" });
  });

  it("prepares a small first batch, prioritizing clean titles and skipping unplayable ones", async () => {
    const s = setup({ prepareDelayMs: 1000 });
    s.engine.create(G, { id: "host", name: "H" }, SETTINGS, { label: "x", candidates: candidates(14, { bad: [1, 5], vague: [2, 3, 4] }) });
    await flush();
    expect(s.music.prepare).toHaveBeenCalledTimes(1);
    const firstBatch = s.music.prepare.mock.calls[0]![0];
    expect(firstBatch).toHaveLength(4);
    // Clean titles are sent first, so vague uploads do not waste the first batch.
    for (const v of [2, 3, 4]) expect(firstBatch).not.toContain(url(v));
    expect(s.engine.state(G)).toMatchObject({ phase: "lobby", ready: 0, canStart: false });
    expect(await s.engine.start(G, "host")).toEqual({ ok: false, reason: "not_ready" });

    await vi.advanceTimersByTimeAsync(1000);
    // Two of the four in the first batch were unplayable: 2 ready, not yet startable.
    expect(s.engine.state(G)).toMatchObject({ ready: 2, canStart: false });
    await vi.advanceTimersByTimeAsync(1000);
    // Only the 2 missing for the lookahead are prepared next; the rest wait for the game.
    expect(s.music.prepare.mock.calls[1]![0]).toHaveLength(LOOKAHEAD_ROUNDS - 2);
    expect(s.engine.state(G)).toMatchObject({ ready: LOOKAHEAD_ROUNDS, canStart: true });
    await vi.advanceTimersByTimeAsync(5000);
    expect(s.music.prepare).toHaveBeenCalledTimes(2);
  });

  it("only lets players in the voice channel join, and only the host start", async () => {
    const s = setup({ inVoice: ["host", "p2"] });
    s.engine.create(G, { id: "host", name: "H" }, SETTINGS, { label: "x", candidates: candidates(12) });
    await flush();
    expect(s.engine.join(G, { id: "away", name: "A" })).toEqual({ ok: false, reason: "not_in_voice" });
    expect(s.engine.join(G, { id: "p2", name: "P2" })).toEqual({ ok: true });
    expect(await s.engine.start(G, "p2")).toEqual({ ok: false, reason: "not_host" });
    expect(s.engine.state(G)!.players.map((p) => p.id)).toEqual(["host", "p2"]);
  });

  it("closes a lobby nobody starts", async () => {
    const s = setup();
    s.engine.create(G, { id: "host", name: "H" }, SETTINGS, { label: "x", candidates: candidates(12) });
    await vi.advanceTimersByTimeAsync(DEFAULT_TIMINGS.lobbyIdleMs);
    expect(s.engine.has(G)).toBe(false);
    expect(s.onChange).toHaveBeenLastCalledWith(G, null);
    expect(s.handBack).not.toHaveBeenCalled();
  });

  it("ends a lobby whose source has too few playable songs", async () => {
    const s = setup();
    s.engine.create(G, { id: "host", name: "H" }, SETTINGS, { label: "x", candidates: candidates(9, { bad: [0, 1, 2, 3, 4, 5, 6] }) });
    await flush();
    expect(s.engine.has(G)).toBe(false);
    expect(s.notEnough).toHaveBeenCalledWith(G, "song");
  });
});

describe("QuizEngine: playing", () => {
  it("takes over playback, queues the first round paused and opens it after the countdown", async () => {
    const s = setup();
    s.engine.create(G, { id: "host", name: "H" }, SETTINGS, { label: "x", candidates: candidates(12) });
    await flush();
    await s.engine.start(G, "host");
    expect(s.takeOver).toHaveBeenCalledWith(G);
    expect(s.music.enqueueTracks).toHaveBeenCalledTimes(1);
    expect(s.music.enqueueTracks.mock.calls[0]![2]).toBe("PLACEMENT_NOW");
    expect(s.queued[0]).toMatchObject({ requestedBy: QUIZ_REQUESTER, startPositionMs: 0, skipLeadingSilence: true, openEarly: true });
    expect(s.music.pause).toHaveBeenCalled();
    expect(s.engine.state(G)).toMatchObject({ phase: "countdown", round: 1 });
    expect(s.engine.isPlaying(G)).toBe(true);
    expect(await s.engine.start(G, "host")).toEqual({ ok: false, reason: "wrong_phase" });

    await vi.advanceTimersByTimeAsync(DEFAULT_TIMINGS.countdownMs);
    expect(s.music.resume).toHaveBeenCalled();
    const state = s.engine.state(G)!;
    expect(state).toMatchObject({ phase: "guessing", round: 1, question: { answered: 0, eligible: 1 } });
    expect(state.question!.choices).toHaveLength(4);
    // Nothing waits behind a round being guessed: no other song can slide in.
    expect(s.music.enqueueTracks).toHaveBeenCalledTimes(1);

    // The reveal puts the next round behind it, so the music server opens it just before it is due.
    await vi.advanceTimersByTimeAsync(ANSWER_MS);
    expect(s.engine.state(G)!.phase).toBe("reveal");
    expect(s.music.enqueueTracks).toHaveBeenCalledTimes(2);
    expect(s.music.enqueueTracks.mock.calls[1]![2]).toBe("PLACEMENT_END");
    expect(s.queued).toHaveLength(2);
  });

  it("never shows the answer before the reveal", async () => {
    const s = setup();
    await playing(s);
    const json = JSON.stringify(s.engine.state(G));
    expect(json).not.toContain("watch?v=");
    expect(json).not.toContain('"correct"');
    expect(s.engine.state(G)!.reveal).toBeNull();
  });

  it("scores answers, reveals once everybody answered and remembers each viewer's pick", async () => {
    const s = setup();
    await playing(s);
    expect(s.engine.answer(G, "outsider", 1, 0)).toEqual({ ok: false, reason: "not_player" });
    expect(s.engine.answer(G, "host", 2, 0)).toEqual({ ok: false, reason: "bad_round" });
    expect(s.engine.answer(G, "host", 1, 4)).toEqual({ ok: false, reason: "bad_round" });

    expect(s.engine.answer(G, "host", 1, 0)).toEqual({ ok: true });
    expect(s.engine.answer(G, "host", 1, 1)).toEqual({ ok: false, reason: "already_answered" });
    expect(s.engine.myAnswer(G, "host")).toBe(0);
    expect(s.engine.myAnswer(G, "p2")).toBeNull();
    expect(s.engine.state(G)!.question).toMatchObject({ answered: 1, eligible: 2 });
    expect(s.engine.state(G)!.players.find((p) => p.id === "host")!.answered).toBe(true);

    await vi.advanceTimersByTimeAsync(5000);
    expect(s.engine.answer(G, "p2", 1, 2)).toEqual({ ok: true });
    await flush();
    const state = s.engine.state(G)!;
    expect(state.phase).toBe("reveal");
    expect(state.reveal).toMatchObject({ correct: 0, gains: { host: 1000, p2: 0 }, track: { url: s.queued[0]!.url } });
    expect(state.reveal!.picks[0]).toEqual(["host"]);
    expect(state.reveal!.picks[2]).toEqual(["p2"]);
    // The choices stay up with the answer, so the picks can be shown under them.
    expect(state.question?.choices).toHaveLength(4);
    expect(state.players.map((p) => [p.id, p.points, p.streak])).toEqual([
      ["host", 1000, 1],
      ["p2", 0, 0],
    ]);
  });

  it("reveals when time is up and gives points by speed", async () => {
    const s = setup();
    await playing(s);
    await vi.advanceTimersByTimeAsync(ANSWER_MS / 2);
    s.engine.answer(G, "host", 1, 0);
    await vi.advanceTimersByTimeAsync(ANSWER_MS / 2 - 1);
    expect(s.engine.state(G)!.phase).toBe("guessing");
    await vi.advanceTimersByTimeAsync(1);
    const state = s.engine.state(G)!;
    expect(state.phase).toBe("reveal");
    expect(state.reveal!.gains.host).toBeGreaterThan(500);
    expect(state.reveal!.gains.host).toBeLessThan(1000);
    expect(s.engine.answer(G, "p2", 1, 0)).toEqual({ ok: false, reason: "wrong_phase" });
  });

  it("skips to the next round after the reveal and opens it when its track starts", async () => {
    const s = setup();
    await playing(s);
    await vi.advanceTimersByTimeAsync(ANSWER_MS + DEFAULT_TIMINGS.revealMs);
    expect(s.music.skip).toHaveBeenCalledTimes(1);
    expect(s.engine.state(G)).toMatchObject({ phase: "loading", round: 1, reveal: null });
    // Unrelated tracks do not start a round.
    s.engine.onEvent(s.started({ ...s.queued[1]!, requestedBy: "u1" }));
    await flush();
    expect(s.engine.state(G)!.phase).toBe("loading");

    s.engine.onEvent(s.started(s.queued[1]!));
    await flush();
    expect(s.engine.state(G)).toMatchObject({ phase: "guessing", round: 2 });
    expect(s.queued).toHaveLength(2);
  });

  it("restarts the round's track once when it stops early while being guessed", async () => {
    const s = setup();
    await playing(s);
    const first = s.queued[0]!;
    s.engine.onEvent({ seq: 0, guildId: G, trackEnded: { track: { ...first, id: "q" }, reason: "FINISHED" } });
    await flush();
    expect(s.queued).toHaveLength(2);
    expect(s.music.enqueueTracks.mock.calls[1]![2]).toBe("PLACEMENT_NOW");
    expect(s.queued[1]).toMatchObject({ url: first.url, startPositionMs: first.startPositionMs, openEarly: false });
    // Its start does not change the round, and a second stop is not retried.
    s.engine.onEvent(s.started(s.queued[1]!));
    s.engine.onEvent(s.failed(first));
    await flush();
    expect(s.queued).toHaveLength(2);
    expect(s.engine.state(G)).toMatchObject({ phase: "guessing", round: 1 });
    // A skip (our own) is never restarted.
    await nextRound(s);
    s.engine.onEvent({ seq: 0, guildId: G, trackEnded: { track: { ...s.queued[2]!, id: "q" }, reason: "SKIPPED" } });
    await flush();
    expect(s.queued).toHaveLength(3);
  });

  it("holds the next round paused when its track starts before its turn, then resumes it", async () => {
    const s = setup();
    await playing(s);
    await vi.advanceTimersByTimeAsync(ANSWER_MS);
    expect(s.engine.state(G)!.phase).toBe("reveal");
    // The current track ends during the reveal and the music server moves on to the next round.
    s.engine.onEvent(s.started(s.queued[1]!));
    await flush();
    expect(s.music.pause).toHaveBeenCalledTimes(2); // the countdown, then this
    expect(s.engine.state(G)!.phase).toBe("reveal");
    await vi.advanceTimersByTimeAsync(DEFAULT_TIMINGS.revealMs);
    expect(s.music.skip).not.toHaveBeenCalled();
    expect(s.music.resume).toHaveBeenCalledTimes(2);
    expect(s.engine.state(G)).toMatchObject({ phase: "guessing", round: 2 });
  });

  it("plays every round, then shows results, records the game and gives playback back", async () => {
    const s = setup();
    await playing(s);
    for (let round = 1; round <= SETTINGS.rounds; round++) {
      expect(s.engine.state(G)!.round).toBe(round);
      s.engine.answer(G, "host", round, 0);
      s.engine.answer(G, "p2", round, round === 3 ? 1 : 0);
      await flush();
      await nextRound(s);
    }
    const state = s.engine.state(G)!;
    expect(state.phase).toBe("results");
    expect(s.engine.isPlaying(G)).toBe(false);
    expect(state.results!.tracks).toHaveLength(SETTINGS.rounds);
    expect(state.results!.perfect).toEqual(["host"]);
    expect(state.results!.longestStreak).toEqual({ userId: "host", streak: 5 });
    expect(s.handBack).toHaveBeenCalledTimes(1);
    // Never more rounds queued than the game plays.
    expect(s.queued).toHaveLength(SETTINGS.rounds);

    expect(s.stats.recordGame).toHaveBeenCalledTimes(1);
    const [guild, results] = s.stats.recordGame.mock.calls[0]!;
    expect(guild).toBe(G);
    expect(results).toEqual([
      expect.objectContaining({ userId: "host", won: true, rounds: 5, correct: 5, bestStreak: 5 }),
      expect.objectContaining({ userId: "p2", won: false, rounds: 5, correct: 4, bestStreak: 2 }),
    ]);

    await vi.advanceTimersByTimeAsync(DEFAULT_TIMINGS.resultsMs);
    expect(s.engine.has(G)).toBe(false);
    expect(s.handBack).toHaveBeenCalledTimes(1);
  });

  it("does not record games of a single player", async () => {
    const s = setup({ inVoice: ["host"] });
    s.engine.create(G, { id: "host", name: "H" }, SETTINGS, { label: "x", candidates: candidates(12) });
    await flush();
    await s.engine.start(G, "host");
    await vi.advanceTimersByTimeAsync(DEFAULT_TIMINGS.countdownMs);
    for (let i = 0; i < SETTINGS.rounds; i++) await nextRound(s);
    expect(s.engine.state(G)!.phase).toBe("results");
    expect(s.stats.recordGame).not.toHaveBeenCalled();
  });

  it("lets a new game replace one that only shows its results", async () => {
    const s = setup({ inVoice: ["host", "p2"] });
    s.engine.create(G, { id: "host", name: "H" }, SETTINGS, { label: "x", candidates: candidates(12) });
    await flush();
    await s.engine.start(G, "host");
    await vi.advanceTimersByTimeAsync(DEFAULT_TIMINGS.countdownMs);
    for (let i = 0; i < SETTINGS.rounds; i++) await nextRound(s);
    const finished = s.engine.state(G)!;
    expect(finished.phase).toBe("results");
    const created = s.engine.create(G, { id: "p2", name: "P2" }, SETTINGS, { label: "y", candidates: candidates(12) });
    expect(created.ok).toBe(true);
    const next = s.engine.state(G)!;
    expect(next.phase).toBe("lobby");
    expect(next.id).not.toBe(finished.id);
    expect(next.hostId).toBe("p2");
  });

  it("lets late joiners answer from the round they join, counting only that round", async () => {
    const s = setup({ inVoice: ["host", "p2", "late"] });
    await playing(s);
    expect(s.engine.state(G)!.question!.eligible).toBe(2);
    expect(s.engine.join(G, { id: "late", name: "L" })).toEqual({ ok: true });
    expect(s.engine.answer(G, "late", 1, 0)).toEqual({ ok: true });
    expect(s.engine.state(G)!.question!.eligible).toBe(3);
  });

  it("does not let players who left the voice channel answer", async () => {
    const s = setup();
    await playing(s);
    s.voice.delete("p2");
    expect(s.engine.answer(G, "p2", 1, 0)).toEqual({ ok: false, reason: "not_in_voice" });
    // Everybody still in voice answered: reveal at once.
    s.engine.answer(G, "host", 1, 0);
    await flush();
    expect(s.engine.state(G)!.phase).toBe("reveal");
  });
});

describe("QuizEngine: failures and endings", () => {
  it("replaces a queued round whose track fails before it is heard", async () => {
    const s = setup();
    await playing(s);
    await vi.advanceTimersByTimeAsync(ANSWER_MS); // the reveal queues round 2
    const broken = s.queued[1]!;
    s.engine.onEvent(s.failed(broken));
    await flush();
    expect(s.queued).toHaveLength(3);
    expect(s.queued[2]!.url).not.toBe(broken.url);
    await vi.advanceTimersByTimeAsync(DEFAULT_TIMINGS.revealMs);
    s.engine.onEvent(s.started(s.queued[2]!));
    await flush();
    expect(s.engine.state(G)).toMatchObject({ phase: "guessing", round: 2 });
  });

  it("plays on through a failure of the round being heard", async () => {
    const s = setup();
    await playing(s);
    s.engine.onEvent(s.failed(s.queued[0]!));
    await flush();
    expect(s.engine.state(G)).toMatchObject({ phase: "guessing", round: 1 });
    expect(s.queued).toHaveLength(2);
  });

  it("replaces a guessing round that fails before becoming playable when nobody has answered yet", async () => {
    const s = setup();
    await playing(s);
    await nextRound(s); // now guessing round 2
    const broken = s.queued[1]!;
    s.engine.onEvent({ seq: 0, guildId: G, trackError: { track: { ...broken, id: "q" }, message: "playback failed before becoming playable" } });
    await flush();
    expect(s.engine.state(G)!.phase).toBe("loading");
    expect(s.queued).toHaveLength(3);
    expect(s.queued[2]!.url).not.toBe(broken.url);
    expect(s.music.enqueueTracks).toHaveBeenLastCalledWith(G, [s.queued[2]], "PLACEMENT_NOW", "");
    s.engine.onEvent(s.started(s.queued[2]!));
    await flush();
    expect(s.engine.state(G)).toMatchObject({ phase: "guessing", round: 2 });
  });

  it("does not replace a guessing round on startup failure if somebody already answered", async () => {
    const s = setup();
    await playing(s);
    s.engine.join(G, { id: "p2", name: "P2" });
    await nextRound(s); // round 2 with 2 players
    const broken = s.queued[1]!;
    expect(s.engine.answer(G, "host", 2, 0)).toEqual({ ok: true });
    s.engine.onEvent({ seq: 0, guildId: G, trackError: { track: { ...broken, id: "q" }, message: "playback failed before becoming playable" } });
    await flush();
    expect(s.engine.state(G)).toMatchObject({ phase: "guessing", round: 2 });
    expect(s.queued[2]!.url).toBe(broken.url);
  });

  it("replaces a round that does not start in time", async () => {
    const s = setup();
    await playing(s);
    await vi.advanceTimersByTimeAsync(ANSWER_MS + DEFAULT_TIMINGS.revealMs + DEFAULT_TIMINGS.loadTimeoutMs);
    expect(s.music.enqueueTracks).toHaveBeenLastCalledWith(G, [s.queued[2]], "PLACEMENT_NOW", "");
    s.engine.onEvent(s.started(s.queued[2]!));
    await flush();
    expect(s.engine.state(G)).toMatchObject({ phase: "guessing", round: 2 });
  });

  it("replaces the first round instead of opening silently when resume fails after the countdown", async () => {
    const s = setup();
    s.engine.create(G, { id: "host", name: "H" }, SETTINGS, { label: "x", candidates: candidates(12) });
    await flush();
    await s.engine.start(G, "host");
    const dead = s.queued[0]!;
    s.music.resume.mockRejectedValueOnce(new Error("9 FAILED_PRECONDITION: nothing is playing"));
    await vi.advanceTimersByTimeAsync(DEFAULT_TIMINGS.countdownMs);
    expect(s.engine.state(G)!.phase).toBe("loading");
    expect(s.queued).toHaveLength(2);
    expect(s.queued[1]!.url).not.toBe(dead.url);
    expect(s.music.enqueueTracks).toHaveBeenLastCalledWith(G, [s.queued[1]], "PLACEMENT_NOW", "");
    s.engine.onEvent(s.started(s.queued[1]!));
    await flush();
    expect(s.engine.state(G)).toMatchObject({ phase: "guessing", round: 1 });
  });

  it("replaces a held round instead of opening silently when resume fails after the reveal", async () => {
    const s = setup();
    await playing(s);
    await vi.advanceTimersByTimeAsync(ANSWER_MS); // reveal queues round 2
    const held = s.queued[1]!;
    s.engine.onEvent(s.started(held)); // round 2 started early and is held paused
    await flush();
    s.music.resume.mockRejectedValueOnce(new Error("9 FAILED_PRECONDITION: nothing is playing"));
    await vi.advanceTimersByTimeAsync(DEFAULT_TIMINGS.revealMs);
    expect(s.engine.state(G)!.phase).toBe("loading");
    expect(s.queued).toHaveLength(3);
    expect(s.queued[2]!.url).not.toBe(held.url);
    expect(s.music.enqueueTracks).toHaveBeenLastCalledWith(G, [s.queued[2]], "PLACEMENT_NOW", "");
    s.engine.onEvent(s.started(s.queued[2]!));
    await flush();
    expect(s.engine.state(G)).toMatchObject({ phase: "guessing", round: 2 });
  });

  it("gives the game back to the lobby when taking over playback fails", async () => {
    const s = setup();
    s.takeOver.mockRejectedValueOnce(new Error("nope"));
    s.engine.create(G, { id: "host", name: "H" }, SETTINGS, { label: "x", candidates: candidates(12) });
    await flush();
    expect(await s.engine.start(G, "host")).toEqual({ ok: false, reason: "take_over_failed" });
    expect(s.engine.state(G)!.phase).toBe("lobby");
    expect(s.handBack).toHaveBeenCalledTimes(1);
  });

  it("hands the host role over when the host leaves the voice channel", async () => {
    const s = setup();
    await playing(s);
    s.voice.delete("host");
    s.engine.voiceChanged(G);
    expect(s.engine.state(G)!.hostId).toBe("p2");
  });

  it("ends a game on request, gives playback back and ignores later events", async () => {
    const s = setup();
    await playing(s);
    expect(await s.engine.close(G, "p2")).toEqual({ ok: false, reason: "not_host" });
    expect(await s.engine.close(G, "host")).toEqual({ ok: true });
    expect(s.engine.has(G)).toBe(false);
    expect(s.handBack).toHaveBeenCalledTimes(1);
    expect(s.onChange).toHaveBeenLastCalledWith(G, null);
    s.engine.onEvent(s.started(s.queued[1]!));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(s.music.skip).not.toHaveBeenCalled();
    expect(s.stats.recordGame).not.toHaveBeenCalled();
  });

  it("prepares rounds as the game goes on, keeping spares beyond the rounds", async () => {
    const s = setup();
    const prepared = () => s.music.prepare.mock.calls.reduce((n, [urls]) => n + urls.length, 0);
    s.engine.create(G, { id: "host", name: "H" }, SETTINGS, { label: "x", candidates: candidates(20) });
    await flush();
    // Not the whole game at once: asking YouTube for every round up front gets the server flagged as a bot.
    expect(prepared()).toBe(LOOKAHEAD_ROUNDS);
    s.engine.join(G, { id: "p2", name: "P2" });
    await s.engine.start(G, "host");
    await vi.advanceTimersByTimeAsync(DEFAULT_TIMINGS.countdownMs);
    expect(prepared()).toBe(LOOKAHEAD_ROUNDS + 1);
    for (let r = 1; s.engine.state(G)?.phase !== "results"; r++) {
      s.engine.answer(G, "host", r, 0);
      await flush();
      await nextRound(s);
    }
    expect(prepared()).toBe(SETTINGS.rounds + SPARE_ROUNDS);
  });

  it("ends the game when YouTube blocks the music server", async () => {
    const s = setup();
    await playing(s);
    s.engine.onEvent({ seq: 0, guildId: G, trackError: { track: { ...s.queued[0]!, id: "q" }, message: YOUTUBE_BLOCKED_MESSAGE } });
    await flush();
    expect(s.engine.has(G)).toBe(false);
    expect(s.handBack).toHaveBeenCalledTimes(1);
  });

  it("matches Spotify songs to a playable source only when preparing them, keeping Spotify's names", async () => {
    const match = vi.fn(async (q: string) => (q.includes("0") ? null : `https://www.youtube.com/watch?v=m-${q.replace(/\s/g, "")}`));
    const s = setup({ match });
    const spotify = candidates(12).map((c, i) => ({ ...c, url: `https://open.spotify.com/track/${i}`, searchQuery: `Artist ${i} Song ${i}` }));
    s.engine.create(G, { id: "host", name: "H" }, SETTINGS, { label: "Top 50", candidates: spotify });
    await flush();
    const urls = s.music.prepare.mock.calls.flatMap(([u]) => u);
    expect(urls.every((u) => u.startsWith("https://www.youtube.com/watch?v=m-"))).toBe(true);
    expect(urls).not.toContain("https://www.youtube.com/watch?v=m-Artist0Song0");
    // Unmatched songs are skipped; matched ones become rounds named after Spotify's metadata.
    await s.engine.start(G, "host");
    expect(s.queued[0]!.url).toMatch(/^https:\/\/www\.youtube\.com\/watch\?v=m-/);
    await vi.advanceTimersByTimeAsync(DEFAULT_TIMINGS.countdownMs);
    expect(s.engine.state(G)!.question!.choices[0]!.title).toMatch(/^Song \d+$/);
  });
});

describe("QuizEngine: M25b power-ups, artist questionType, scoreHistory and DJ-Pick", () => {
  it("supports eliminate (private wrong indices), peek (private counts), double and shield without leaking answers", async () => {
    const s = setup();
    await playing(s);
    s.engine.join(G, { id: "p2", name: "P2" });
    await nextRound(s); // round 2 with 2 players

    // host uses eliminate -> receives 2 wrong indices privately, cannot use a second power-up this round
    const elim = s.engine.usePowerup(G, "host", 2, "eliminate");
    expect(elim.ok).toBe(true);
    if (!elim.ok) throw new Error("expected ok");
    expect(elim.eliminated).toHaveLength(2);
    expect(s.engine.usePowerup(G, "host", 2, "double")).toEqual({ ok: false, reason: "powerup_already_used" });
    // Cannot pick an eliminated choice
    expect(s.engine.answer(G, "host", 2, elim.eliminated![0]!)).toEqual({ ok: false, reason: "bad_round" });

    // host picks one of the remaining choices; p2 peeks and sees host's vote count
    const remaining = [0, 1, 2, 3].find((i) => !elim.eliminated!.includes(i))!;
    expect(s.engine.answer(G, "host", 2, remaining)).toEqual({ ok: true });
    const peek = s.engine.usePowerup(G, "p2", 2, "peek");
    expect(peek.ok).toBe(true);
    if (!peek.ok) throw new Error("expected ok");
    expect(peek.peek![remaining]).toBe(1);
    expect(s.engine.myState(G, "p2")!.remainingPowerups).not.toContain("peek");
    expect(s.engine.myState(G, "host")!.remainingPowerups).not.toContain("eliminate");

    // p2 answers -> round reveals and exposes powerups used
    expect(s.engine.answer(G, "p2", 2, remaining)).toEqual({ ok: true });
    await flush();
    const st = s.engine.state(G)!;
    expect(st.phase).toBe("reveal");
    expect(st.reveal!.powerups).toEqual({ host: "eliminate", p2: "peek" });
    // Correct index was never in host's eliminated indices
    expect(elim.eliminated).not.toContain(st.reveal!.correct);
  });

  it("supports independent artist questionType with any clip mode and records scoreHistory & rounds", async () => {
    const s = setup();
    s.engine.create(G, { id: "host", name: "H" }, { rounds: 5, answerSeconds: 10, mode: "chorus", questionType: "artist" }, { label: "x", candidates: candidates(12) });
    await flush();
    await s.engine.start(G, "host");
    await vi.advanceTimersByTimeAsync(DEFAULT_TIMINGS.countdownMs);

    const choices = s.engine.state(G)!.question!.choices;
    expect(choices.every((c) => c.title.startsWith("Artist ") && c.artist === "")).toBe(true);

    for (let r = 1; r <= 5; r++) {
      s.engine.answer(G, "host", r, 0);
      await flush();
      if (r < 5) await nextRound(s);
    }
    await vi.advanceTimersByTimeAsync(DEFAULT_TIMINGS.revealMs);
    const res = s.engine.state(G)!.results!;
    expect(res.scoreHistory.host).toHaveLength(5);
    expect(res.rounds).toHaveLength(5);
  });

  it("supports DJ-Pick mode: players submit playlists, DJ cannot answer own track, gets +500 when some guess right", async () => {
    const s = setup({ inVoice: ["host", "p2", "p3"] });
    const created = s.engine.create(G, { id: "host", name: "H" }, { rounds: 5, answerSeconds: 10, mode: "intro", questionType: "song" }, { label: "DJ Pick", candidates: [], djMode: true });
    expect(created.ok).toBe(true);
    s.engine.join(G, { id: "p2", name: "P2" });
    s.engine.join(G, { id: "p3", name: "P3" });

    expect(s.engine.submitDjTracks(G, "host", "Host Mix", candidates(6))).toEqual({ ok: true });
    await flush();
    expect(s.engine.state(G)!.canStart).toBe(true);
    await s.engine.start(G, "host");
    await vi.advanceTimersByTimeAsync(DEFAULT_TIMINGS.countdownMs);

    // Round 1 belongs to host (djId === "host")
    expect(s.engine.myState(G, "host")!.isDj).toBe(true);
    expect(s.engine.answer(G, "host", 1, 0)).toEqual({ ok: false, reason: "is_dj" });
    const choices = s.engine.state(G)!.question!.choices;
    const num = s.queued[0]!.url.match(/v(\d+)$/)![1]!;
    const correctIdx = choices.findIndex((c) => c.title === `Song ${num}`);
    const wrongIdx = (correctIdx + 1) % 4;
    expect(s.engine.answer(G, "p2", 1, correctIdx)).toEqual({ ok: true });
    expect(s.engine.answer(G, "p3", 1, wrongIdx)).toEqual({ ok: true });
    await flush();

    const st = s.engine.state(G)!;
    expect(st.phase).toBe("reveal");
    expect(st.reveal!.djId).toBe("host");
    expect(st.reveal!.gains.host).toBe(500);
  });
});

describe("QuizEngine: variety", () => {
  const ARTIST: QuizSettings = { ...SETTINGS, questionType: "artist" };

  /** Answer every round until the results. */
  async function playThrough(s: Setup) {
    for (let r = 1; s.engine.state(G)?.phase !== "results"; r++) {
      s.engine.answer(G, "host", r, 0);
      await flush();
      await nextRound(s);
    }
  }

  it("counts a song under two urls once", () => {
    const s = setup();
    const songs = candidates(12).map((c, i) => (i < 6 ? c : { ...candidates(6)[i - 6]!, url: url(`re-${i}`) }));
    expect(s.engine.create(G, { id: "host", name: "H" }, SETTINGS, { label: "x", candidates: songs })).toEqual({ ok: false, reason: "not_enough_tracks", count: 6 });
  });

  it("never asks twice about one playable track, even when two Spotify songs match it", async () => {
    const match = vi.fn(async (q: string) => url(`m${Number(q.split(" ")[1]) % 6}`));
    const s = setup({ match });
    const spotify = candidates(12).map((c, i) => ({ ...c, url: `https://open.spotify.com/track/${i}`, searchQuery: `Artist ${i} Song ${i}` }));
    s.engine.create(G, { id: "host", name: "H" }, SETTINGS, { label: "Top 50", candidates: spotify });
    await flush();
    s.engine.join(G, { id: "p2", name: "P2" });
    await s.engine.start(G, "host");
    await vi.advanceTimersByTimeAsync(DEFAULT_TIMINGS.countdownMs);
    await playThrough(s);
    const urls = s.queued.map((t) => t.url);
    expect(urls).toHaveLength(SETTINGS.rounds);
    expect(new Set(urls).size).toBe(urls.length);
  });

  it("asks about songs that earlier games did not first", async () => {
    const s = setup();
    await playing(s, 9);
    await playThrough(s);
    const first = s.queued.map((t) => t.url);
    expect(s.stats.recordPlayed).toHaveBeenCalledTimes(SETTINGS.rounds);

    const calls = s.music.prepare.mock.calls.length;
    expect(s.engine.create(G, { id: "host", name: "H" }, SETTINGS, { label: "x", candidates: candidates(9) }).ok).toBe(true);
    await flush();
    const batch = s.music.prepare.mock.calls[calls]![0];
    expect(batch).toHaveLength(4);
    for (const u of batch) expect(first).not.toContain(u);
  });

  it("asks the songs asked before from the longest ago", async () => {
    // Songs 0-5 were asked before (song 1 the longest ago), 6-8 never.
    const played = new Map([0, 1, 2, 3, 4, 5].map((i) => [`url:${url(i)}`, i === 1 ? 1 : 100 + i] as const));
    const s = setup({ played, prepareDelayMs: 1000 });
    s.engine.create(G, { id: "host", name: "H" }, SETTINGS, { label: "x", candidates: candidates(9) });
    await flush();
    expect([...s.music.prepare.mock.calls[0]![0]].sort()).toEqual([url(1), url(6), url(7), url(8)]);
  });

  it("asks about artists parsed from upload titles", async () => {
    const s = setup({ prepareTitle: (u) => `Artist ${u.split("=v")[1]} - Song ${u.split("=v")[1]}` });
    const uploads = candidates(12).map(({ artist: _a, trackName: _t, ...c }) => c);
    s.engine.create(G, { id: "host", name: "H" }, ARTIST, { label: "x", candidates: uploads });
    await flush();
    expect(s.engine.state(G)).toMatchObject({ phase: "lobby", canStart: true });
    await s.engine.start(G, "host");
    await vi.advanceTimersByTimeAsync(DEFAULT_TIMINGS.countdownMs);
    expect(s.engine.state(G)!.question!.choices.every((c) => /^Artist \d+$/.test(c.title))).toBe(true);
  });

  it("gives every artist a round before asking about one again", async () => {
    const s = setup();
    // Six artists with two songs each.
    const songs = candidates(12).map((c, i) => ({ ...c, artist: `Artist ${i % 6}` }));
    s.engine.create(G, { id: "host", name: "H" }, ARTIST, { label: "x", candidates: songs });
    await flush();
    s.engine.join(G, { id: "p2", name: "P2" });
    await s.engine.start(G, "host");
    await vi.advanceTimersByTimeAsync(DEFAULT_TIMINGS.countdownMs);
    await playThrough(s);
    const artists = s.engine.state(G)!.results!.tracks.map((t) => t.artist);
    expect(artists).toHaveLength(SETTINGS.rounds);
    expect(new Set(artists).size).toBe(artists.length);
  });

  it("asks about an artist again when the source has no other", async () => {
    const s = setup();
    const songs = candidates(12).map((c, i) => ({ ...c, artist: `Artist ${i % 2}` }));
    const backup = ["A", "B", "C", "D"].map((a) => quizName({ title: "x", artist: a, trackName: `Song ${a}` }));
    s.engine.create(G, { id: "host", name: "H" }, ARTIST, { label: "x", candidates: songs, backup });
    await flush();
    expect(s.engine.state(G)).toMatchObject({ phase: "lobby", canStart: true, total: SETTINGS.rounds });
  });

  it("does not prepare a DJ's songs again when another player submits", async () => {
    const match = vi.fn(async (q: string) => url(`m${q.split(" ")[1]}`));
    const s = setup({ match, inVoice: ["host", "p2"] });
    s.engine.create(G, { id: "host", name: "H" }, SETTINGS, { label: "DJ Pick", candidates: [], djMode: true });
    s.engine.join(G, { id: "p2", name: "P2" });
    const spotify = (from: number) =>
      candidates(from + 6).slice(from).map((c, i) => ({ ...c, url: `https://open.spotify.com/track/${from + i}`, searchQuery: `Artist ${from + i} Song ${from + i}` }));
    expect(s.engine.submitDjTracks(G, "host", "Host", spotify(0))).toEqual({ ok: true });
    await flush();
    expect(s.engine.submitDjTracks(G, "p2", "P2", spotify(6))).toEqual({ ok: true });
    await flush();
    const prepared = s.music.prepare.mock.calls.flatMap(([u]) => u);
    expect(new Set(prepared).size).toBe(prepared.length);
  });
});

describe("QuizEngine: choice covers", () => {
  // The played song gets a video thumbnail when it is prepared; its source (a Spotify playlist) listed no covers.
  const prepareThumb = (u: string) => `https://i.ytimg.com/vi/${u.slice(-3)}/hqdefault.jpg`;
  const albumCover = async (u: string) => `https://i.scdn.co/image/${u.slice(-3)}`;

  it("shows no covers when some choices have none", async () => {
    // Only one of the songs has a cover, as when only the played one was matched to a video.
    const s = setup({ prepareThumb: (u) => (u.endsWith("v1") ? prepareThumb(u) : "") });
    await playing(s);
    expect(s.engine.state(G)!.question!.choices.every((c) => c.thumbnailUrl === undefined)).toBe(true);
  });

  it("looks up the missing covers, the answer's included, so every choice shows an album cover", async () => {
    const s = setup({ prepareThumb, cover: albumCover });
    await playing(s);
    const covers = s.engine.state(G)!.question!.choices.map((c) => c.thumbnailUrl);
    expect(covers).toEqual(covers.map(() => expect.stringMatching(/^https:\/\/i\.scdn\.co\/image\//)));
  });

  it("still plays when the cover lookups fail", async () => {
    const s = setup({ cover: () => Promise.reject(new Error("rate limited")) });
    await playing(s);
    expect(s.engine.state(G)!.question!.choices).toHaveLength(4);
  });
});
