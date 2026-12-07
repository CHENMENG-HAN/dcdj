import { describe, expect, it, vi } from "vitest";
import { commandDefinitions, handleAutocomplete, handleCommand } from "./commands.js";
import { Database } from "./database.js";
import { messages } from "./messages.js";
import type { TrackInfo } from "./musicClient.js";
import type { TrackInput } from "./playlists.js";
import { ClearUndoStore } from "./undoStore.js";

const log = { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() };
const GUILD = "111111111111111111";
const USER = "9";
const t = (n: number): TrackInput => ({ title: `Song ${n}`, url: `https://y/${n}`, durationMs: 1000 * n, thumbnailUrl: "", searchQuery: n === 2 ? "Artist Two" : "" });

function setup() {
  const db = new Database(":memory:");
  const store = db.playlists;
  const music = {
    enqueueTracks: vi.fn(async (_g: string, tracks: TrackInfo[], _p: string, title: string) => ({ track: tracks[0]!, position: 1, added: tracks.length, skipped: 0, playlistTitle: title })),
    getQueue: vi.fn(async () => ({ upcoming: [], paused: false, positionMs: 0, loopMode: "LOOP_OFF", volume: 100 })),
  };
  const voice = { join: vi.fn(async () => undefined), rejoin: vi.fn(async () => undefined) };
  const settings = { getGuild: vi.fn((_g: string): { djEnabled: boolean; djRoleId: string | null; autoplay: boolean; defaultVolume: number; idleLeaveSeconds: number; loudnorm: boolean } => ({ djEnabled: false, djRoleId: null, autoplay: false, defaultVolume: 100, idleLeaveSeconds: 300, loudnorm: false })) };
  const autoplay = { suppress: vi.fn(), userAdded: vi.fn() };
  const ctx = { music, voice, log, undo: new ClearUndoStore(), nowPlaying: { setChannel: vi.fn() }, playlists: store, favorites: db.favorites, settings, autoplay };
  const mk = (name: string, count: number, owner = USER) => store.create(owner, name, "", 100, { tracks: Array.from({ length: count }, (_, i) => t(i + 1)), maxSize: 1000 })!.playlist;
  return { db, store, favorites: db.favorites, music, voice, settings, autoplay, ctx, mk };
}

function cmd(opts: { name?: string; shuffle?: boolean | null; next?: boolean | null; locale?: string; userVc?: string | null; botVc?: string | null } = {}) {
  const { name = "1", shuffle = null, next = null, locale = "en-US", userVc = "vc1", botVc = "vc1" } = opts;
  return {
    commandName: "playlist",
    guildId: GUILD,
    channelId: "text1",
    locale,
    user: { id: USER },
    member: { id: USER, voice: { channelId: userVc, channel: null }, roles: { cache: new Map() }, permissions: { has: () => false } },
    guild: { id: GUILD, members: { me: { voice: { channelId: botVc } } } },
    options: {
      getSubcommand: () => "play",
      getString: (key: string) => (key === "name" ? name : null),
      getBoolean: (key: string) => (key === "shuffle" ? shuffle : key === "next" ? next : null),
    },
    inCachedGuild: () => true,
    deferReply: vi.fn(async () => undefined),
    editReply: vi.fn(async (_r: unknown) => undefined),
  };
}

function auto(focused: string, over: { locale?: string; user?: string } = {}) {
  return {
    commandName: "playlist",
    locale: over.locale ?? "en-US",
    user: { id: over.user ?? USER },
    options: { getFocused: () => focused },
    respond: vi.fn(async (_c: unknown) => undefined),
  };
}

describe("/playlist definition", () => {
  it("is a guild command with a localized play subcommand: name (autocomplete), shuffle, next", () => {
    const def = commandDefinitions.find((c) => c.name === "playlist")!;
    expect(def.description_localizations?.["zh-TW"]).toMatch(/歌單/);
    expect(def.contexts).toEqual([0]);
    const play = def.options!.find((o) => o.name === "play") as unknown as { description: string; description_localizations: Record<string, string>; options: { name: string; type: number; required?: boolean; autocomplete?: boolean; description_localizations?: Record<string, string> }[] };
    expect(play.description).not.toMatch(/[㐀-鿿]/);
    expect(play.description_localizations["zh-TW"]).toMatch(/歌單/);
    expect(play.options.map((o) => [o.name, o.type, !!o.required, !!o.autocomplete])).toEqual([
      ["name", 3, true, true],
      ["shuffle", 5, false, false],
      ["next", 5, false, false],
    ]);
    for (const o of play.options) expect(o.description_localizations?.["zh-TW"]).toMatch(/[㐀-鿿]/);
  });
});

describe("/playlist play", () => {
  it("enqueues the playlist in order with the playlist name, searchQuery kept, and answers like /play for playlists", async () => {
    const { ctx, music, mk, autoplay } = setup();
    const p = mk("Road trip", 3);
    const i = cmd({ name: String(p.id) });
    await handleCommand(ctx as never, i as never);
    expect(music.enqueueTracks).toHaveBeenCalledTimes(1);
    const [g, tracks, placement, title] = music.enqueueTracks.mock.calls[0]!;
    expect(g).toBe(GUILD);
    expect(tracks.map((x) => x.url)).toEqual(["https://y/1", "https://y/2", "https://y/3"]);
    expect(tracks[1]).toMatchObject({ searchQuery: "Artist Two", requestedBy: USER, id: "" });
    expect(placement).toBe("PLACEMENT_END");
    expect(title).toBe("Road trip");
    expect(autoplay.userAdded).toHaveBeenCalledWith(GUILD);
    expect(i.editReply).toHaveBeenCalledWith(messages("en").playlistAdded("Road trip", 3, 0, tracks[0]!, false));
    expect(i.editReply).toHaveBeenCalledWith('📃 "Road trip": 3 tracks');
  });

  it("replies in the user's language", async () => {
    const { ctx, mk } = setup();
    const p = mk("路上", 2);
    const i = cmd({ name: String(p.id), locale: "zh-TW" });
    await handleCommand(ctx as never, i as never);
    expect(i.editReply).toHaveBeenCalledWith("📃 「路上」 2 首");
  });

  it("next puts it first; shuffle keeps the same songs", async () => {
    const { ctx, music, mk } = setup();
    const p = mk("Mix", 30);
    await handleCommand(ctx as never, cmd({ name: String(p.id), next: true }) as never);
    expect(music.enqueueTracks.mock.calls[0]![2]).toBe("PLACEMENT_NEXT");

    const orders = new Set<string>();
    for (let n = 0; n < 4; n++) {
      await handleCommand(ctx as never, cmd({ name: String(p.id), shuffle: true }) as never);
      const urls = music.enqueueTracks.mock.calls.at(-1)![1].map((x) => x.url);
      expect([...urls].sort()).toEqual(Array.from({ length: 30 }, (_, k) => `https://y/${k + 1}`).sort());
      orders.add(urls.join());
    }
    expect(orders.size).toBeGreaterThan(1);
  });

  it("says it cannot find the playlist when the text was typed, the id is unknown, or it is somebody else's", async () => {
    const { ctx, music, mk } = setup();
    const mine = mk("Mine", 2);
    const theirs = mk("Theirs", 2, "someone-else");
    for (const name of ["Mine", "99999", String(theirs.id), " "]) {
      const i = cmd({ name });
      await handleCommand(ctx as never, i as never);
      expect(i.editReply, name).toHaveBeenCalledWith(messages("en").playlistNotFound);
    }
    const zh = cmd({ name: "nope", locale: "zh-TW" });
    await handleCommand(ctx as never, zh as never);
    expect(zh.editReply).toHaveBeenCalledWith("找不到這個歌單。");
    expect(music.enqueueTracks).not.toHaveBeenCalled();
    expect(mine.id).toBeGreaterThan(0);
  });

  it("says an empty playlist is empty", async () => {
    const { ctx, music, mk } = setup();
    const p = mk("Empty", 0);
    const i = cmd({ name: String(p.id) });
    await handleCommand(ctx as never, i as never);
    expect(i.editReply).toHaveBeenCalledWith(messages("en").playlistEmpty);
    expect(music.enqueueTracks).not.toHaveBeenCalled();
  });

  it("applies the /play voice checks: be in a voice channel, in the bot's", async () => {
    const { ctx, music, mk } = setup();
    const p = mk("Mix", 2);
    const none = cmd({ name: String(p.id), userVc: null });
    await handleCommand(ctx as never, none as never);
    expect(none.editReply).toHaveBeenCalledWith(messages("en").needVoiceChannel);
    const other = cmd({ name: String(p.id), userVc: "vc2", botVc: "vc1" });
    await handleCommand(ctx as never, other as never);
    expect(other.editReply).toHaveBeenCalledWith(messages("en").needSameChannel);
    expect(music.enqueueTracks).not.toHaveBeenCalled();
  });

  it("joins the user's channel when the bot is idle", async () => {
    const { ctx, voice, mk } = setup();
    const p = mk("Mix", 2);
    await handleCommand(ctx as never, cmd({ name: String(p.id), botVc: null }) as never);
    expect(voice.join).toHaveBeenCalledWith(GUILD, "vc1");
  });

  it("DJ mode: a non-DJ cannot use next, but can add to the end", async () => {
    const { ctx, music, settings, mk } = setup();
    settings.getGuild.mockReturnValue({ djEnabled: true, djRoleId: "700000000000000001", autoplay: false, defaultVolume: 100, idleLeaveSeconds: 300, loudnorm: false });
    const p = mk("Mix", 2);
    const next = cmd({ name: String(p.id), next: true });
    await handleCommand(ctx as never, next as never);
    expect(next.editReply).toHaveBeenCalledWith(messages("en").djRequired);
    expect(music.enqueueTracks).not.toHaveBeenCalled();
    await handleCommand(ctx as never, cmd({ name: String(p.id) }) as never);
    expect(music.enqueueTracks).toHaveBeenCalledTimes(1);
  });
});

describe("/playlist autocomplete", () => {
  it("lists the user's own playlists, newest update first, as 'name · N tracks' with the id as value", async () => {
    const { ctx, mk, store } = setup();
    const a = mk("Road trip", 3);
    mk("Chill", 1);
    mk("Secret", 5, "someone-else");
    store.addTracks(USER, a.id, [t(9)], 1000); // bumps "Road trip" to the top
    const i = auto("");
    await handleAutocomplete(ctx as never, i as never);
    expect(i.respond).toHaveBeenCalledWith([
      { name: "Road trip · 4 tracks", value: String(a.id) },
      { name: "Chill · 1 track", value: expect.stringMatching(/^\d+$/) },
    ]);
  });

  it("localizes the label and filters by the typed text, ignoring case", async () => {
    const { ctx, mk } = setup();
    mk("Road Trip", 3);
    mk("lofi 收藏", 2);
    mk("Chill", 1);
    const zh = auto("TRIP", { locale: "zh-TW" });
    await handleAutocomplete(ctx as never, zh as never);
    expect(zh.respond).toHaveBeenCalledWith([{ name: "Road Trip · 3 首", value: expect.any(String) }]);
    const cjk = auto("收");
    await handleAutocomplete(ctx as never, cjk as never);
    expect((cjk.respond.mock.calls[0]![0] as { name: string }[]).map((c) => c.name)).toEqual(["lofi 收藏 · 2 tracks"]);
    const none = auto("zzz");
    await handleAutocomplete(ctx as never, none as never);
    expect(none.respond).toHaveBeenCalledWith([]);
  });

  it("returns at most 25 choices and keeps each label within Discord's 100 characters", async () => {
    const { ctx, mk } = setup();
    for (let n = 0; n < 30; n++) mk(`List ${n}`, 1);
    mk("x".repeat(100), 12);
    const i = auto("");
    await handleAutocomplete(ctx as never, i as never);
    const choices = i.respond.mock.calls[0]![0] as { name: string; value: string }[];
    expect(choices).toHaveLength(25);
    const long = auto("xxx");
    await handleAutocomplete(ctx as never, long as never);
    const [one] = long.respond.mock.calls[0]![0] as { name: string }[];
    expect(one!.name.length).toBeLessThanOrEqual(100);
    expect(one!.name.endsWith("… · 12 tracks")).toBe(true);
  });

  it("ignores other commands and answers an empty list if something throws", async () => {
    const { ctx } = setup();
    const other = { ...auto(""), commandName: "play" };
    await handleAutocomplete(ctx as never, other as never);
    expect(other.respond).not.toHaveBeenCalled();
    const boom = { ...auto(""), options: { getFocused: () => { throw new Error("boom"); } } };
    await handleAutocomplete(ctx as never, boom as never);
    expect(boom.respond).toHaveBeenCalledWith([]);
  });
});

describe("shared playlists in /playlist", () => {
  const OWNER = "77";
  const LEFT = "78";
  /** The directory knows OWNER as "Aiko"; LEFT is no longer in the guild. */
  function withShared() {
    const base = setup();
    const directory = { recentMember: vi.fn(async (_g: string, id: string) => (id === OWNER ? { id, name: "Aiko" } : null)) };
    const ctx = { ...base.ctx, directory };
    const theirs = base.mk("Chill", 2, OWNER);
    const gone = base.mk("Gone", 2, LEFT);
    const elsewhere = base.mk("Elsewhere", 2, OWNER);
    const own = base.mk("Own", 1);
    base.store.setShares(OWNER, theirs.id, [GUILD]);
    base.store.setShares(LEFT, gone.id, [GUILD]);
    base.store.setShares(OWNER, elsewhere.id, ["222222222222222222"]);
    base.store.setShares(USER, own.id, [GUILD]);
    return { ...base, ctx, theirs, gone, elsewhere, own };
  }
  const autoIn = (focused: string, over: { locale?: string; guildId?: string | null } = {}) => ({ ...auto(focused, over), guildId: over.guildId === undefined ? GUILD : over.guildId });

  it("lists the user's own playlists first, then other members' shared ones as 'name · N tracks · owner'", async () => {
    const { ctx, theirs, own } = withShared();
    const i = autoIn("");
    await handleAutocomplete(ctx as never, i as never);
    // Own playlist once (not again as a shared one); the owner who left and the other guild's share are left out.
    expect(i.respond).toHaveBeenCalledWith([
      { name: "Own · 1 track", value: String(own.id) },
      { name: "Chill · 2 tracks · Aiko", value: String(theirs.id) },
    ]);
    const zh = autoIn("chi", { locale: "zh-TW" });
    await handleAutocomplete(ctx as never, zh as never);
    expect(zh.respond).toHaveBeenCalledWith([{ name: "Chill · 2 首 · Aiko", value: String(theirs.id) }]);
  });

  it("caps the list at 25 and keeps labels within 100 characters", async () => {
    const { ctx, mk, store } = withShared();
    for (let n = 0; n < 30; n++) store.setShares(OWNER, mk(`List ${n}`, 1, OWNER).id, [GUILD]);
    const long = mk("y".repeat(100), 3, OWNER);
    store.setShares(OWNER, long.id, [GUILD]);
    const i = autoIn("");
    await handleAutocomplete(ctx as never, i as never);
    expect(i.respond.mock.calls[0]![0]).toHaveLength(25);
    const one = autoIn("yyy");
    await handleAutocomplete(ctx as never, one as never);
    const [c] = one.respond.mock.calls[0]![0] as { name: string }[];
    expect(c!.name.length).toBeLessThanOrEqual(100);
    expect(c!.name.endsWith("… · 3 tracks · Aiko")).toBe(true);
  });

  it("offers only the user's own playlists without a guild or a directory", async () => {
    const { ctx } = withShared();
    const dm = autoIn("", { guildId: null });
    await handleAutocomplete(ctx as never, dm as never);
    expect(dm.respond.mock.calls[0]![0]).toHaveLength(1);
    const noDir = autoIn("");
    await handleAutocomplete({ ...ctx, directory: undefined } as never, noDir as never);
    expect(noDir.respond.mock.calls[0]![0]).toHaveLength(1);
  });

  it("plays a playlist shared to this server as the caller, refuses the others", async () => {
    const { ctx, music, theirs, gone, elsewhere } = withShared();
    const ok = cmd({ name: String(theirs.id) });
    await handleCommand(ctx as never, ok as never);
    expect(ok.editReply).toHaveBeenCalledWith(expect.stringContaining("Chill"));
    const [g, tracks, , title] = music.enqueueTracks.mock.calls[0]!;
    expect([g, title, tracks.map((x) => x.requestedBy)]).toEqual([GUILD, "Chill", [USER, USER]]);
    for (const p of [gone, elsewhere]) {
      const i = cmd({ name: String(p.id) });
      await handleCommand(ctx as never, i as never);
      expect(i.editReply).toHaveBeenCalledWith(messages("en").playlistNotFound);
    }
    expect(music.enqueueTracks).toHaveBeenCalledTimes(1);
  });
});

describe("favorites in /playlist", () => {
  it("offers 'favorites' first when the user has >=1 liked songs, matches empty/zh/en, and omits when 0", async () => {
    const { ctx, favorites, mk } = setup();
    mk("Road trip", 2);

    const none = auto("");
    await handleAutocomplete(ctx as never, none as never);
    expect(none.respond).toHaveBeenCalledWith([{ name: "Road trip · 2 tracks", value: expect.any(String) }]);

    favorites.add(USER, t(1), 100);
    favorites.add(USER, t(2), 100);

    const all = auto("");
    await handleAutocomplete(ctx as never, all as never);
    expect((all.respond.mock.calls[0]![0] as { name: string; value: string }[]).map((c) => [c.name, c.value])).toEqual([
      ["Liked songs · 2 tracks", "favorites"],
      ["Road trip · 2 tracks", expect.stringMatching(/^\d+$/)],
    ]);

    const zhMatch = auto("喜歡", { locale: "en-US" });
    await handleAutocomplete(ctx as never, zhMatch as never);
    expect(zhMatch.respond).toHaveBeenCalledWith([{ name: "Liked songs · 2 tracks", value: "favorites" }]);

    const enMatch = auto("LIKED", { locale: "zh-TW" });
    await handleAutocomplete(ctx as never, enMatch as never);
    expect(enMatch.respond).toHaveBeenCalledWith([{ name: "喜歡的歌曲 · 2 首", value: "favorites" }]);
  });

  it("caps total choices at 25 when favorites is present", async () => {
    const { ctx, favorites, mk } = setup();
    favorites.add(USER, t(1), 100);
    for (let n = 0; n < 30; n++) mk(`Mix ${n}`, 1);
    const i = auto("");
    await handleAutocomplete(ctx as never, i as never);
    const choices = i.respond.mock.calls[0]![0] as { value: string }[];
    expect(choices).toHaveLength(25);
    expect(choices[0]!.value).toBe("favorites");
  });

  it("plays favorites shuffled and next, checks DJ mode, and handles empty or unwired favorites", async () => {
    const { ctx, favorites, music, settings } = setup();
    const empty = cmd({ name: "favorites", locale: "zh-TW" });
    await handleCommand(ctx as never, empty as never);
    expect(empty.editReply).toHaveBeenCalledWith(messages("zh-TW").favoritesEmpty);

    const unwired = cmd({ name: "favorites" });
    await handleCommand({ ...ctx, favorites: undefined } as never, unwired as never);
    expect(unwired.editReply).toHaveBeenCalledWith(messages("en").playlistNotFound);

    for (let n = 1; n <= 12; n++) favorites.add(USER, t(n), 100);

    settings.getGuild.mockReturnValue({ djEnabled: true, djRoleId: "700000000000000001", autoplay: false, defaultVolume: 100, idleLeaveSeconds: 300, loudnorm: false });
    const denied = cmd({ name: "favorites", next: true });
    await handleCommand(ctx as never, denied as never);
    expect(denied.editReply).toHaveBeenCalledWith(messages("en").djRequired);

    settings.getGuild.mockReturnValue({ djEnabled: false, djRoleId: null, autoplay: false, defaultVolume: 100, idleLeaveSeconds: 300, loudnorm: false });
    const nextRes = cmd({ name: "favorites", next: true });
    await handleCommand(ctx as never, nextRes as never);
    expect(nextRes.editReply).toHaveBeenCalledWith('📃 "Liked songs": 12 tracks');
    expect(music.enqueueTracks.mock.calls[0]![2]).toBe("PLACEMENT_NEXT");
    expect(music.enqueueTracks.mock.calls[0]![3]).toBe("Liked songs");

    const orders = new Set<string>();
    for (let n = 0; n < 5; n++) {
      await handleCommand(ctx as never, cmd({ name: "favorites", shuffle: true }) as never);
      orders.add(music.enqueueTracks.mock.calls.at(-1)![1].map((x) => x.url).join());
    }
    expect(orders.size).toBeGreaterThan(1);
  });

  it("offers and plays another member's shared favorites (fav:<ownerId>) when shared to the guild", async () => {
    const base = setup();
    const OWNER = "77777";
    const directory = { recentMember: vi.fn(async (_g: string, id: string) => (id === OWNER ? { id, name: "Aiko" } : null)) };
    const ctx = { ...base.ctx, directory };
    base.favorites.add(OWNER, t(1), 100);
    base.favorites.add(OWNER, t(2), 100);
    base.favorites.setShares(OWNER, [GUILD]);

    const i = { ...auto("", { locale: "zh-TW" }), guildId: GUILD };
    await handleAutocomplete(ctx as never, i as never);
    expect(i.respond).toHaveBeenCalledWith([{ name: "喜歡的歌曲 · 2 首 · Aiko", value: `fav:${OWNER}` }]);

    const byOwner = { ...auto("aiko", { locale: "en-US" }), guildId: GUILD };
    await handleAutocomplete(ctx as never, byOwner as never);
    expect(byOwner.respond).toHaveBeenCalledWith([{ name: "Liked songs · 2 tracks · Aiko", value: `fav:${OWNER}` }]);

    const playCmd = cmd({ name: `fav:${OWNER}`, locale: "zh-TW" });
    await handleCommand(ctx as never, playCmd as never);
    expect(playCmd.editReply).toHaveBeenCalledWith("📃 「Aiko 的喜歡的歌曲」 2 首");
    expect(base.music.enqueueTracks.mock.calls[0]![3]).toBe("Aiko 的喜歡的歌曲");

    // Unsharing makes it not found
    base.favorites.setShares(OWNER, []);
    const unsharedCmd = cmd({ name: `fav:${OWNER}` });
    await handleCommand(ctx as never, unsharedCmd as never);
    expect(unsharedCmd.editReply).toHaveBeenCalledWith(messages("en").playlistNotFound);
  });
});
