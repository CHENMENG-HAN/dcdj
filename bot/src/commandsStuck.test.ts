import { describe, expect, it, vi } from "vitest";
import { handleButton, handleCommand } from "./commands.js";
import { messages } from "./messages.js";
import { NP_PREFIX } from "./nowPlaying.js";
import { ClearUndoStore } from "./undoStore.js";
import { DiscordDirectory } from "./web/directory.js";
import { decideAccess } from "./web/permissions.js";

const GUILD = "111111111111111111";
const BOT = "100";
const en = messages("en");
const log = { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() };

interface Opts {
  userVc?: string | null;
  /** What discord.js reports for the bot. */
  cached?: string | null;
  /** What VoiceHandoff recorded. */
  joined?: string | null;
  serverGuild?: { connected: boolean; current?: boolean; upcoming?: number } | null;
  dj?: boolean;
}

function setup(o: Opts = {}) {
  const { userVc = "vc1", cached = null, joined = null, serverGuild = null, dj = false } = o;
  const music = {
    skip: vi.fn(async () => ({ skipped: { title: "S" } })),
    stop: vi.fn(async () => undefined),
    getQueue: vi.fn(async () => ({ upcoming: [] })),
    getState: vi.fn(async () => ({
      instanceId: "A",
      lastSeq: 0,
      guilds: serverGuild
        ? [{ guildId: GUILD, connected: serverGuild.connected, snapshot: { current: serverGuild.current ? { title: "x" } : undefined, upcoming: Array.from({ length: serverGuild.upcoming ?? 0 }) } }]
        : [],
    })),
  };
  const voice = { joinedChannel: vi.fn(() => joined), leave: vi.fn(async () => undefined) };
  const saved = { stopped: vi.fn() };
  const settings = dj ? { getGuild: () => ({ djEnabled: true, djRoleId: "role" }) } : undefined;
  const ctx = { music, voice, saved, settings, nowPlaying: {}, log, undo: new ClearUndoStore() };
  const guild = { id: GUILD, client: { user: { id: BOT } }, voiceStates: { cache: new Map() }, members: { me: cached ? { voice: { channelId: cached } } : null } };
  const member = { id: "9", voice: { channelId: userVc, channel: null }, roles: { cache: new Set<string>() }, permissions: { has: () => false } };
  const base = { guildId: GUILD, locale: "en-US", user: { id: "9" }, member, guild, inCachedGuild: () => true };
  const command = (name: string) => ({ ...base, commandName: name, channelId: "t", options: {}, deferReply: vi.fn(async () => undefined), editReply: vi.fn(async (_r: unknown) => undefined) });
  return { ctx, music, voice, command, base };
}

describe("controls with a stale Discord voice cache", () => {
  it("/skip works when the cache says 'not in voice' but the bot joined that channel itself", async () => {
    const { ctx, music, command } = setup({ cached: null, joined: "vc1" });
    const i = command("skip");
    await handleCommand(ctx as never, i as never);
    expect(music.skip).toHaveBeenCalled();
    expect(i.editReply).not.toHaveBeenCalledWith(en.notPlaying);
  });

  it("still enforces the same-channel rule against the fallback channel", async () => {
    const { ctx, music, command } = setup({ cached: null, joined: "vc9" });
    const i = command("skip");
    await handleCommand(ctx as never, i as never);
    expect(music.skip).not.toHaveBeenCalled();
    expect(i.editReply).toHaveBeenCalledWith(en.needSameChannel);
  });

  it("answers notPlaying when the bot is truly not connected", async () => {
    const { ctx, music, command } = setup({ cached: null, joined: null });
    const i = command("skip");
    await handleCommand(ctx as never, i as never);
    expect(music.skip).not.toHaveBeenCalled();
    expect(i.editReply).toHaveBeenCalledWith(en.notPlaying);
  });

  it("Now Playing buttons use the fallback too", async () => {
    const { ctx, music, base } = setup({ cached: null, joined: "vc1" });
    const i = { ...base, customId: `${NP_PREFIX}skip`, reply: vi.fn(), deferUpdate: vi.fn(async () => undefined) };
    await handleButton(ctx as never, i as never);
    expect(i.reply).not.toHaveBeenCalled();
    expect(music.skip).toHaveBeenCalled();
  });
});

describe("/stop as a recovery path", () => {
  it("stops and leaves when no source knows the bot's channel but the music server holds the guild", async () => {
    const { ctx, music, voice, command } = setup({ serverGuild: { connected: true } });
    const i = command("stop");
    await handleCommand(ctx as never, i as never);
    expect(music.stop).toHaveBeenCalledWith(GUILD);
    expect(voice.leave).toHaveBeenCalledWith(GUILD);
    expect(i.editReply).toHaveBeenCalledWith(en.stopped);
  });

  it("also recovers when the server only has a track or queue", async () => {
    const { ctx, music, command } = setup({ serverGuild: { connected: false, upcoming: 2 } });
    await handleCommand(ctx as never, command("stop") as never);
    expect(music.stop).toHaveBeenCalled();
  });

  it("keeps 'not playing' when the server holds nothing either", async () => {
    const { ctx, music, voice, command } = setup({ serverGuild: null });
    const i = command("stop");
    await handleCommand(ctx as never, i as never);
    expect(music.stop).not.toHaveBeenCalled();
    expect(voice.leave).not.toHaveBeenCalled();
    expect(i.editReply).toHaveBeenCalledWith(en.notPlaying);
  });

  it("requires the user to be in a voice channel", async () => {
    const { ctx, music, command } = setup({ userVc: null, serverGuild: { connected: true } });
    const i = command("stop");
    await handleCommand(ctx as never, i as never);
    expect(music.stop).not.toHaveBeenCalled();
    expect(i.editReply).toHaveBeenCalledWith(en.needVoiceChannel);
  });

  it("still applies the DJ rules", async () => {
    const { ctx, music, command } = setup({ dj: true, serverGuild: { connected: true } });
    const i = command("stop");
    await handleCommand(ctx as never, i as never);
    expect(music.stop).not.toHaveBeenCalled();
    expect(i.editReply).toHaveBeenCalledWith(en.djRequired);
  });

  it("does not leave voice in the normal case (bot channel known)", async () => {
    const { ctx, music, voice, command } = setup({ cached: "vc1", serverGuild: { connected: true } });
    await handleCommand(ctx as never, command("stop") as never);
    expect(music.stop).toHaveBeenCalled();
    expect(voice.leave).not.toHaveBeenCalled();
  });
});

describe("web access uses the same helper", () => {
  const client = (cachedBot: string | null, userCh: string | null) =>
    ({
      user: { id: BOT },
      guilds: {
        cache: new Map([
          [GUILD, { id: GUILD, client: { user: { id: BOT } }, voiceStates: { cache: new Map([["9", { channelId: userCh }]]) }, members: { me: cachedBot ? { voice: { channelId: cachedBot } } : null }, channels: { cache: new Map() } }],
        ]),
      },
    }) as never;

  it("a stale cache does not make the web console think the bot is idle (block follows the fallback)", () => {
    const dir = new DiscordDirectory(client(null, "vc2"), Date.now, () => "vc1");
    expect(dir.botChannelId(GUILD)).toBe("vc1");
    expect(decideAccess({ isMember: true, userChannelId: dir.userChannelId(GUILD, "9"), botChannelId: dir.botChannelId(GUILD) })).toEqual({ view: true, block: "other-channel" });
    const same = new DiscordDirectory(client(null, "vc1"), Date.now, () => "vc1");
    expect(decideAccess({ isMember: true, userChannelId: same.userChannelId(GUILD, "9"), botChannelId: same.botChannelId(GUILD) })).toEqual({ view: true, block: null });
  });

  it("agrees with the slash commands: cache first, otherwise the joined channel, otherwise null", () => {
    expect(new DiscordDirectory(client("vc5", null), Date.now, () => "vc1").botChannelId(GUILD)).toBe("vc5");
    expect(new DiscordDirectory(client(null, null)).botChannelId(GUILD)).toBeNull();
  });
});
