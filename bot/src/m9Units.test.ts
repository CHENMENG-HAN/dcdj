import { status } from "@grpc/grpc-js";
import { pino } from "pino";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Database } from "./database.js";
import { IdleLeave } from "./idleLeave.js";
import type { PlayResult, QueueSnapshot, ServerState, TrackInfo } from "./musicClient.js";
import { playForUser } from "./playFlow.js";
import { SavedQueue } from "./savedQueue.js";
import { ServerSync } from "./serverSync.js";

const log = pino({ level: "silent" });

describe("IdleLeave: per-guild delay", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("asks for each guild's own delay when the timer starts", () => {
    const leave = vi.fn();
    const seconds: Record<string, number> = { "1": 60, "2": 600 };
    const idle = new IdleLeave(leave, (guildId) => seconds[guildId]! * 1000);
    idle.start("1", "idle");
    idle.start("2", "idle");
    vi.advanceTimersByTime(60_000);
    expect(leave).toHaveBeenCalledTimes(1);
    expect(leave).toHaveBeenCalledWith("1", "idle");
    vi.advanceTimersByTime(540_000);
    expect(leave).toHaveBeenCalledWith("2", "idle");
  });

  it("picks up a changed setting for the next timer, not for one already running", () => {
    const leave = vi.fn();
    let ms = 100_000;
    const idle = new IdleLeave(leave, () => ms);
    idle.start("1", "idle");
    ms = 10_000;
    vi.advanceTimersByTime(10_000);
    expect(leave).not.toHaveBeenCalled(); // still on the old 100 s
    idle.cancelAll("1");
    idle.start("1", "idle");
    vi.advanceTimersByTime(10_000);
    expect(leave).toHaveBeenCalledTimes(1);
  });

  it("still takes a plain number", () => {
    const leave = vi.fn();
    new IdleLeave(leave, 5000).start("1", "alone");
    vi.advanceTimersByTime(5000);
    expect(leave).toHaveBeenCalledWith("1", "alone");
  });
});

// ------------------------------------------------------------------ ServerSync pushes

const guildState = (guildId: string, connected: boolean) => ({ guildId, connected, snapshot: { upcoming: [], paused: false, positionMs: 0, loopMode: "LOOP_OFF" as const, volume: 100 } });
const serverState = (instanceId: string, guilds = [] as ReturnType<typeof guildState>[]): ServerState => ({ instanceId, lastSeq: 0, guilds });

function syncWith(states: ServerState[], push: () => Promise<boolean | void>) {
  const getState = vi.fn();
  states.forEach((s) => getState.mockResolvedValueOnce(s));
  const nowPlaying = { interrupted: vi.fn().mockResolvedValue(undefined), resync: vi.fn().mockResolvedValue(undefined) };
  return { sync: new ServerSync({ getState }, { isJoining: () => false, dropLocal: vi.fn() }, nowPlaying, () => [], log, undefined, push), nowPlaying };
}

describe("ServerSync: pushing settings to the music server", () => {
  it("pushes on the first sync (startup) and again only when the instance id changes (server restart)", async () => {
    const push = vi.fn(async () => true);
    const { sync } = syncWith([serverState("A"), serverState("A"), serverState("B"), serverState("B")], push);
    await sync.run();
    expect(push).toHaveBeenCalledTimes(1);
    await sync.run(); // same process
    expect(push).toHaveBeenCalledTimes(1);
    await sync.run(); // restarted
    expect(push).toHaveBeenCalledTimes(2);
    await sync.run();
    expect(push).toHaveBeenCalledTimes(2);
  });

  it("tries again on the next sync when the push failed", async () => {
    const push = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const { sync } = syncWith([serverState("A"), serverState("A"), serverState("A")], push);
    await sync.run();
    await sync.run();
    await sync.run();
    expect(push).toHaveBeenCalledTimes(2);
  });

  it("a throwing push does not stop the rest of the sync", async () => {
    const push = vi.fn().mockRejectedValue(new Error("boom"));
    const { sync, nowPlaying } = syncWith([serverState("A", [guildState("1", true)])], push);
    await sync.run();
    expect(nowPlaying.resync).toHaveBeenCalled();
  });
});

// ------------------------------------------------------------------ default volume

const result = { track: { id: "1", title: "t" }, position: 0, added: 1, skipped: 0, playlistTitle: "" } as unknown as PlayResult;
const req = { guildId: "1", userId: "9", userChannelId: "5", botChannelId: null as string | null, query: "lofi" };
const notConnected = () => Object.assign(new Error("x"), { code: status.FAILED_PRECONDITION, details: "not connected to a voice channel" });

function volumeDeps(volume: number, play = vi.fn().mockResolvedValue(result)) {
  const setVolume = vi.fn().mockResolvedValue(undefined);
  const userAdded = vi.fn();
  const voice = { join: vi.fn().mockResolvedValue(undefined), rejoin: vi.fn().mockResolvedValue(undefined) };
  const d = { music: { play, enqueueTracks: vi.fn(), setVolume }, voice, log, defaultVolume: () => volume, autoplay: { userAdded } };
  return { d, voice, play, setVolume, userAdded };
}

describe("playForUser: default volume and autoplay", () => {
  it("sets the guild default volume after joining for a new session, before playing", async () => {
    const { d, voice, play, setVolume } = volumeDeps(60);
    await playForUser(d, req);
    expect(voice.join).toHaveBeenCalled();
    expect(setVolume).toHaveBeenCalledWith("1", 60);
    expect(setVolume.mock.invocationCallOrder[0]).toBeLessThan(play.mock.invocationCallOrder[0]!);
  });

  it("leaves the volume alone when the bot is already connected", async () => {
    const { d, setVolume } = volumeDeps(60);
    await playForUser(d, { ...req, botChannelId: "5" });
    expect(setVolume).not.toHaveBeenCalled();
  });

  it("does not call anything when the default is the music server's own 100%", async () => {
    const { d, setVolume } = volumeDeps(100);
    await playForUser(d, req);
    expect(setVolume).not.toHaveBeenCalled();
  });

  it("applies it again after a rejoin (the music server lost the player)", async () => {
    const play = vi.fn().mockRejectedValueOnce(notConnected()).mockResolvedValueOnce(result);
    const { d, setVolume, voice } = volumeDeps(40, play);
    await playForUser(d, { ...req, botChannelId: "5" });
    expect(voice.rejoin).toHaveBeenCalled();
    expect(setVolume).toHaveBeenCalledWith("1", 40);
  });

  it("a failing volume call does not stop playback", async () => {
    const { d, setVolume, play } = volumeDeps(60);
    setVolume.mockRejectedValueOnce(new Error("boom"));
    expect(await playForUser(d, req)).toEqual({ ok: true, result });
    expect(play).toHaveBeenCalled();
  });

  it("tells autoplay a user added something, but not when the join failed", async () => {
    const ok = volumeDeps(100);
    await playForUser(ok.d, req);
    expect(ok.userAdded).toHaveBeenCalledWith("1");

    const failed = volumeDeps(100);
    failed.voice.join.mockRejectedValue(new Error("x"));
    await playForUser(failed.d, req);
    expect(failed.userAdded).not.toHaveBeenCalled();
  });
});

describe("SavedQueue: restoring applies the guild volume", () => {
  const track = (id: string): TrackInfo => ({ id, title: `T${id}`, url: `https://y/${id}`, durationMs: 200_000, requestedBy: "u1", thumbnailUrl: "" });

  it("applies the current guild volume, not the volume saved in the snapshot", async () => {
    const db = new Database(":memory:");
    const live: QueueSnapshot = { current: track("a"), upcoming: [], paused: false, positionMs: 0, loopMode: "LOOP_OFF", volume: 100 };
    const music = {
      getQueue: vi.fn(async () => live),
      enqueueTracks: vi.fn(async (_g: string, tracks: TrackInfo[], _p: string, _t: string, _s?: number) => ({ track: tracks[0]!, position: 0, added: tracks.length, skipped: 0, playlistTitle: "" })),
      setLoop: vi.fn(async (_g: string, _m: string) => undefined),
      setVolume: vi.fn(async (_g: string, _v: number) => undefined),
    };
    const voice = { join: vi.fn(async (_g: string, _c: string) => undefined), rejoin: vi.fn(async (_g: string, _c: string) => undefined) };
    const saved = new SavedQueue({ db, music, voice, botChannelId: () => null, humansIn: () => 1, onChange: () => undefined, defaultVolume: () => 60, log });
    db.saveSnapshot({ guildId: "g1", voiceChannelId: "vc1", current: track("a"), positionMs: 1000, upcoming: [], loopMode: "LOOP_OFF", volume: 70, resumable: true, updatedAt: Date.now() });
    expect((await saved.restore("g1", "vc1", null)).ok).toBe(true);
    expect(voice.join).toHaveBeenCalled(); // a new session...
    expect(music.setVolume.mock.calls).toEqual([["g1", 60]]); // ...at the guild volume, once
  });
});
