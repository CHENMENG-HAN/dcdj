import { pino } from "pino";
import { describe, expect, it, vi } from "vitest";
import { messages } from "../messages.js";
import type { TrackInfo } from "../musicClient.js";
import type { QuizPublicState } from "./engine.js";
import { LYRICS_WAIT_MS, quizDeps, type QuizRuntimeDeps } from "./runtime.js";

const G = "g1";
const BOT_VC = "vc1";
const flush = () => new Promise((r) => setTimeout(r, 0));

const state = (over: Partial<QuizPublicState>): QuizPublicState => ({
  id: "1",
  phase: "lobby",
  hostId: "a",
  settings: { rounds: 10, answerSeconds: 15, mode: "mixed", questionType: "song" },
  sourceLabel: "Charts",
  djMode: false,
  total: 10,
  ready: 3,
  canStart: true,
  round: 0,
  countdownEndsAt: null,
  question: null,
  reveal: null,
  results: null,
  players: [
    { id: "a", name: "A", points: 3000, streak: 0, lastGain: 0, answered: false },
    { id: "b", name: "B", points: 2000, streak: 0, lastGain: 0, answered: false },
    { id: "c", name: "C", points: 1000, streak: 0, lastGain: 0, answered: false },
    { id: "d", name: "D", points: 0, streak: 0, lastGain: 0, answered: false },
  ],
  ...over,
});

function setup(over: Partial<QuizRuntimeDeps> = {}) {
  const calls: string[] = [];
  const track = (name: string) => vi.fn(async (..._args: unknown[]) => void calls.push(name));
  const music = {
    prepare: vi.fn(async () => []),
    enqueueTracks: vi.fn(async () => ({ track: {} as TrackInfo, position: 1, added: 1, skipped: 0, playlistTitle: "" })),
    skip: vi.fn(async () => ({})),
    pause: vi.fn(async () => undefined),
    resume: vi.fn(async () => undefined),
    stop: track("stop"),
    clearQueue: vi.fn(async () => {
      calls.push("clearQueue");
      return { cleared: [] };
    }),
    setLoop: track("setLoop"),
    search: vi.fn(async (_q: string, _limit?: number) => [{ id: "s", title: "t", url: "https://y/match", durationMs: 1, channel: "", thumbnailUrl: "" }]),
  };
  const saved = {
    suspend: vi.fn(async () => {
      calls.push("suspend");
      return true;
    }),
    restore: vi.fn(async (..._args: unknown[]) => {
      calls.push("restore");
      return { ok: true as const, restored: 3 };
    }),
  };
  const radio = { stop: vi.fn(() => void calls.push("radio.stop")) };
  const announcer = {
    postText: vi.fn(async (_g: string, _content: string) => ({ channelId: "t1", messageId: "m1" })),
    editText: vi.fn(async (..._args: unknown[]) => undefined),
  };
  const onState = vi.fn();
  const voice = new Map([["a", BOT_VC], ["b", "other"]]);
  const humans = { n: 2 };
  const d: QuizRuntimeDeps = {
    music,
    saved,
    radio,
    stats: { recordGame: vi.fn(), recentlyPlayed: vi.fn(() => new Map<string, number>()), recordPlayed: vi.fn() },
    announcer,
    botChannelOf: () => BOT_VC,
    userChannelOf: (_g, id) => voice.get(id) ?? null,
    humansIn: () => humans.n,
    locale: () => "zh-TW",
    webUrl: (g) => `https://dcdj.test/g/${g}/quiz`,
    onState,
    log: pino({ level: "silent" }),
    ...over,
  };
  return { deps: quizDeps(d), calls, music, saved, radio, announcer, onState, humans };
}

describe("quiz runtime", () => {
  it("takes over: stops the radio, keeps what was playing resumable, clears the player and turns loop off", async () => {
    const s = setup();
    await s.deps.takeOver(G);
    expect(s.calls).toEqual(["radio.stop", "suspend", "clearQueue", "stop", "setLoop"]);
    expect(s.music.setLoop).toHaveBeenCalledWith(G, "LOOP_OFF");
  });

  it("gives playback back into the bot's channel, unless nobody is left to hear it", async () => {
    const s = setup();
    await s.deps.handBack(G);
    expect(s.calls).toEqual(["stop", "restore"]);
    expect(s.saved.restore).toHaveBeenCalledWith(G, BOT_VC, BOT_VC);

    const alone = setup();
    alone.humans.n = 0;
    await alone.deps.handBack(G);
    expect(alone.calls).toEqual(["stop"]);
  });

  it("lets only people in the bot's voice channel answer", () => {
    const s = setup();
    expect(s.deps.inVoice(G, "a")).toBe(true);
    expect(s.deps.inVoice(G, "b")).toBe(false);
    expect(s.deps.inVoice(G, "nobody")).toBe(false);
  });

  it("uses synced lyrics only, waiting a bounded time, and matches Spotify tracks by search", async () => {
    const get = vi.fn(async () => ({ status: "synced" as const, lines: [{ timeMs: 1, text: "x" }] }));
    const s = setup({ lyrics: { get } });
    const t: TrackInfo = { id: "", title: "t", url: "u", durationMs: 1, requestedBy: "quiz", thumbnailUrl: "" };
    expect(await s.deps.lyrics!(t)).toEqual([{ timeMs: 1, text: "x" }]);
    expect(get).toHaveBeenCalledWith(t, { waitMs: LYRICS_WAIT_MS });
    get.mockResolvedValueOnce({ status: "plain" } as never);
    expect(await s.deps.lyrics!(t)).toBeNull();
    expect(await s.deps.match!("Artist Song")).toBe("https://y/match");
    expect(s.music.search).toHaveBeenCalledWith("Artist Song", 1);
  });

  it("announces a started game once and edits it into the podium", async () => {
    const s = setup();
    s.deps.onChange(G, state({ phase: "lobby" }));
    await flush();
    expect(s.announcer.postText).not.toHaveBeenCalled();
    s.deps.onChange(G, state({ phase: "countdown" }));
    s.deps.onChange(G, state({ phase: "guessing" }));
    await flush();
    expect(s.announcer.postText).toHaveBeenCalledTimes(1);
    expect(s.announcer.postText).toHaveBeenCalledWith(G, messages("zh-TW").quiz.announce("Charts", 10, `https://dcdj.test/g/${G}/quiz`));

    s.deps.onChange(G, state({ phase: "results" }));
    await flush();
    const m = messages("zh-TW").quiz;
    expect(s.announcer.editText).toHaveBeenCalledWith({ channelId: "t1", messageId: "m1" }, m.podium([m.podiumLine(0, "a", 3000), m.podiumLine(1, "b", 2000), m.podiumLine(2, "c", 1000)]));
    s.deps.onChange(G, null);
    await flush();
    expect(s.announcer.editText).toHaveBeenCalledTimes(1);
    expect(s.onState).toHaveBeenLastCalledWith(G, null);

    // The next game gets its own announcement.
    s.deps.onChange(G, state({ phase: "countdown" }));
    await flush();
    expect(s.announcer.postText).toHaveBeenCalledTimes(2);
  });

  it("marks a game that ended early, and stays quiet for a lobby that never started", async () => {
    const s = setup();
    s.deps.onChange(G, state({ phase: "countdown" }));
    await flush();
    s.deps.onChange(G, null);
    await flush();
    expect(s.announcer.editText).toHaveBeenCalledWith({ channelId: "t1", messageId: "m1" }, messages("zh-TW").quiz.endedEarly);

    const lobbyOnly = setup();
    lobbyOnly.deps.onChange(G, state({ phase: "lobby" }));
    lobbyOnly.deps.onChange(G, null);
    await flush();
    expect(lobbyOnly.announcer.postText).not.toHaveBeenCalled();
    expect(lobbyOnly.announcer.editText).not.toHaveBeenCalled();
  });
});
