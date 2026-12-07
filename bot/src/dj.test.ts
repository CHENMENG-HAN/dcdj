import { PermissionFlagsBits } from "discord.js";
import { describe, expect, it, vi } from "vitest";
import { CLEAR_UNDO_PREFIX, handleButton, handleCommand } from "./commands.js";
import { djFactsFromDirectory, djFactsFromMember, djRestricted, isDj, ownsTrack, type DjFacts } from "./dj.js";
import { messages } from "./messages.js";
import type { QueueSnapshot, TrackInfo } from "./musicClient.js";
import type { GuildSettings } from "./settings.js";
import { ClearUndoStore } from "./undoStore.js";

const ROLE = "700000000000000001";
const GUILD = "111111111111111111";
const ME = "9";
const log = { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() };
const en = messages("en");

const facts = (over: Partial<DjFacts> = {}): DjFacts => ({ djEnabled: true, djRoleId: ROLE, hasRole: false, manageGuild: false, aloneWithBot: false, ...over });

describe("the DJ rule", () => {
  it("only restricts when DJ mode is on AND a role is chosen", () => {
    expect(djRestricted({ djEnabled: true, djRoleId: ROLE })).toBe(true);
    expect(djRestricted({ djEnabled: true, djRoleId: null })).toBe(false);
    expect(djRestricted({ djEnabled: false, djRoleId: ROLE })).toBe(false);
  });

  it("makes everybody a DJ while the restriction is off", () => {
    expect(isDj(facts({ djEnabled: false }))).toBe(true);
    expect(isDj(facts({ djRoleId: null }))).toBe(true);
  });

  it("makes a member a DJ with the role, Manage Server, or alone with the bot", () => {
    expect(isDj(facts())).toBe(false);
    expect(isDj(facts({ hasRole: true }))).toBe(true);
    expect(isDj(facts({ manageGuild: true }))).toBe(true);
    expect(isDj(facts({ aloneWithBot: true }))).toBe(true);
  });

  it("lets a non-DJ act on their own tracks and autoplay's, nobody else's", () => {
    expect(ownsTrack("1", "1")).toBe(true);
    expect(ownsTrack("1", "autoplay")).toBe(true);
    expect(ownsTrack("1", "2")).toBe(false);
  });
});

describe("DJ facts", () => {
  const botChannel = "vc1";
  const member = (over: { roles?: string[]; manage?: boolean; vc?: string | null; humans?: string[]; bots?: number } = {}) => {
    const { roles = [], manage = false, vc = "vc1", humans = [ME], bots = 1 } = over;
    const members = new Map<string, { user: { bot: boolean } }>(humans.map((id) => [id, { user: { bot: false } }]));
    for (let i = 0; i < bots; i++) members.set(`bot${i}`, { user: { bot: true } });
    return {
      id: ME,
      roles: { cache: new Set(roles) },
      permissions: { has: (flag: bigint) => manage && flag === PermissionFlagsBits.ManageGuild },
      voice: { channelId: vc, channel: vc ? { members } : null },
    };
  };
  const s = { djEnabled: true, djRoleId: ROLE };

  it("reads role, permission and voice from a Discord member", () => {
    expect(djFactsFromMember(s, member({ roles: [ROLE] }) as never, botChannel)).toMatchObject({ hasRole: true, manageGuild: false, aloneWithBot: true });
    expect(djFactsFromMember(s, member({ manage: true, humans: [ME, "8"] }) as never, botChannel)).toMatchObject({ hasRole: false, manageGuild: true, aloneWithBot: false });
  });

  it("is only 'alone' in the bot's own channel, ignoring bots", () => {
    expect(djFactsFromMember(s, member({ bots: 3 }) as never, botChannel).aloneWithBot).toBe(true);
    expect(djFactsFromMember(s, member({ vc: "vc2" }) as never, botChannel).aloneWithBot).toBe(false);
    expect(djFactsFromMember(s, member({ vc: null }) as never, botChannel).aloneWithBot).toBe(false);
    expect(djFactsFromMember(s, member() as never, null).aloneWithBot).toBe(false);
  });

  it("reads the same facts from the web directory", async () => {
    const dir = {
      member: vi.fn(async () => ({ roleIds: [ROLE], manageGuild: false })),
      userChannelId: () => "vc1",
      botChannelId: () => "vc1",
      botChannelHumans: () => [ME],
    };
    expect(await djFactsFromDirectory(s, dir, GUILD, ME)).toMatchObject({ hasRole: true, manageGuild: false, aloneWithBot: true });
    expect((await djFactsFromDirectory(s, { ...dir, botChannelHumans: () => [ME, "8"] }, GUILD, ME)).aloneWithBot).toBe(false);
    expect((await djFactsFromDirectory(s, { ...dir, userChannelId: () => "vc2" }, GUILD, ME)).aloneWithBot).toBe(false);
    expect((await djFactsFromDirectory(s, { ...dir, botChannelId: () => null }, GUILD, ME)).aloneWithBot).toBe(false);
  });

  it("does not even look the member up while the restriction is off", async () => {
    const member = vi.fn(async () => null);
    const f = await djFactsFromDirectory({ djEnabled: false, djRoleId: ROLE }, { member, userChannelId: () => null, botChannelId: () => null, botChannelHumans: () => [] }, GUILD, ME);
    expect(isDj(f)).toBe(true);
    expect(member).not.toHaveBeenCalled();
  });
});

// ------------------------------------------------------------------ Discord commands and buttons

const track = (id: string, requestedBy: string): TrackInfo => ({ id, title: `Song ${id}`, url: `https://y/${id}`, durationMs: 1000, requestedBy, thumbnailUrl: "" });

interface Who {
  /** Settings of the guild. */
  settings?: Partial<GuildSettings>;
  roles?: string[];
  manage?: boolean;
  /** Other humans in the shared voice channel. */
  others?: number;
}

function world(who: Who = {}, queue: Partial<QueueSnapshot> = {}) {
  const settings: GuildSettings = { djEnabled: true, djRoleId: ROLE, autoplay: false, defaultVolume: 100, idleLeaveSeconds: 300, loudnorm: false, showRequesterChart: true, ...who.settings };
  const snap: QueueSnapshot = { current: track("cur", "7"), upcoming: [track("a", "7"), track("b", ME), track("c", "autoplay")], paused: false, positionMs: 0, loopMode: "LOOP_OFF", volume: 100, ...queue };
  const music = {
    getQueue: vi.fn(async () => snap),
    skip: vi.fn(async () => ({ skipped: snap.current })),
    stop: vi.fn(async () => undefined),
    pause: vi.fn(async () => undefined),
    resume: vi.fn(async () => undefined),
    previous: vi.fn(async () => ({ track: track("p", "7"), restarted: false })),
    shuffle: vi.fn(async () => undefined),
    setLoop: vi.fn(async () => undefined),
    setVolume: vi.fn(async () => undefined),
    seek: vi.fn(async () => undefined),
    clearQueue: vi.fn(async () => ({ cleared: [track("a", "7")] })),
    removeTrack: vi.fn(async (_g: string, p: number) => ({ removed: snap.upcoming[p - 1] })),
    play: vi.fn(async () => ({ track: track("n", ME), position: 1, added: 1, skipped: 0, playlistTitle: "" })),
    enqueueTracks: vi.fn(async (_g: string, t: TrackInfo[]) => ({ track: t[0]!, position: 1, added: t.length, skipped: 0, playlistTitle: "" })),
  };
  const members = new Map<string, { user: { bot: boolean } }>([[ME, { user: { bot: false } }], ["bot", { user: { bot: true } }]]);
  for (let i = 0; i < (who.others ?? 1); i++) members.set(`o${i}`, { user: { bot: false } });
  const member = {
    id: ME,
    roles: { cache: new Set(who.roles ?? []) },
    permissions: { has: () => who.manage === true },
    voice: { channelId: "vc1", channel: { members } },
  };
  const guild = { id: GUILD, members: { me: { voice: { channelId: "vc1" } } } };
  const saved = { resumableInfo: vi.fn((): { count: number } | null => null), restore: vi.fn(async () => ({ ok: true as const, restored: 2 })), stopped: vi.fn(), playbackStarted: vi.fn() };
  const autoplay = { suppress: vi.fn(), userAdded: vi.fn() };
  const undo = new ClearUndoStore();
  const ctx = { music, voice: { join: vi.fn(async () => undefined), rejoin: vi.fn(async () => undefined) }, nowPlaying: { setChannel: vi.fn() }, log, undo, saved, autoplay, settings: { getGuild: () => settings } };

  const command = (name: string, options: Record<string, unknown> = {}, locale = "en-US") => ({
    commandName: name,
    guildId: GUILD,
    channelId: "text1",
    locale,
    user: { id: ME },
    member,
    guild,
    options: {
      getString: (k: string) => options[k] as string,
      getBoolean: (k: string) => (options[k] as boolean | undefined) ?? null,
      getInteger: (k: string) => options[k] as number,
    },
    inCachedGuild: () => true,
    deferReply: vi.fn(async () => undefined),
    editReply: vi.fn(async (_r: unknown) => undefined),
  });
  const button = (customId: string, locale = "en-US") => ({
    customId,
    guildId: GUILD,
    locale,
    member,
    guild,
    inCachedGuild: () => true,
    reply: vi.fn(async (_r: unknown) => undefined),
    deferUpdate: vi.fn(async () => undefined),
    update: vi.fn(async (_r: unknown) => undefined),
    followUp: vi.fn(async (_r: unknown) => undefined),
  });
  return { ctx, music, saved, autoplay, undo, command, button };
}

type World = ReturnType<typeof world>;
const denied = (i: { editReply: ReturnType<typeof vi.fn> }) => expect(i.editReply).toHaveBeenCalledWith(en.djRequired);
const run = async (w: World, name: string, options: Record<string, unknown> = {}) => {
  const i = w.command(name, options);
  await handleCommand(w.ctx as never, i as never);
  return i;
};

/** Each restricted command, with the music call that proves it ran. */
const RESTRICTED: { name: string; options?: Record<string, unknown>; called: (m: World["music"]) => unknown }[] = [
  { name: "stop", called: (m) => m.stop },
  { name: "clear", called: (m) => m.clearQueue },
  { name: "shuffle", called: (m) => m.shuffle },
  { name: "loop", options: { mode: "LOOP_TRACK" }, called: (m) => m.setLoop },
  { name: "seek", options: { time: "1:30" }, called: (m) => m.seek },
  { name: "play", options: { query: "lofi", next: true }, called: (m) => m.play },
];

describe("DJ restriction on slash commands", () => {
  describe.each(RESTRICTED)("/$name", ({ name, options, called }) => {
    it("is refused for a non-DJ, with the localized message and no side effects", async () => {
      const w = world();
      denied(await run(w, name, options));
      expect(called(w.music)).not.toHaveBeenCalled();
      expect(w.autoplay.suppress).not.toHaveBeenCalled();
      const zh = w.command(name, options, "zh-TW");
      await handleCommand(w.ctx as never, zh as never);
      expect(zh.editReply).toHaveBeenCalledWith(messages("zh-TW").djRequired);
    });

    it.each([
      ["has the DJ role", { roles: [ROLE] }],
      ["has Manage Server", { manage: true }],
      ["is the only human in the channel", { others: 0 }],
      ["is anybody while DJ mode is off", { settings: { djEnabled: false } }],
      ["is anybody while no DJ role is chosen", { settings: { djRoleId: null } }],
    ] as [string, Who][])("is allowed when the member %s", async (_label, who) => {
      const w = world(who);
      await run(w, name, options);
      expect(called(w.music)).toHaveBeenCalled();
    });

    it("is not allowed just because the member has a different role", async () => {
      const w = world({ roles: ["700000000000000009"] });
      denied(await run(w, name, options));
    });
  });

  it("stop and clear suppress autoplay before the call (and only when allowed)", async () => {
    const w = world({ manage: true });
    await run(w, "stop");
    await run(w, "clear");
    expect(w.autoplay.suppress).toHaveBeenCalledTimes(2);
    expect(w.autoplay.suppress).toHaveBeenCalledWith(GUILD);
    expect(w.autoplay.suppress.mock.invocationCallOrder[0]).toBeLessThan(w.music.stop.mock.invocationCallOrder[0]!);
    expect(w.autoplay.suppress.mock.invocationCallOrder[1]).toBeLessThan(w.music.clearQueue.mock.invocationCallOrder[0]!);
  });

  it("never restricts adding at the end, pause, resume or previous", async () => {
    const w = world();
    await run(w, "play", { query: "lofi" });
    await run(w, "pause");
    await run(w, "resume");
    await run(w, "previous");
    expect(w.music.play).toHaveBeenCalledWith(GUILD, "lofi", ME, "PLACEMENT_END");
    expect(w.music.pause).toHaveBeenCalled();
    expect(w.music.resume).toHaveBeenCalled();
    expect(w.music.previous).toHaveBeenCalled();
  });

  it("restoring a saved queue with /resume needs a DJ; plain resume does not", async () => {
    const non = world();
    non.saved.resumableInfo.mockReturnValue({ count: 1 });
    denied(await run(non, "resume"));
    expect(non.saved.restore).not.toHaveBeenCalled();
    expect(non.music.resume).not.toHaveBeenCalled();

    const plain = world(); // nothing saved: an ordinary resume
    await run(plain, "resume");
    expect(plain.music.resume).toHaveBeenCalled();

    const dj = world({ roles: [ROLE] });
    dj.saved.resumableInfo.mockReturnValue({ count: 1 });
    await run(dj, "resume");
    expect(dj.saved.restore).toHaveBeenCalled();
    expect(dj.autoplay.userAdded).toHaveBeenCalledWith(GUILD);
  });
});

describe("DJ restriction on skipping and removing", () => {
  it("lets a non-DJ skip the current track only when they requested it or autoplay did", async () => {
    for (const [requestedBy, allowed] of [[ME, true], ["autoplay", true], ["7", false]] as const) {
      const w = world({}, { current: track("cur", requestedBy) });
      const i = await run(w, "skip");
      expect(w.music.skip, requestedBy).toHaveBeenCalledTimes(allowed ? 1 : 0);
      if (!allowed) denied(i);
    }
  });

  it("lets a DJ skip anybody's track without even asking the queue", async () => {
    const w = world({ roles: [ROLE] });
    await run(w, "skip");
    expect(w.music.skip).toHaveBeenCalled();
    expect(w.music.getQueue).not.toHaveBeenCalled();
  });

  it("answers 'nothing is playing' rather than 'DJ required' when there is no current track", async () => {
    const w = world({}, { current: undefined });
    w.music.skip.mockResolvedValueOnce({ skipped: undefined });
    const i = await run(w, "skip");
    expect(i.editReply).toHaveBeenCalledWith(en.notPlaying);
  });

  it("checks the requester of the track at that queue position for /remove", async () => {
    // Queue: 1 = someone else's, 2 = mine, 3 = autoplay's.
    const w = world();
    denied(await run(w, "remove", { position: 1 }));
    expect(w.music.removeTrack).not.toHaveBeenCalled();
    await run(w, "remove", { position: 2 });
    await run(w, "remove", { position: 3 });
    expect(w.music.removeTrack.mock.calls.map((c) => c[1])).toEqual([2, 3]);
  });

  it("lets anyone through to the usual 'no track at that position' answer", async () => {
    const w = world();
    w.music.removeTrack.mockResolvedValueOnce({ removed: undefined });
    const i = await run(w, "remove", { position: 9 });
    expect(i.editReply).toHaveBeenCalledWith(en.errors.noSuchPosition);
  });

  it("lets a DJ remove anyone's track", async () => {
    const w = world({ manage: true });
    await run(w, "remove", { position: 1 });
    expect(w.music.removeTrack).toHaveBeenCalledWith(GUILD, 1);
  });
});

describe("DJ restriction on the Now Playing and Undo buttons", () => {
  const press = async (w: World, id: string) => {
    const i = w.button(id);
    await handleButton(w.ctx as never, i as never);
    return i;
  };

  it("keeps previous and pause/resume open to everyone", async () => {
    const w = world();
    await press(w, "np:previous");
    await press(w, "np:toggle");
    expect(w.music.previous).toHaveBeenCalled();
    expect(w.music.pause).toHaveBeenCalled();
  });

  it.each(["np:stop", "np:loop"])("refuses %s for a non-DJ, privately", async (id) => {
    const w = world();
    const i = await press(w, id);
    expect(i.reply).toHaveBeenCalledWith({ content: en.djRequired, ephemeral: true });
    expect(w.music.stop).not.toHaveBeenCalled();
    expect(w.music.setLoop).not.toHaveBeenCalled();
    expect(i.deferUpdate).not.toHaveBeenCalled();
  });

  it("lets a DJ stop (suppressing autoplay) and loop", async () => {
    const w = world({ roles: [ROLE] });
    await press(w, "np:stop");
    await press(w, "np:loop");
    expect(w.music.stop).toHaveBeenCalled();
    expect(w.autoplay.suppress).toHaveBeenCalledWith(GUILD);
    expect(w.music.setLoop).toHaveBeenCalled();
  });

  it("lets a non-DJ skip only their own or autoplay's track", async () => {
    const other = world();
    const i = await press(other, "np:skip");
    expect(i.reply).toHaveBeenCalledWith({ content: en.djRequired, ephemeral: true });
    expect(other.music.skip).not.toHaveBeenCalled();

    for (const requestedBy of [ME, "autoplay"]) {
      const w = world({}, { current: track("cur", requestedBy) });
      await press(w, "np:skip");
      expect(w.music.skip, requestedBy).toHaveBeenCalled();
    }
  });

  it("refuses the clear Undo button for a non-DJ and keeps the undo for a DJ", async () => {
    const non = world();
    const token = non.undo.save(GUILD, [track("a", "7")]);
    const i = await press(non, CLEAR_UNDO_PREFIX + token);
    expect(i.reply).toHaveBeenCalledWith({ content: en.djRequired, ephemeral: true });
    expect(non.music.enqueueTracks).not.toHaveBeenCalled();
    expect(non.undo.take(GUILD, token)).not.toBeNull(); // still there for somebody who may use it

    const dj = world({ manage: true });
    const t2 = dj.undo.save(GUILD, [track("a", "7")]);
    await press(dj, CLEAR_UNDO_PREFIX + t2);
    expect(dj.music.enqueueTracks).toHaveBeenCalled();
    expect(dj.autoplay.userAdded).toHaveBeenCalledWith(GUILD);
  });

  it("does not restrict anything when DJ mode is off", async () => {
    const w = world({ settings: { djEnabled: false } });
    await press(w, "np:stop");
    await press(w, "np:loop");
    await press(w, "np:skip");
    expect(w.music.stop).toHaveBeenCalled();
    expect(w.music.setLoop).toHaveBeenCalled();
    expect(w.music.skip).toHaveBeenCalled();
  });
});
