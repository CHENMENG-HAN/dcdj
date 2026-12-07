import { describe, expect, it, vi } from "vitest";
import { messages } from "../messages.js";
import type { QueueSnapshot, TrackInfo } from "../musicClient.js";
import { type ActionOutcome, type CreateOutcome, type PowerupOutcome, QUIZ_REQUESTER, type QuizPublicState, type QuizViewerState } from "../quiz/engine.js";
import type { SourceOutcome } from "../quiz/sources.js";
import { toWebState } from "./adapter.js";
import { GUILD, idleSnapshot, makeServer, POST_HEADERS, PUBLIC_URL, ROLE_DJ, sessionCookie, STRANGER, USER, VC_BOT } from "./testkit.js";

const API = `/api/g/${GUILD}/quiz`;

const lobby: QuizPublicState = {
  id: "1",
  phase: "lobby",
  hostId: USER,
  settings: { rounds: 10, answerSeconds: 15, mode: "mixed", questionType: "song" },
  sourceLabel: "Charts",
  djMode: false,
  total: 10,
  ready: 0,
  canStart: false,
  round: 0,
  countdownEndsAt: null,
  question: null,
  reveal: null,
  results: null,
  players: [],
};

const quizTrack: TrackInfo = { id: "q1", title: "Secret Song", url: "https://y/secret", durationMs: 200_000, requestedBy: QUIZ_REQUESTER, thumbnailUrl: "https://i/secret.jpg", channel: "Secret Artist" };

function fakeEngine() {
  return {
    isPlaying: vi.fn((_g: string) => false),
    has: vi.fn((_g: string) => false),
    state: vi.fn((_g: string): QuizPublicState | null => null),
    myAnswer: vi.fn((_g: string, _u: string): number | null => null),
    myState: vi.fn((_g: string, _u: string): QuizViewerState | null => null),
    create: vi.fn((..._args: unknown[]): CreateOutcome => ({ ok: true, state: lobby })),
    join: vi.fn((..._args: unknown[]): ActionOutcome => ({ ok: true })),
    start: vi.fn(async (..._args: unknown[]): Promise<ActionOutcome> => ({ ok: true })),
    answer: vi.fn((..._args: unknown[]): ActionOutcome => ({ ok: true })),
    usePowerup: vi.fn((..._args: unknown[]): PowerupOutcome => ({ ok: true })),
    submitDjTracks: vi.fn((..._args: unknown[]): ActionOutcome => ({ ok: true })),
    close: vi.fn(async (..._args: unknown[]): Promise<ActionOutcome> => ({ ok: true })),
  };
}

async function setup(opts: { botInVoice?: boolean; source?: SourceOutcome } = {}) {
  const engine = fakeEngine();
  const loadSource = vi.fn(async (..._args: unknown[]): Promise<SourceOutcome> => opts.source ?? { ok: true, source: { label: "Charts", candidates: [] } });
  const ctx = await makeServer({ quiz: { engine, loadSource, stats: undefined as never } });
  // The real store, so the leaderboard reads what a game recorded.
  ctx.deps.quiz!.stats = ctx.db.quiz;
  ctx.directory.userChannels.set(`${GUILD}:${USER}`, VC_BOT);
  if (opts.botInVoice !== false) ctx.directory.botChannels.set(GUILD, VC_BOT);
  ctx.directory.botHumans.set(GUILD, [USER]);
  return { ...ctx, engine, loadSource };
}

const post = (ctx: Awaited<ReturnType<typeof setup>>, path: string, payload?: unknown, headers: Record<string, string> = {}) =>
  ctx.app.inject({ method: "POST", url: `${API}${path}`, headers: { ...POST_HEADERS(), ...headers }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });

describe("quiz endpoints: creating a game", () => {
  it("loads the source, creates the game with the caller as host and defaults for the settings", async () => {
    const ctx = await setup();
    const res = await post(ctx, "", { source: "radio", stationId: "lofi" });
    expect(res.statusCode).toBe(201);
    expect(res.json().quiz).toEqual(lobby);
    expect(ctx.loadSource).toHaveBeenCalledWith({ kind: "radio", stationId: "lofi" }, { guildId: GUILD, userId: USER, locale: "en" });
    expect(ctx.engine.create).toHaveBeenCalledWith(
      GUILD,
      expect.objectContaining({ id: USER }),
      { rounds: 10, answerSeconds: 15, mode: "mixed", questionType: "song" },
      { label: "Charts", candidates: [] },
    );
    expect(ctx.voice.join).not.toHaveBeenCalled();
  });

  it("brings the bot into the caller's voice channel when it is not in one", async () => {
    const ctx = await setup({ botInVoice: false });
    const res = await post(ctx, "", { source: "server", rounds: 5, answerSeconds: 10, mode: "intro" });
    expect(res.statusCode).toBe(201);
    expect(ctx.engine.create.mock.calls[0]![2]).toEqual({ rounds: 5, answerSeconds: 10, mode: "intro", questionType: "song" });
    expect(ctx.voice.join).toHaveBeenCalledWith(GUILD, VC_BOT);
  });

  it("closes the new game again when the bot cannot join", async () => {
    const ctx = await setup({ botInVoice: false });
    ctx.voice.join.mockRejectedValueOnce(new Error("nope"));
    const res = await post(ctx, "", { source: "server" });
    expect(res.statusCode).toBe(503);
    expect(ctx.engine.close).toHaveBeenCalledWith(GUILD, USER);
  });

  it("validates the body strictly", async () => {
    const ctx = await setup();
    for (const body of [
      {},
      { source: "radio" },
      { source: "playlist" },
      { source: "url" },
      { source: "nope" },
      { source: "server", rounds: 7 },
      { source: "server", answerSeconds: 12 },
      { source: "server", mode: "year" },
      { source: "server", extra: true },
      { source: "playlist", playlistId: "fav:abc" },
      { source: "url", url: "ftp://x" },
    ]) {
      expect((await post(ctx, "", body)).statusCode, JSON.stringify(body)).toBe(400);
    }
    expect(ctx.engine.create).not.toHaveBeenCalled();
  });

  it("needs the caller in voice, and a DJ when something is queued", async () => {
    const ctx = await setup();
    ctx.directory.userChannels.delete(`${GUILD}:${USER}`);
    ctx.directory.botChannels.delete(GUILD);
    expect((await post(ctx, "", { source: "server" })).statusCode).toBe(403);

    const busy = await setup();
    busy.settings.setGuild(GUILD, { djEnabled: true, djRoleId: ROLE_DJ });
    busy.directory.botHumans.set(GUILD, [USER, STRANGER]); // alone with the bot, anybody counts as a DJ
    busy.music.getQueue.mockResolvedValue({ ...idleSnapshot, current: { ...quizTrack, requestedBy: STRANGER } } satisfies QueueSnapshot);
    const res = await post(busy, "", { source: "server" });
    expect(res.statusCode).toBe(403);
    expect(res.json().error).toBe("dj_required");
    // An idle player is anybody's.
    busy.music.getQueue.mockResolvedValue(idleSnapshot);
    expect((await post(busy, "", { source: "server" })).statusCode).toBe(201);
  });

  it("explains why a game could not be made", async () => {
    const ctx = await setup({ source: { ok: false, reason: "not_found" } });
    expect((await post(ctx, "", { source: "playlist", playlistId: "12" })).statusCode).toBe(404);

    const few = await setup();
    few.engine.create.mockReturnValueOnce({ ok: false, reason: "not_enough_tracks", count: 6 });
    const res = await post(few, "", { source: "server" }, { "accept-language": "zh-TW" });
    expect(res.statusCode).toBe(422);
    expect(res.json()).toEqual({ error: "quiz_not_enough", count: 6, message: messages("zh-TW").quiz.notEnough(6) });

    const busy = await setup();
    busy.engine.has.mockReturnValue(true);
    expect((await post(busy, "", { source: "server" })).json().error).toBe("quiz_exists");

    // A finished game only shows its results: a new one replaces it.
    const finished = await setup();
    finished.engine.has.mockReturnValue(true);
    finished.engine.state.mockReturnValue({ ...lobby, phase: "results" });
    expect((await post(finished, "", { source: "server" })).statusCode).toBe(201);
  });

  it("checks the origin of mutating calls", async () => {
    const ctx = await setup();
    const res = await ctx.app.inject({ method: "POST", url: API, headers: { ...POST_HEADERS(), origin: "https://evil.test" }, payload: JSON.stringify({ source: "server" }) });
    expect(res.statusCode).toBe(403);
    expect(ctx.engine.create).not.toHaveBeenCalled();
  });
});

describe("quiz endpoints: playing", () => {
  it("returns the public state with the viewer's own pick", async () => {
    const ctx = await setup();
    ctx.engine.state.mockReturnValue(lobby);
    ctx.engine.myAnswer.mockReturnValue(2);
    const res = await ctx.app.inject({ method: "GET", url: API, headers: { cookie: sessionCookie() } });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ quiz: lobby, myAnswer: 2 });
    expect(ctx.engine.myAnswer).toHaveBeenCalledWith(GUILD, USER);
  });

  it("joins, starts, answers and ends through the engine", async () => {
    const ctx = await setup();
    expect((await post(ctx, "/join")).statusCode).toBe(204);
    expect(ctx.engine.join).toHaveBeenCalledWith(GUILD, expect.objectContaining({ id: USER }));
    expect((await post(ctx, "/start")).statusCode).toBe(204);
    expect(ctx.engine.start).toHaveBeenCalledWith(GUILD, USER);
    expect((await post(ctx, "/answer", { round: 3, choice: 1 })).statusCode).toBe(204);
    expect(ctx.engine.answer).toHaveBeenCalledWith(GUILD, USER, 3, 1);
    expect((await ctx.app.inject({ method: "DELETE", url: API, headers: { cookie: sessionCookie(), origin: PUBLIC_URL } })).statusCode).toBe(204);
    expect(ctx.engine.close).toHaveBeenCalledWith(GUILD, USER);
  });

  it("validates answers strictly", async () => {
    const ctx = await setup();
    for (const body of [{}, { round: 1 }, { round: 0, choice: 0 }, { round: 1, choice: 4 }, { round: 1, choice: "1" }, { round: 1.5, choice: 0 }, { round: 1, choice: 0, at: 5 }]) {
      expect((await post(ctx, "/answer", body)).statusCode, JSON.stringify(body)).toBe(400);
    }
    expect(ctx.engine.answer).not.toHaveBeenCalled();
  });

  it.each([
    [{ ok: false, reason: "no_game" } as const, 404, "quiz_none"],
    [{ ok: false, reason: "not_host" } as const, 403, "quiz_not_host"],
    [{ ok: false, reason: "wrong_phase" } as const, 409, "quiz_wrong_phase"],
    [{ ok: false, reason: "already_answered" } as const, 409, "quiz_already_answered"],
    [{ ok: false, reason: "not_player" } as const, 403, "quiz_not_player"],
  ])("maps %o to %i", async (outcome, code, error) => {
    const ctx = await setup();
    ctx.engine.answer.mockReturnValueOnce(outcome);
    const res = await post(ctx, "/answer", { round: 1, choice: 0 });
    expect(res.statusCode).toBe(code);
    expect(res.json().error).toBe(error);
  });

  it("keeps playback controls locked during a game, apart from the quiz", async () => {
    const ctx = await setup();
    ctx.engine.isPlaying.mockReturnValue(true);
    for (const path of ["skip", "pause", "previous", "stop", "shuffle"]) {
      const res = await ctx.app.inject({ method: "POST", url: `/api/g/${GUILD}/${path}`, headers: POST_HEADERS() });
      expect(res.statusCode, path).toBe(409);
      expect(res.json().error).toBe("quiz_active");
    }
    expect((await ctx.app.inject({ method: "POST", url: `/api/g/${GUILD}/play`, headers: POST_HEADERS(), payload: JSON.stringify({ query: "x" }) })).statusCode).toBe(409);
    expect((await post(ctx, "/answer", { round: 1, choice: 0 })).statusCode).toBe(204);
    expect(ctx.music.skip).not.toHaveBeenCalled();
  });

  it("never gives a round's song away through lyrics or a playlist copy", async () => {
    const ctx = await setup();
    ctx.music.getQueue.mockResolvedValue({ ...idleSnapshot, current: quizTrack, upcoming: [{ ...quizTrack, id: "q2" }] });
    const lyrics = await ctx.app.inject({ method: "GET", url: `/api/g/${GUILD}/lyrics?trackId=q1`, headers: { cookie: sessionCookie() } });
    expect(lyrics.statusCode).toBe(404);
    const copy = await ctx.app.inject({ method: "POST", url: `/api/g/${GUILD}/playlists/from-queue`, headers: POST_HEADERS(), payload: JSON.stringify({ name: "Spy" }) });
    expect(copy.statusCode).toBe(409);
  });

  it("ranks the guild's players with their names", async () => {
    const ctx = await setup();
    ctx.db.quiz.recordGame(GUILD, [
      { userId: USER, points: 3000, won: true, rounds: 10, correct: 8, correctMs: 16_000, bestStreak: 5 },
      { userId: STRANGER, points: 1000, won: false, rounds: 10, correct: 0, correctMs: 0, bestStreak: 0 },
    ], 1);
    const res = await ctx.app.inject({ method: "GET", url: `${API}/leaderboard`, headers: { cookie: sessionCookie() } });
    expect(res.statusCode).toBe(200);
    expect(res.json().items).toEqual([
      { rank: 1, user: { id: USER, name: "user-01" }, games: 1, wins: 1, points: 3000, rounds: 10, correct: 8, avgCorrectMs: 2000, bestStreak: 5 },
      { rank: 2, user: { id: STRANGER, name: messages("en").unknownUser }, games: 1, wins: 0, points: 1000, rounds: 10, correct: 0, avgCorrectMs: null, bestStreak: 0 },
    ]);
  });
});

describe("quiz anti-spoiler in the player state", () => {
  it("shows quiz rounds without their title, link, cover or channel", async () => {
    const snap: QueueSnapshot = { ...idleSnapshot, current: quizTrack, upcoming: [{ ...quizTrack, id: "q2", title: "Next Secret" }] };
    const dir = { member: async () => null };
    const state = await toWebState(GUILD, snap, dir, "zh-TW");
    const json = JSON.stringify(state);
    for (const secret of ["Secret Song", "Next Secret", "https://y/secret", "secret.jpg", "Secret Artist"]) expect(json).not.toContain(secret);
    expect(state.current).toEqual({ id: "q1", title: messages("zh-TW").quiz.hiddenTitle, url: "", durationMs: 200_000, requestedBy: { id: QUIZ_REQUESTER, name: messages("zh-TW").quiz.name } });
  });
});
