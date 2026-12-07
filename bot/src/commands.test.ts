import { describe, expect, it, vi } from "vitest";
import { commandDefinitions, handleButton, handleCommand } from "./commands.js";
import { Database } from "./database.js";
import { messages } from "./messages.js";
import type { TrackInfo } from "./musicClient.js";
import { ClearUndoStore } from "./undoStore.js";

function fakeWebInteraction(locale: string) {
  return {
    commandName: "web",
    guildId: "111111111111111111",
    locale,
    inCachedGuild: () => true,
    deferReply: vi.fn(async () => undefined),
    editReply: vi.fn(async (_reply: unknown) => undefined),
  };
}

const log = { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() };

describe("/web", () => {
  it("posts the console link for everyone in the channel", async () => {
    const i = fakeWebInteraction("zh-TW");
    await handleCommand({ webUrl: "https://dcdj.example", log } as never, i as never);
    expect(i.deferReply).toHaveBeenCalledWith({ ephemeral: false });
    expect(String(i.editReply.mock.calls[0]?.[0])).toContain("https://dcdj.example");
  });

  it("keeps the 'console is disabled' notice private", async () => {
    const i = fakeWebInteraction("zh-TW");
    await handleCommand({ webUrl: undefined, log } as never, i as never);
    expect(i.deferReply).toHaveBeenCalledWith({ ephemeral: true });
    expect(i.editReply).toHaveBeenCalledWith(messages("zh-TW").webDisabled);
  });

  it("replies in the invoking user's locale", async () => {
    const zh = fakeWebInteraction("zh-TW");
    await handleCommand({ webUrl: undefined, log } as never, zh as never);
    expect(zh.editReply).toHaveBeenCalledWith("網頁控制台未啟用。");

    const en = fakeWebInteraction("en-US");
    await handleCommand({ webUrl: undefined, log } as never, en as never);
    expect(en.editReply).toHaveBeenCalledWith("The web console is not enabled.");

    const other = fakeWebInteraction("ja");
    await handleCommand({ webUrl: undefined, log } as never, other as never);
    expect(other.editReply).toHaveBeenCalledWith("The web console is not enabled.");
  });

  it("replies to DMs in the user's locale too", async () => {
    const i = { ...fakeWebInteraction("en-GB"), inCachedGuild: () => false, reply: vi.fn(async (_r: unknown) => undefined) };
    await handleCommand({ webUrl: undefined, log } as never, i as never);
    expect(i.reply).toHaveBeenCalledWith({ content: "This only works in a server.", ephemeral: true });
  });
});

describe("command definitions", () => {
  const hasCjk = (s: string) => /[㐀-鿿]/.test(s);

  it("keeps the English command names", () => {
    expect(commandDefinitions.map((c) => c.name)).toEqual([
      "play", "skip", "previous", "stop", "pause", "resume", "web", "queue", "nowplaying", "loop", "shuffle", "clear", "remove", "seek", "playlist",
    ]);
  });

  it("has an English base description and a zh-TW localization for every command, option and choice", () => {
    for (const c of commandDefinitions) {
      expect(c.description, c.name).not.toMatch(/[㐀-鿿]/);
      expect(hasCjk(c.description_localizations?.["zh-TW"] ?? ""), c.name).toBe(true);
      for (const o of c.options ?? []) {
        expect(hasCjk(o.description), `${c.name}.${o.name}`).toBe(false);
        expect(hasCjk(o.description_localizations?.["zh-TW"] ?? ""), `${c.name}.${o.name}`).toBe(true);
        for (const choice of "choices" in o ? (o.choices ?? []) : []) {
          expect(hasCjk(choice.name), String(choice.value)).toBe(false);
          expect(hasCjk(choice.name_localizations?.["zh-TW"] ?? ""), String(choice.value)).toBe(true);
        }
      }
    }
  });
});

describe("onActivity emissions on Discord commands & Now Playing buttons", () => {
  const track = (id: string): TrackInfo => ({ id, title: `Track ${id}`, url: `https://y/${id}`, durationMs: 1000, requestedBy: "u1", thumbnailUrl: "" });

  function makeEnv() {
    const db = new Database(":memory:");
    const pl = db.playlists.create("u1", "My Mix", "", 100, {
      tracks: [
        { title: "P1", url: "https://y/p1", durationMs: 1000, thumbnailUrl: "", searchQuery: "" },
        { title: "P2", url: "https://y/p2", durationMs: 1000, thumbnailUrl: "", searchQuery: "" },
      ],
      maxSize: 100,
    })!;
    const music = {
      play: vi.fn(async () => ({ track: track("1"), position: 0, added: 1, skipped: 0, playlistTitle: "" })),
      enqueueTracks: vi.fn(async (_g: string, tracks: TrackInfo[], _p: string, title: string) => ({ track: tracks[0]!, position: 1, added: tracks.length, skipped: 0, playlistTitle: title })),
      skip: vi.fn(async () => ({ skipped: track("cur") })),
      previous: vi.fn(async () => ({ track: track("prev"), restarted: false })),
      getQueue: vi.fn(async () => ({ current: track("cur"), upcoming: [], paused: false, positionMs: 0, loopMode: "LOOP_OFF", volume: 100 })),
    };
    const onActivity = vi.fn();
    const ctx = {
      music,
      voice: { join: vi.fn(async () => undefined), rejoin: vi.fn(async () => undefined) },
      nowPlaying: { setChannel: vi.fn() },
      undo: new ClearUndoStore(),
      playlists: db.playlists,
      onActivity,
      log,
    };
    const guild = { id: "g1", members: { me: { voice: { channelId: "vc1" } } } };
    const member = {
      id: "u1",
      displayName: "Mei",
      displayAvatarURL: () => "https://cdn.discordapp.com/avatars/u1/a.png",
      voice: { channelId: "vc1" },
      permissions: { has: () => true },
      roles: { cache: new Map() },
    };
    const cmd = (commandName: string, options: Record<string, unknown> = {}) => ({
      commandName,
      guildId: "g1",
      channelId: "text1",
      locale: "en-US",
      user: { id: "u1", username: "mei" },
      member,
      guild,
      options: {
        getString: (k: string) => options[k] as string,
        getBoolean: (k: string) => (options[k] as boolean | undefined) ?? null,
      },
      inCachedGuild: () => true,
      deferReply: vi.fn(async () => undefined),
      editReply: vi.fn(async () => undefined),
    });
    const btn = (action: string) => ({
      customId: `np:${action}`,
      guildId: "g1",
      locale: "en-US",
      user: { id: "u1", username: "mei" },
      member,
      guild,
      inCachedGuild: () => true,
      reply: vi.fn(async () => undefined),
      deferUpdate: vi.fn(async () => undefined),
    });
    return { ctx, music, pl, onActivity, cmd, btn };
  }

  it("emits on /play, /playlist play, /skip, /previous, and NP skip/previous buttons", async () => {
    const { ctx, music, pl, onActivity, cmd, btn } = makeEnv();
    const actor = { id: "u1", name: "Mei", avatarUrl: "https://cdn.discordapp.com/avatars/u1/a.png" };

    await handleCommand(ctx as never, cmd("play", { query: "song" }) as never);
    await handleCommand(ctx as never, cmd("play", { query: "song", next: true }) as never);
    await handleCommand(ctx as never, cmd("playlist", { name: String(pl.playlist.id), next: true }) as never);
    await handleCommand(ctx as never, cmd("skip") as never);
    await handleCommand(ctx as never, cmd("previous") as never);
    music.previous.mockResolvedValueOnce({ track: track("cur"), restarted: true });
    await handleButton(ctx as never, btn("previous") as never);
    await handleButton(ctx as never, btn("skip") as never);

    expect(onActivity.mock.calls).toEqual([
      ["g1", { kind: "play", actor, placement: "end", title: "Track 1" }],
      ["g1", { kind: "play", actor, placement: "next", title: "Track 1" }],
      ["g1", { kind: "play", actor, placement: "next", title: "My Mix", count: 2 }],
      ["g1", { kind: "skip", actor, title: "Track cur" }],
      ["g1", { kind: "previous", actor, restarted: false }],
      ["g1", { kind: "previous", actor, restarted: true }],
      ["g1", { kind: "skip", actor, title: "Track cur" }],
    ]);
  });
});
