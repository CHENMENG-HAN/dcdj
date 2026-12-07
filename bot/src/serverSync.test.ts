import { pino } from "pino";
import { describe, expect, it, vi } from "vitest";
import type { GuildState, ServerState } from "./musicClient.js";
import { ServerSync } from "./serverSync.js";

const log = pino({ level: "silent" });

const guild = (guildId: string, connected: boolean): GuildState => ({
  guildId,
  connected,
  snapshot: { upcoming: [], paused: false, positionMs: 0, loopMode: "LOOP_OFF", volume: 100 },
});
const state = (instanceId: string, guilds: GuildState[]): ServerState => ({ instanceId, lastSeq: 0, guilds });

function setup(states: ServerState[], voiceGuilds: string[], joining: string[] = []) {
  const getState = vi.fn();
  states.forEach((s) => getState.mockResolvedValueOnce(s));
  const voice = { isJoining: (g: string) => joining.includes(g), dropLocal: vi.fn() };
  const nowPlaying = { interrupted: vi.fn().mockResolvedValue(undefined), resync: vi.fn().mockResolvedValue(undefined) };
  const sync = new ServerSync({ getState }, voice, nowPlaying, () => voiceGuilds, log);
  return { sync, voice, nowPlaying };
}

describe("ServerSync", () => {
  it("leaves voice channels the server no longer holds (server restarted)", async () => {
    const { sync, voice, nowPlaying } = setup([state("A", [guild("1", true)]), state("B", [])], ["1"]);
    await sync.run();
    expect(voice.dropLocal).not.toHaveBeenCalled();

    await sync.run(); // server restarted: new instance, no guild state
    expect(voice.dropLocal).toHaveBeenCalledWith("1");
    expect(nowPlaying.interrupted).toHaveBeenCalledWith("1", false);
  });

  it("keeps channels the server still holds and resyncs messages", async () => {
    const guilds = [guild("1", true)];
    const { sync, voice, nowPlaying } = setup([state("A", guilds)], ["1"]);
    await sync.run();
    expect(voice.dropLocal).not.toHaveBeenCalled();
    expect(nowPlaying.resync).toHaveBeenCalledWith(guilds);
  });

  it("does not drop a guild whose join is still in progress", async () => {
    const { sync, voice } = setup([state("A", [])], ["1"], ["1"]);
    await sync.run();
    expect(voice.dropLocal).not.toHaveBeenCalled();
  });

  it("handles a bot that started while the server had no connection (ghost in channel)", async () => {
    const { sync, voice } = setup([state("A", [])], ["7"]);
    await sync.run();
    expect(voice.dropLocal).toHaveBeenCalledWith("7");
  });

  it("survives getState failing", async () => {
    const getState = vi.fn().mockRejectedValue(new Error("unavailable"));
    const sync = new ServerSync({ getState }, { isJoining: () => false, dropLocal: vi.fn() }, { interrupted: vi.fn(), resync: vi.fn() }, () => [], log);
    await expect(sync.run()).resolves.toBeUndefined();
  });
});

describe("ServerSync with a saved queue", () => {
  function withSaved(lost: string[], canAuto: string[], voiceGuilds: string[]) {
    const getState = vi.fn().mockResolvedValue(state("B", []));
    const voice = { isJoining: () => false, dropLocal: vi.fn() };
    const nowPlaying = { interrupted: vi.fn().mockResolvedValue(undefined), resync: vi.fn().mockResolvedValue(undefined) };
    const saved = {
      adopt: vi.fn(),
      markLost: vi.fn(() => lost),
      canAutoResume: vi.fn((g: string) => canAuto.includes(g)),
      autoResume: vi.fn(async () => true),
    };
    const sync = new ServerSync({ getState }, voice, nowPlaying, () => voiceGuilds, log, saved);
    return { sync, voice, nowPlaying, saved };
  }

  it("auto-resumes a lost queue without dropping the voice state first", async () => {
    const { sync, voice, saved, nowPlaying } = withSaved(["1"], ["1"], ["1"]);
    await sync.run();
    expect(voice.dropLocal).not.toHaveBeenCalled();
    expect(saved.autoResume).toHaveBeenCalledWith("1");
    expect(nowPlaying.interrupted).toHaveBeenCalledWith("1", false);
  });

  it("leaves a lost queue resumable (and says so) when it cannot auto-resume", async () => {
    const { sync, voice, saved, nowPlaying } = withSaved(["1"], [], ["1"]);
    await sync.run();
    expect(voice.dropLocal).toHaveBeenCalledWith("1");
    expect(saved.autoResume).not.toHaveBeenCalled();
    expect(nowPlaying.interrupted).toHaveBeenCalledWith("1", true);
  });

  it("adopts the server guilds after every sync", async () => {
    const { sync, saved } = withSaved([], [], []);
    await sync.run();
    expect(saved.adopt).toHaveBeenCalled();
  });
});

describe("ServerSync reconciles the handoff joined channels", () => {
  it("forgets guilds the music server does not hold", async () => {
    const voice = { isJoining: () => false, dropLocal: vi.fn(), reconcile: vi.fn() };
    const getState = vi.fn().mockResolvedValue(state("A", [guild("1", true), guild("2", false)]));
    const sync = new ServerSync({ getState }, voice, { interrupted: vi.fn(), resync: vi.fn() }, () => [], log);
    await sync.run();
    expect(voice.reconcile).toHaveBeenCalledWith(new Set(["1"]));
  });
});
