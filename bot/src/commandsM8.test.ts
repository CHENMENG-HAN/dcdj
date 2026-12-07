import { describe, expect, it, vi } from "vitest";
import { commandDefinitions, handleButton, handleCommand } from "./commands.js";
import { messages } from "./messages.js";
import type { TrackInfo } from "./musicClient.js";
import { renderButtons } from "./nowPlaying.js";
import { ClearUndoStore } from "./undoStore.js";

const log = { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() };
const GUILD = "111111111111111111";
const track = (id: string): TrackInfo => ({ id, title: `Song ${id}`, url: `https://y/${id}`, durationMs: 1000, requestedBy: "7", thumbnailUrl: "" });

function cmd(name: string, opts: { locale?: string; userVc?: string | null; botVc?: string | null } = {}) {
  const { locale = "en-US", userVc = "vc1", botVc = "vc1" } = opts;
  return {
    commandName: name,
    guildId: GUILD,
    channelId: "text1",
    locale,
    user: { id: "9" },
    member: { voice: { channelId: userVc } },
    guild: { members: { me: { voice: { channelId: botVc } } } },
    options: { getString: () => null, getBoolean: () => null },
    inCachedGuild: () => true,
    deferReply: vi.fn(async () => undefined),
    editReply: vi.fn(async (_r: unknown) => undefined),
  };
}

function ctxWith(over: Record<string, unknown> = {}) {
  const music = {
    previous: vi.fn(async (_g: string): Promise<{ track?: TrackInfo; restarted: boolean }> => ({ track: track("p"), restarted: false })),
    resume: vi.fn(async (_g: string) => undefined),
    stop: vi.fn(async (_g: string) => undefined),
  };
  const saved = {
    resumableInfo: vi.fn((): unknown => null),
    restore: vi.fn(async (..._a: unknown[]): Promise<unknown> => ({ ok: true, restored: 3 })),
    stopped: vi.fn(),
  };
  const nowPlaying = { setChannel: vi.fn() };
  const ctx = { music, saved, nowPlaying, voice: {}, log, undo: new ClearUndoStore(), ...over };
  return { ctx, music, saved, nowPlaying };
}

describe("/previous", () => {
  it("is defined with localized descriptions", () => {
    const def = commandDefinitions.find((c) => c.name === "previous")!;
    expect(def.description).not.toMatch(/[㐀-鿿]/);
    expect(def.description_localizations?.["zh-TW"]).toMatch(/上一首/);
  });

  it("reports the previous track, or the restarted one, in the user locale", async () => {
    const { ctx, music } = ctxWith();
    const en = cmd("previous");
    await handleCommand(ctx as never, en as never);
    expect(en.editReply).toHaveBeenCalledWith("⏮️ Previous: **Song p**");

    music.previous.mockResolvedValueOnce({ track: track("r"), restarted: true });
    const zh = cmd("previous", { locale: "zh-TW" });
    await handleCommand(ctx as never, zh as never);
    expect(zh.editReply).toHaveBeenCalledWith("⏮️ 重新播放 **Song r**");
  });

  it("needs the same voice channel as the bot", async () => {
    const { ctx, music } = ctxWith();
    const i = cmd("previous", { userVc: "vc2" });
    await handleCommand(ctx as never, i as never);
    expect(i.editReply).toHaveBeenCalledWith(messages("en").needSameChannel);
    expect(music.previous).not.toHaveBeenCalled();
  });
});

describe("/resume", () => {
  it("still unpauses when nothing is saved", async () => {
    const { ctx, music, saved } = ctxWith();
    const i = cmd("resume");
    await handleCommand(ctx as never, i as never);
    expect(music.resume).toHaveBeenCalledWith(GUILD);
    expect(saved.restore).not.toHaveBeenCalled();
    expect(i.editReply).toHaveBeenCalledWith("▶️ Resumed");
  });

  it("restores the saved queue into the user channel when the bot is idle", async () => {
    const { ctx, music, saved, nowPlaying } = ctxWith();
    saved.resumableInfo.mockReturnValue({ count: 3 });
    const i = cmd("resume", { botVc: null });
    await handleCommand(ctx as never, i as never);
    expect(saved.restore).toHaveBeenCalledWith(GUILD, "vc1", null);
    expect(nowPlaying.setChannel).toHaveBeenCalledWith(GUILD, "text1");
    expect(music.resume).not.toHaveBeenCalled();
    expect(i.editReply).toHaveBeenCalledWith("▶️ Restored 3 tracks and resumed playback");
  });

  it("asks for a voice channel, refuses another channel, and reports a failed join", async () => {
    const { ctx, saved } = ctxWith();
    saved.resumableInfo.mockReturnValue({ count: 1 });
    const none = cmd("resume", { userVc: null, botVc: null });
    await handleCommand(ctx as never, none as never);
    expect(none.editReply).toHaveBeenCalledWith(messages("en").needVoiceChannel);
    const other = cmd("resume", { userVc: "vc2", botVc: "vc1" });
    await handleCommand(ctx as never, other as never);
    expect(other.editReply).toHaveBeenCalledWith(messages("en").needSameChannel);
    saved.restore.mockResolvedValueOnce({ ok: false, reason: "join-failed" });
    const fail = cmd("resume", { botVc: null, locale: "zh-TW" });
    await handleCommand(ctx as never, fail as never);
    expect(fail.editReply).toHaveBeenCalledWith(messages("zh-TW").joinFailed);
    expect(saved.restore).toHaveBeenCalledTimes(1);
  });

  it("falls back to a normal resume if the snapshot vanished meanwhile", async () => {
    const { ctx, music, saved } = ctxWith();
    saved.resumableInfo.mockReturnValue({ count: 1 });
    saved.restore.mockResolvedValueOnce({ ok: false, reason: "nothing_saved" });
    await handleCommand(ctx as never, cmd("resume") as never);
    expect(music.resume).toHaveBeenCalled();
  });
});

describe("/stop and the Now Playing buttons", () => {
  it("/stop discards the saved queue", async () => {
    const { ctx, saved } = ctxWith();
    await handleCommand(ctx as never, cmd("stop") as never);
    expect(saved.stopped).toHaveBeenCalledWith(GUILD);
  });

  const press = (action: string) => ({
    customId: `np:${action}`,
    guildId: GUILD,
    locale: "en-US",
    member: { voice: { channelId: "vc1" } },
    guild: { members: { me: { voice: { channelId: "vc1" } } } },
    inCachedGuild: () => true,
    reply: vi.fn(async (_r: unknown) => undefined),
    deferUpdate: vi.fn(async () => undefined),
  });

  it("has a previous button before pause, and it calls Previous", async () => {
    const ids = renderButtons({ paused: false, loopMode: "LOOP_OFF", volume: 100 }, "en").toJSON().components.map((c) => (c as { custom_id: string }).custom_id);
    expect(ids).toEqual(["np:previous", "np:toggle", "np:skip", "np:stop", "np:loop"]);
    const { ctx, music } = ctxWith();
    const i = press("previous");
    await handleButton(ctx as never, i as never);
    expect(music.previous).toHaveBeenCalledWith(GUILD);
    expect(i.deferUpdate).toHaveBeenCalled();
  });

  it("the stop button discards the saved queue", async () => {
    const { ctx, saved } = ctxWith();
    await handleButton(ctx as never, press("stop") as never);
    expect(saved.stopped).toHaveBeenCalledWith(GUILD);
  });
});
