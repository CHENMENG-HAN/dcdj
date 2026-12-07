import { describe, expect, it, vi } from "vitest";
import { CLEAR_UNDO_PREFIX, commandDefinitions, handleButton, handleCommand } from "./commands.js";
import { messages } from "./messages.js";
import type { TrackInfo } from "./musicClient.js";
import { SpotifyError } from "./spotify.js";
import { ClearUndoStore, UNDO_TTL_MS } from "./undoStore.js";

const log = { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() };

describe("command definitions: M7 additions", () => {
  it("/play has an optional, localized boolean `next` option", () => {
    const play = commandDefinitions.find((c) => c.name === "play")!;
    const next = play.options?.find((o) => o.name === "next") as { type: number; required?: boolean; description: string; description_localizations?: Record<string, string> };
    expect(next.type).toBe(5); // BOOLEAN
    expect(next.required).toBeFalsy();
    expect(next.description).toBe("Play next");
    expect(next.description_localizations?.["zh-TW"]).toBe("插播：排在下一首");
    expect(play.options?.find((o) => o.name === "query")?.required).toBe(true);
  });

  it("/clear exists with an English description and a zh-TW localization", () => {
    const clear = commandDefinitions.find((c) => c.name === "clear")!;
    expect(clear.description).toMatch(/clear/i);
    expect(clear.description).not.toMatch(/[㐀-鿿]/);
    expect(clear.description_localizations?.["zh-TW"]).toMatch(/清除/);
  });
});

const GUILD = "111111111111111111";
const track = (id: string): TrackInfo => ({ id, title: `Song ${id}`, url: `https://y/${id}`, durationMs: 1000, requestedBy: "7", thumbnailUrl: "", searchQuery: "q" });

function cmd(name: string, opts: { locale?: string; userVc?: string | null; botVc?: string | null; options?: Record<string, unknown> } = {}) {
  const { locale = "en-US", userVc = "vc1", botVc = "vc1", options = {} } = opts;
  return {
    commandName: name,
    guildId: GUILD,
    channelId: "text1",
    locale,
    user: { id: "9" },
    member: { voice: { channelId: userVc } },
    guild: { members: { me: { voice: { channelId: botVc } } } },
    options: {
      getString: (k: string) => options[k] as string,
      getBoolean: (k: string) => (options[k] as boolean | undefined) ?? null,
    },
    inCachedGuild: () => true,
    deferReply: vi.fn(async () => undefined),
    editReply: vi.fn(async (_r: unknown) => undefined),
  };
}

function fakeCtx(over: Record<string, unknown> = {}) {
  const music = {
    play: vi.fn(async (..._args: unknown[]) => ({ track: track("1"), position: 1, added: 1, skipped: 0, playlistTitle: "" })),
    enqueueTracks: vi.fn(async (_g: string, tracks: TrackInfo[], _p: string, _t: string) => ({ track: tracks[0], position: 1, added: tracks.length, skipped: 0, playlistTitle: "Mix" })),
    clearQueue: vi.fn(async (): Promise<{ cleared: TrackInfo[] }> => ({ cleared: [track("a"), track("b")] })),
  };
  const voice = { join: vi.fn(async () => undefined), rejoin: vi.fn(async () => undefined) };
  const ctx = { music, voice, nowPlaying: { setChannel: vi.fn() }, log, undo: new ClearUndoStore(), ...over };
  return { ctx, music, voice };
}

describe("/play next and Spotify", () => {
  it("plays at the end by default and next when the option is set", async () => {
    const { ctx, music } = fakeCtx();
    await handleCommand(ctx as never, cmd("play", { options: { query: "lofi" } }) as never);
    await handleCommand(ctx as never, cmd("play", { options: { query: "lofi", next: true } }) as never);
    await handleCommand(ctx as never, cmd("play", { options: { query: "lofi", next: false } }) as never);
    expect(music.play.mock.calls.map((c) => c[3])).toEqual(["PLACEMENT_END", "PLACEMENT_NEXT", "PLACEMENT_END"]);
  });

  it("answers a Spotify link with the localized 'not enabled' message when Spotify is off", async () => {
    const { ctx, music } = fakeCtx();
    const en = cmd("play", { options: { query: "https://open.spotify.com/track/abcdefghij1234567890ab" } });
    await handleCommand(ctx as never, en as never);
    expect(en.editReply).toHaveBeenCalledWith("Spotify links aren't enabled on this server.");
    const zh = cmd("play", { locale: "zh-TW", options: { query: "spotify:track:abcdefghij1234567890ab" } });
    await handleCommand(ctx as never, zh as never);
    expect(zh.editReply).toHaveBeenCalledWith("此伺服器未啟用 Spotify 連結。");
    expect(music.play).not.toHaveBeenCalled();
  });

  it("queues Spotify tracks through EnqueueTracks and reports the playlist", async () => {
    const resolve = vi.fn(async () => ({ kind: "album" as const, title: "Mix", tracks: [track("a"), track("b")], skipped: 0 }));
    const { ctx, music } = fakeCtx({ spotify: { resolve } });
    const i = cmd("play", { options: { query: "https://open.spotify.com/album/abcdefghij1234567890ab", next: true } });
    await handleCommand(ctx as never, i as never);
    expect(music.enqueueTracks).toHaveBeenCalledWith(GUILD, [track("a"), track("b")], "PLACEMENT_NEXT", "Mix");
    expect(String(i.editReply.mock.calls[0]?.[0])).toContain("Mix");
  });

  it("shows a localized message when Spotify fails or finds nothing", async () => {
    const failing = fakeCtx({ spotify: { resolve: vi.fn().mockRejectedValue(new SpotifyError("failed", "HTTP 500")) } });
    const i = cmd("play", { locale: "zh-TW", options: { query: "spotify:track:abcdefghij1234567890ab" } });
    await handleCommand(failing.ctx as never, i as never);
    expect(i.editReply).toHaveBeenCalledWith(messages("zh-TW").errors.spotifyFailed);

    const missing = fakeCtx({ spotify: { resolve: vi.fn().mockRejectedValue(new SpotifyError("not_found", "HTTP 404")) } });
    const j = cmd("play", { options: { query: "spotify:track:abcdefghij1234567890ab" } });
    await handleCommand(missing.ctx as never, j as never);
    expect(j.editReply).toHaveBeenCalledWith(messages("en").errors.notFound);
  });
});

describe("/clear", () => {
  it("clears, reports the count and offers an Undo button backed by the shared store", async () => {
    const { ctx, music } = fakeCtx();
    const i = cmd("clear");
    await handleCommand(ctx as never, i as never);
    expect(music.clearQueue).toHaveBeenCalledWith(GUILD);
    const reply = i.editReply.mock.calls[0]?.[0] as { content: string; components: { toJSON(): { components: { custom_id: string; label: string }[] } }[] };
    expect(reply.content).toBe("🧹 Cleared 2 tracks");
    const button = reply.components[0]!.toJSON().components[0]!;
    expect(button.label).toBe("↩ Undo");
    expect(button.custom_id.startsWith(CLEAR_UNDO_PREFIX)).toBe(true);
    const token = button.custom_id.slice(CLEAR_UNDO_PREFIX.length);
    expect(ctx.undo.take(GUILD, token)?.tracks).toEqual([track("a"), track("b")]);
  });

  it("localizes the reply and the button", async () => {
    const { ctx } = fakeCtx();
    const i = cmd("clear", { locale: "zh-TW" });
    await handleCommand(ctx as never, i as never);
    const reply = i.editReply.mock.calls[0]?.[0] as { content: string; components: { toJSON(): { components: { label: string }[] } }[] };
    expect(reply.content).toBe("🧹 已清除 2 首");
    expect(reply.components[0]!.toJSON().components[0]!.label).toBe("↩ 復原");
  });

  it("says so, with no button, when there was nothing to clear", async () => {
    const { ctx, music } = fakeCtx();
    music.clearQueue.mockResolvedValueOnce({ cleared: [] });
    const i = cmd("clear");
    await handleCommand(ctx as never, i as never);
    expect(i.editReply).toHaveBeenCalledWith("There's nothing to clear.");
  });

  it("needs the same voice channel as the bot", async () => {
    const { ctx, music } = fakeCtx();
    const none = cmd("clear", { userVc: null });
    await handleCommand(ctx as never, none as never);
    expect(none.editReply).toHaveBeenCalledWith(messages("en").needVoiceChannel);
    const other = cmd("clear", { userVc: "vc2" });
    await handleCommand(ctx as never, other as never);
    expect(other.editReply).toHaveBeenCalledWith(messages("en").needSameChannel);
    expect(music.clearQueue).not.toHaveBeenCalled();
  });

  it("removes the Undo button after 60 seconds, leaving the text", async () => {
    vi.useFakeTimers();
    try {
      const { ctx } = fakeCtx();
      const i = cmd("clear");
      await handleCommand(ctx as never, i as never);
      expect(i.editReply).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(UNDO_TTL_MS + 1);
      expect(i.editReply).toHaveBeenCalledTimes(2);
      expect(i.editReply.mock.calls[1]?.[0]).toEqual({ components: [] });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("Undo button", () => {
  function press(token: string, opts: { locale?: string; userVc?: string | null; botVc?: string | null; guildId?: string } = {}) {
    const { locale = "en-US", userVc = "vc1", botVc = "vc1", guildId = GUILD } = opts;
    return {
      customId: CLEAR_UNDO_PREFIX + token,
      guildId,
      locale,
      member: { voice: { channelId: userVc } },
      guild: { members: { me: { voice: { channelId: botVc } } } },
      inCachedGuild: () => true,
      reply: vi.fn(async (_r: unknown) => undefined),
      update: vi.fn(async (_r: unknown) => undefined),
      followUp: vi.fn(async (_r: unknown) => undefined),
    };
  }

  function cleared() {
    const f = fakeCtx();
    const token = f.ctx.undo.save(GUILD, [track("a"), track("b")]);
    return { ...f, token };
  }

  it("restores the tracks at the end, then removes the button", async () => {
    const { ctx, music, token } = cleared();
    const i = press(token);
    await handleButton(ctx as never, i as never);
    expect(music.enqueueTracks).toHaveBeenCalledWith(GUILD, [track("a"), track("b")], "PLACEMENT_END", "");
    expect(i.update).toHaveBeenCalledWith({ content: "↩️ Restored 2 tracks", components: [] });
  });

  it("works once: a second press only removes the button and says it expired", async () => {
    const { ctx, music, token } = cleared();
    await handleButton(ctx as never, press(token) as never);
    const again = press(token, { locale: "zh-TW" });
    await handleButton(ctx as never, again as never);
    expect(music.enqueueTracks).toHaveBeenCalledTimes(1);
    expect(again.update).toHaveBeenCalledWith({ components: [] });
    expect(again.followUp).toHaveBeenCalledWith({ content: messages("zh-TW").undoExpired, ephemeral: true });
  });

  it("expires after 60 seconds", async () => {
    let now = 0;
    const store = new ClearUndoStore(() => now);
    const { ctx, music } = fakeCtx({ undo: store });
    const token = store.save(GUILD, [track("a")]);
    now = UNDO_TTL_MS + 1;
    const i = press(token);
    await handleButton(ctx as never, i as never);
    expect(music.enqueueTracks).not.toHaveBeenCalled();
    expect(i.followUp).toHaveBeenCalledWith({ content: messages("en").undoExpired, ephemeral: true });
  });

  it("refuses someone who is not in the bot's voice channel, and leaves the undo usable", async () => {
    const { ctx, music, token } = cleared();
    const away = press(token, { userVc: "vc2" });
    await handleButton(ctx as never, away as never);
    expect(away.reply).toHaveBeenCalledWith({ content: messages("en").needSameChannel, ephemeral: true });
    const silent = press(token, { userVc: null, locale: "zh-TW" });
    await handleButton(ctx as never, silent as never);
    expect(silent.reply).toHaveBeenCalledWith({ content: messages("zh-TW").needVoiceChannel, ephemeral: true });
    expect(music.enqueueTracks).not.toHaveBeenCalled();
    await handleButton(ctx as never, press(token) as never);
    expect(music.enqueueTracks).toHaveBeenCalledTimes(1);
  });

  it("a token from another guild or an old clear does nothing", async () => {
    const { ctx, music, token } = cleared();
    await handleButton(ctx as never, press(token, { guildId: "222222222222222222" }) as never);
    expect(music.enqueueTracks).not.toHaveBeenCalled();
    ctx.undo.save(GUILD, [track("z")]); // a newer clear replaces it
    await handleButton(ctx as never, press(token) as never);
    expect(music.enqueueTracks).not.toHaveBeenCalled();
  });

  it("reports a failed restore privately and keeps the button working", async () => {
    const { ctx, music, token } = cleared();
    music.enqueueTracks.mockRejectedValueOnce(Object.assign(new Error("x"), { code: 14, details: "down" }));
    const first = press(token);
    await handleButton(ctx as never, first as never);
    expect(first.reply).toHaveBeenCalledWith({ content: messages("en").errors.unavailable, ephemeral: true });
    expect(first.update).not.toHaveBeenCalled();
    const retry = press(token);
    await handleButton(ctx as never, retry as never);
    expect(retry.update).toHaveBeenCalledWith({ content: "↩️ Restored 2 tracks", components: [] });
  });
});

describe("during a music quiz", () => {
  it("answers playback commands privately and leaves the player alone, except /web", async () => {
    const { ctx, music } = fakeCtx({ quizPlaying: (g: string) => g === GUILD });
    for (const name of ["play", "clear", "skip", "queue", "nowplaying"]) {
      const i = { ...cmd(name, { locale: "zh-TW", options: { query: "x" } }), reply: vi.fn(async (_r: unknown) => undefined) };
      await handleCommand(ctx as never, i as never);
      expect(i.reply, name).toHaveBeenCalledWith({ content: messages("zh-TW").quiz.active, ephemeral: true });
      expect(i.deferReply).not.toHaveBeenCalled();
    }
    expect(music.play).not.toHaveBeenCalled();
    expect(music.clearQueue).not.toHaveBeenCalled();

    const web = { ...cmd("web"), reply: vi.fn(async (_r: unknown) => undefined) };
    await handleCommand(ctx as never, web as never);
    expect(web.reply).not.toHaveBeenCalled();
    expect(web.deferReply).toHaveBeenCalled();
  });

  it("refuses the Now Playing and Undo buttons", async () => {
    const { ctx, music } = fakeCtx({ quizPlaying: () => true });
    const token = ctx.undo.save(GUILD, [track("a")]);
    const i = { customId: CLEAR_UNDO_PREFIX + token, guildId: GUILD, locale: "en-US", reply: vi.fn(async (_r: unknown) => undefined), update: vi.fn() };
    await handleButton(ctx as never, i as never);
    expect(i.reply).toHaveBeenCalledWith({ content: messages("en").quiz.active, ephemeral: true });
    expect(music.enqueueTracks).not.toHaveBeenCalled();
  });
});
