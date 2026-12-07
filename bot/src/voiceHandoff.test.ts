import { pino } from "pino";
import { describe, expect, it, vi } from "vitest";
import type { MusicApi } from "./musicClient.js";
import { VoiceHandoff } from "./voiceHandoff.js";

const BOT = "100";
const log = pino({ level: "silent" });

function setup(updateVoice = vi.fn().mockResolvedValue(undefined)) {
  const leaveVoice = vi.fn().mockResolvedValue(undefined);
  const music = { updateVoice, leaveVoice } as unknown as MusicApi;
  const send = vi.fn();
  return { handoff: new VoiceHandoff(BOT, music, send, log), updateVoice, leaveVoice, send };
}

const state = (channel: string | null, user = BOT) => ({
  t: "VOICE_STATE_UPDATE",
  d: { user_id: user, guild_id: "1", channel_id: channel, session_id: "sess" },
});
const server = (endpoint: string | null = "voice.example:443") => ({
  t: "VOICE_SERVER_UPDATE",
  d: { guild_id: "1", token: "tok", endpoint },
});

describe("VoiceHandoff", () => {
  it("forwards to the music server only once both packets arrived, then resolves join", async () => {
    const { handoff, updateVoice, send } = setup();
    const joined = handoff.join("1", "42");
    expect(send).toHaveBeenCalledWith("1", "42");

    handoff.handleRaw(state("42"));
    expect(updateVoice).not.toHaveBeenCalled();
    handoff.handleRaw(server());

    await joined;
    expect(updateVoice).toHaveBeenCalledWith({
      guildId: "1",
      channelId: "42",
      userId: BOT,
      sessionId: "sess",
      token: "tok",
      endpoint: "voice.example:443",
    });
  });

  it("ignores voice state updates of other users", () => {
    const { handoff, updateVoice } = setup();
    void handoff.join("1", "42").catch(() => undefined);
    handoff.handleRaw(state("42", "999"));
    handoff.handleRaw(server());
    expect(updateVoice).not.toHaveBeenCalled();
  });

  it("rejects join when the music server refuses", async () => {
    const { handoff } = setup(vi.fn().mockRejectedValue(new Error("unavailable")));
    const joined = handoff.join("1", "42");
    handoff.handleRaw(state("42"));
    handoff.handleRaw(server());
    await expect(joined).rejects.toThrow("unavailable");
  });

  it("tells the music server when the bot is disconnected from voice", async () => {
    const { handoff, leaveVoice } = setup();
    const joined = handoff.join("1", "42");
    handoff.handleRaw(state("42"));
    handoff.handleRaw(server());
    await joined;

    handoff.handleRaw(state(null));
    expect(leaveVoice).toHaveBeenCalledWith("1");
  });

  it("rejoin disconnects first, then joins and does not treat the disconnect as a kick", async () => {
    const { handoff, updateVoice, leaveVoice, send } = setup();
    const first = handoff.join("1", "42");
    handoff.handleRaw(state("42"));
    handoff.handleRaw(server());
    await first;

    const rejoined = handoff.rejoin("1", "42");
    expect(handoff.isJoining("1")).toBe(true);
    expect(send).toHaveBeenLastCalledWith("1", null);
    handoff.handleRaw(state(null)); // Discord confirms the disconnect
    expect(handoff.isJoining("1")).toBe(true);
    await Promise.resolve();
    await Promise.resolve();
    expect(send).toHaveBeenLastCalledWith("1", "42");
    expect(leaveVoice).not.toHaveBeenCalled();

    handoff.handleRaw(state("42"));
    handoff.handleRaw(server("new.example:443"));
    await rejoined;
    expect(handoff.isJoining("1")).toBe(false);
    expect(updateVoice).toHaveBeenCalledTimes(2);
  });

  it("forwards again when Discord migrates the voice server", async () => {
    const { handoff, updateVoice } = setup();
    const joined = handoff.join("1", "42");
    handoff.handleRaw(state("42"));
    handoff.handleRaw(server());
    await joined;

    handoff.handleRaw(server("other.example:443"));
    expect(updateVoice).toHaveBeenCalledTimes(2);
    expect(updateVoice.mock.calls[1]?.[0].endpoint).toBe("other.example:443");
  });
});

describe("VoiceHandoff.joinedChannel", () => {
  async function joined() {
    const t = setup();
    const p = t.handoff.join("1", "42");
    t.handoff.handleRaw(state("42"));
    t.handoff.handleRaw(server());
    await p;
    return t;
  }

  it("records the channel once the music server accepted the connection", async () => {
    const t = setup();
    const p = t.handoff.join("1", "42");
    expect(t.handoff.joinedChannel("1")).toBeNull();
    t.handoff.handleRaw(state("42"));
    t.handoff.handleRaw(server());
    await p;
    expect(t.handoff.joinedChannel("1")).toBe("42");
  });

  it("forgets it when the bot leaves, is disconnected, or the connection is dropped", async () => {
    const a = await joined();
    await a.handoff.leave("1");
    expect(a.handoff.joinedChannel("1")).toBeNull();
    const b = await joined();
    b.handoff.handleRaw(state(null));
    expect(b.handoff.joinedChannel("1")).toBeNull();
    const c = await joined();
    c.handoff.dropLocal("1");
    expect(c.handoff.joinedChannel("1")).toBeNull();
  });

  it("reconcile forgets guilds the music server does not hold", async () => {
    const t = await joined();
    t.handoff.reconcile(new Set(["1"]));
    expect(t.handoff.joinedChannel("1")).toBe("42");
    t.handoff.reconcile(new Set());
    expect(t.handoff.joinedChannel("1")).toBeNull();
  });
});
