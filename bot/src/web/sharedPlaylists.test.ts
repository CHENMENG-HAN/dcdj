import { describe, expect, it } from "vitest";
import { messages } from "../messages.js";
import { GUILD, makeServer, OTHER_GUILD, POST_HEADERS, PUBLIC_URL, sessionCookie, STRANGER, USER, VC_BOT } from "./testkit.js";

type Ctx = Awaited<ReturnType<typeof makeServer>>;
const en = messages("en");
const zh = messages("zh-TW");
const UNKNOWN_GUILD = "333333333333333333";

const send = (ctx: Ctx, method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, payload?: unknown, over: { cookie?: string; lang?: string } = {}) =>
  ctx.app.inject({
    method,
    url,
    headers: { ...(method === "GET" ? { cookie: over.cookie ?? sessionCookie() } : POST_HEADERS(over.cookie)), ...(over.lang ? { "accept-language": over.lang } : {}) },
    payload: payload === undefined ? undefined : JSON.stringify(payload),
  });
const as = (uid: string) => ({ cookie: sessionCookie({ uid }) });
const track = (n: number) => ({ title: `Song ${n}`, url: `https://y/${n}`, durationMs: 1000 * n, thumbnailUrl: "" });

/** Both users are in GUILD; only USER is in OTHER_GUILD. */
async function setup() {
  const ctx = await makeServer();
  ctx.directory.members.get(GUILD)!.add(STRANGER);
  ctx.directory.members.set(OTHER_GUILD, new Set([USER]));
  return ctx;
}
async function mkPlaylist(ctx: Ctx, uid: string, name: string, n = 3, shareTo: string[] = []) {
  const created = (await send(ctx, "POST", "/api/playlists", { name, description: `about ${name}` }, as(uid))).json() as { id: string };
  await send(ctx, "POST", `/api/playlists/${created.id}/tracks`, { tracks: Array.from({ length: n }, (_, i) => track(i + 1)) }, as(uid));
  if (shareTo.length) expect((await send(ctx, "PUT", `/api/playlists/${created.id}/shares`, { guildIds: shareTo }, as(uid))).statusCode).toBe(200);
  return created.id;
}
const shared = async (ctx: Ctx, guild = GUILD, uid = USER) => (await send(ctx, "GET", `/api/g/${guild}/shared-playlists`, undefined, as(uid))).json().playlists as { id: string; name: string; mine: boolean; owner: { id: string; name: string } }[];

describe("PUT /api/playlists/:id/shares", () => {
  it("sets, replaces and clears the shared guilds, and shows them as sharedGuildIds on the owner's routes", async () => {
    const ctx = await setup();
    const id = await mkPlaylist(ctx, USER, "Mix");
    expect((await send(ctx, "GET", `/api/playlists/${id}`)).json().sharedGuildIds).toEqual([]);
    const before = (await send(ctx, "GET", `/api/playlists/${id}`)).json().updatedAt;

    const put = await send(ctx, "PUT", `/api/playlists/${id}/shares`, { guildIds: [GUILD, OTHER_GUILD, GUILD] });
    expect(put.statusCode).toBe(200);
    expect((put.json().guildIds as string[]).sort()).toEqual([GUILD, OTHER_GUILD]);
    const detail = (await send(ctx, "GET", `/api/playlists/${id}`)).json();
    expect((detail.sharedGuildIds as string[]).sort()).toEqual([GUILD, OTHER_GUILD]);
    expect(detail.updatedAt).toBe(before);
    const list = (await send(ctx, "GET", "/api/playlists")).json();
    expect(list.playlists[0].sharedGuildIds).toHaveLength(2);

    expect((await send(ctx, "PUT", `/api/playlists/${id}/shares`, { guildIds: [OTHER_GUILD] })).json()).toEqual({ guildIds: [OTHER_GUILD] });
    expect((await send(ctx, "PUT", `/api/playlists/${id}/shares`, { guildIds: [] })).json()).toEqual({ guildIds: [] });
    expect((await send(ctx, "GET", `/api/playlists/${id}`)).json().sharedGuildIds).toEqual([]);
  });

  it("gives sharedGuildIds in every owner response (create, patch, duplicate, import, add tracks)", async () => {
    const ctx = await setup();
    const id = await mkPlaylist(ctx, USER, "Mix", 1, [GUILD]);
    expect((await send(ctx, "PATCH", `/api/playlists/${id}`, { name: "New" })).json().sharedGuildIds).toEqual([GUILD]);
    expect((await send(ctx, "POST", `/api/playlists/${id}/duplicate`)).json().sharedGuildIds).toEqual([]);
    expect((await send(ctx, "POST", "/api/playlists", { name: "x" })).json().sharedGuildIds).toEqual([]);
    expect((await send(ctx, "POST", "/api/playlists/import", { url: "https://y/list" })).json().playlist.sharedGuildIds).toEqual([]);
    expect((await send(ctx, "POST", `/api/playlists/${id}/tracks`, { tracks: [track(7)] })).json().playlist.sharedGuildIds).toEqual([GUILD]);
  });

  it("answers 400 bad_guild unless both the bot and the user are in every guild, and changes nothing then", async () => {
    const ctx = await setup();
    const id = await mkPlaylist(ctx, STRANGER, "Mix", 1, [GUILD]);
    // STRANGER is not in OTHER_GUILD; UNKNOWN_GUILD is not one of the bot's.
    for (const guildIds of [[OTHER_GUILD], [GUILD, OTHER_GUILD], [UNKNOWN_GUILD]]) {
      const res = await send(ctx, "PUT", `/api/playlists/${id}/shares`, { guildIds }, as(STRANGER));
      expect(res.statusCode).toBe(400);
      expect(res.json()).toMatchObject({ error: "bad_guild", message: en.web.badGuild });
    }
    expect((await send(ctx, "PUT", `/api/playlists/${id}/shares`, { guildIds: [OTHER_GUILD] }, { ...as(STRANGER), lang: "zh-TW" })).json().message).toBe(zh.web.badGuild);
    expect((await send(ctx, "GET", `/api/playlists/${id}`, undefined, as(STRANGER))).json().sharedGuildIds).toEqual([GUILD]);
  });

  it("keeps a guild the owner has since left when it is sent again, and only checks newly added ones", async () => {
    const ctx = await setup();
    const id = await mkPlaylist(ctx, STRANGER, "Mix", 1, [GUILD]);
    ctx.directory.members.get(GUILD)!.delete(STRANGER);
    expect((await send(ctx, "PUT", `/api/playlists/${id}/shares`, { guildIds: [GUILD] }, as(STRANGER))).json()).toEqual({ guildIds: [GUILD] });
    expect((await send(ctx, "PUT", `/api/playlists/${id}/shares`, { guildIds: [] }, as(STRANGER))).json()).toEqual({ guildIds: [] });
    expect((await send(ctx, "PUT", `/api/playlists/${id}/shares`, { guildIds: [GUILD] }, as(STRANGER))).statusCode).toBe(400);
  });

  it("validates the body: guildIds are 0 to 100 snowflake strings", async () => {
    const ctx = await setup();
    const id = await mkPlaylist(ctx, USER, "Mix");
    for (const body of [{}, { guildIds: "x" }, { guildIds: ["abc"] }, { guildIds: [1] }, { guildIds: Array.from({ length: 101 }, (_, i) => String(100000 + i)) }, { guildIds: [], extra: 1 }]) {
      expect((await send(ctx, "PUT", `/api/playlists/${id}/shares`, body)).statusCode, JSON.stringify(body).slice(0, 40)).toBe(400);
    }
    expect((await send(ctx, "PUT", `/api/playlists/${id}/shares`, { guildIds: [] })).statusCode).toBe(200);
  });

  it("is the owner's only: 404 not_found for others and unknown ids, 401 without a session", async () => {
    const ctx = await setup();
    const id = await mkPlaylist(ctx, USER, "Mix");
    for (const [url, who] of [[`/api/playlists/${id}/shares`, STRANGER], ["/api/playlists/99999/shares", USER]] as const) {
      const res = await send(ctx, "PUT", url, { guildIds: [GUILD] }, as(who));
      expect(res.statusCode).toBe(404);
      expect(res.json()).toMatchObject({ error: "not_found", message: en.playlistNotFound });
    }
    const none = await ctx.app.inject({ method: "PUT", url: `/api/playlists/${id}/shares`, headers: { origin: PUBLIC_URL, "content-type": "application/json" }, payload: JSON.stringify({ guildIds: [] }) });
    expect(none.statusCode).toBe(401);
  });
});

describe("GET /api/g/:guildId/shared-playlists", () => {
  it("lists playlists shared to the guild with owner and mine, newest update first, without sharedGuildIds", async () => {
    const ctx = await setup();
    await mkPlaylist(ctx, STRANGER, "Theirs", 4, [GUILD]);
    await mkPlaylist(ctx, USER, "Mine", 2, [GUILD, OTHER_GUILD]);
    await mkPlaylist(ctx, STRANGER, "Private", 2);
    await mkPlaylist(ctx, USER, "Elsewhere", 2, [OTHER_GUILD]);
    const res = await send(ctx, "GET", `/api/g/${GUILD}/shared-playlists`);
    expect(res.statusCode).toBe(200);
    const { playlists } = res.json();
    expect(playlists.map((p: { name: string; mine: boolean }) => [p.name, p.mine])).toEqual([["Mine", true], ["Theirs", false]]);
    expect(playlists[1]).toMatchObject({ trackCount: 4, description: "about Theirs", owner: { id: STRANGER, name: `user-${STRANGER.slice(-2)}` } });
    expect(playlists[1].durationMs).toBe(1000 + 2000 + 3000 + 4000);
    expect(playlists[1]).not.toHaveProperty("sharedGuildIds");
    expect(playlists[0].owner.id).toBe(USER);
    expect((await shared(ctx, OTHER_GUILD)).map((p) => p.name)).toEqual(["Elsewhere", "Mine"]);
  });

  it("hides playlists whose owner left the guild, and brings them back when the owner returns", async () => {
    const ctx = await setup();
    await mkPlaylist(ctx, STRANGER, "Theirs", 1, [GUILD]);
    expect(await shared(ctx)).toHaveLength(1);
    ctx.directory.members.get(GUILD)!.delete(STRANGER);
    expect(await shared(ctx)).toEqual([]);
    ctx.directory.members.get(GUILD)!.add(STRANGER);
    expect(await shared(ctx)).toHaveLength(1);
  });

  it("needs a session and a member of the guild", async () => {
    const ctx = await setup();
    await mkPlaylist(ctx, STRANGER, "Theirs", 1, [GUILD]);
    expect((await ctx.app.inject({ method: "GET", url: `/api/g/${GUILD}/shared-playlists` })).statusCode).toBe(401);
    expect((await send(ctx, "GET", `/api/g/${OTHER_GUILD}/shared-playlists`, undefined, as(STRANGER))).statusCode).toBe(404);
    expect((await send(ctx, "GET", `/api/g/${UNKNOWN_GUILD}/shared-playlists`)).statusCode).toBe(404);
  });
});

describe("GET /api/g/:guildId/shared-playlists/:id", () => {
  it("returns the summary and tracks, always the owner's latest", async () => {
    const ctx = await setup();
    const id = await mkPlaylist(ctx, STRANGER, "Theirs", 2, [GUILD]);
    let res = await send(ctx, "GET", `/api/g/${GUILD}/shared-playlists/${id}`);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ id, name: "Theirs", mine: false, owner: { id: STRANGER }, trackCount: 2 });
    expect(res.json().tracks.map((t: { url: string }) => t.url)).toEqual(["https://y/1", "https://y/2"]);
    expect(res.json().tracks[0]).toEqual({ id: expect.any(String), title: "Song 1", url: "https://y/1", durationMs: 1000, thumbnailUrl: "", addedAt: expect.any(String) });
    await send(ctx, "POST", `/api/playlists/${id}/tracks`, { tracks: [track(9)] }, as(STRANGER));
    res = await send(ctx, "GET", `/api/g/${GUILD}/shared-playlists/${id}`);
    expect(res.json().tracks).toHaveLength(3);
  });

  it("answers 404 not_found when it is not shared there, the owner left, or it does not exist", async () => {
    const ctx = await setup();
    const priv = await mkPlaylist(ctx, STRANGER, "Private", 1);
    const elsewhere = await mkPlaylist(ctx, USER, "Elsewhere", 1, [OTHER_GUILD]);
    const id = await mkPlaylist(ctx, STRANGER, "Theirs", 1, [GUILD]);
    for (const p of [priv, elsewhere, "99999"]) {
      const res = await send(ctx, "GET", `/api/g/${GUILD}/shared-playlists/${p}`);
      expect(res.statusCode, p).toBe(404);
      expect(res.json()).toMatchObject({ error: "not_found", message: en.playlistNotFound });
    }
    ctx.directory.members.get(GUILD)!.delete(STRANGER);
    expect((await send(ctx, "GET", `/api/g/${GUILD}/shared-playlists/${id}`)).statusCode).toBe(404);
  });
});

describe("POST /api/g/:guildId/shared-playlists/:id/copy", () => {
  it("copies into the viewer's playlists with the same name and description, and answers 201 with skipped", async () => {
    const ctx = await setup();
    const id = await mkPlaylist(ctx, STRANGER, "Theirs", 3, [GUILD]);
    const res = await send(ctx, "POST", `/api/g/${GUILD}/shared-playlists/${id}/copy`);
    expect(res.statusCode).toBe(201);
    const copy = res.json();
    expect(copy).toMatchObject({ name: "Theirs", description: "about Theirs", trackCount: 3, skipped: 0, sharedGuildIds: [] });
    expect(copy.id).not.toBe(id);
    const mine = (await send(ctx, "GET", "/api/playlists")).json().playlists;
    expect(mine.map((p: { name: string }) => p.name)).toEqual(["Theirs"]);
    expect((await send(ctx, "GET", `/api/playlists/${copy.id}`)).json().tracks).toHaveLength(3);
    // The original is untouched.
    expect((await send(ctx, "GET", `/api/playlists/${id}`, undefined, as(STRANGER))).json().sharedGuildIds).toEqual([GUILD]);
  });

  it("drops tracks over the size limit (skipped) and refuses at the playlist limit", async () => {
    const ctx = await setup();
    const id = await mkPlaylist(ctx, STRANGER, "Big", 5, [GUILD]);
    ctx.settings.setInstance({ limits: { maxPlaylistSize: 3 } } as never);
    const cut = await send(ctx, "POST", `/api/g/${GUILD}/shared-playlists/${id}/copy`);
    expect(cut.statusCode).toBe(201);
    expect(cut.json()).toMatchObject({ trackCount: 3, skipped: 2 });
    ctx.settings.setInstance({ limits: { maxPlaylists: 1 } } as never);
    const full = await send(ctx, "POST", `/api/g/${GUILD}/shared-playlists/${id}/copy`);
    expect(full.statusCode).toBe(409);
    expect(full.json()).toMatchObject({ error: "playlist_limit", message: en.web.playlistLimit });
  });

  it("answers 404 when it is not shared there or the owner left, and needs access to the guild", async () => {
    const ctx = await setup();
    const priv = await mkPlaylist(ctx, STRANGER, "Private", 1);
    const id = await mkPlaylist(ctx, STRANGER, "Theirs", 1, [GUILD]);
    expect((await send(ctx, "POST", `/api/g/${GUILD}/shared-playlists/${priv}/copy`)).statusCode).toBe(404);
    expect((await send(ctx, "POST", `/api/g/${OTHER_GUILD}/shared-playlists/${id}/copy`, undefined, as(STRANGER))).statusCode).toBe(404);
    ctx.directory.members.get(GUILD)!.delete(STRANGER);
    expect((await send(ctx, "POST", `/api/g/${GUILD}/shared-playlists/${id}/copy`)).statusCode).toBe(404);
    expect((await send(ctx, "GET", "/api/playlists")).json().playlists).toEqual([]);
  });
});

describe("POST /api/g/:guildId/playlists/:id/play with shared playlists", () => {
  function listener(ctx: Ctx, uid = USER) {
    ctx.directory.members.get(GUILD)!.add(uid);
    ctx.directory.userChannels.set(`${GUILD}:${uid}`, VC_BOT);
    ctx.directory.botChannels.set(GUILD, VC_BOT);
  }
  const play = (ctx: Ctx, id: string, uid = USER) => send(ctx, "POST", `/api/g/${GUILD}/playlists/${id}/play`, {}, as(uid));

  it("plays a playlist shared to this guild as the caller, and refuses an unshared or elsewhere-shared one", async () => {
    const ctx = await setup();
    listener(ctx);
    const id = await mkPlaylist(ctx, STRANGER, "Theirs", 2, [GUILD]);
    const priv = await mkPlaylist(ctx, STRANGER, "Private", 2);
    // Shared to another guild only: that does not count here.
    ctx.directory.members.set(OTHER_GUILD, new Set([USER, STRANGER]));
    const elsewhere = await mkPlaylist(ctx, STRANGER, "Elsewhere", 2, [OTHER_GUILD]);

    const ok = await play(ctx, id);
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({ added: 2, playlistTitle: "Theirs" });
    const [, tracks] = ctx.music.enqueueTracks.mock.calls.at(-1)!;
    expect(tracks.map((t) => [t.url, t.requestedBy])).toEqual([["https://y/1", USER], ["https://y/2", USER]]);

    for (const p of [priv, elsewhere]) {
      const res = await play(ctx, p);
      expect(res.statusCode, p).toBe(404);
      expect(res.json().error).toBe("not_found");
    }
  });

  it("refuses once the owner left the guild, and still plays the caller's own playlists", async () => {
    const ctx = await setup();
    listener(ctx);
    const id = await mkPlaylist(ctx, STRANGER, "Theirs", 1, [GUILD]);
    const own = await mkPlaylist(ctx, USER, "Own", 1);
    ctx.directory.members.get(GUILD)!.delete(STRANGER);
    expect((await play(ctx, id)).statusCode).toBe(404);
    expect((await play(ctx, own)).statusCode).toBe(200);
  });

  it("keeps the other rules: the caller must still be in the bot's voice channel", async () => {
    const ctx = await setup();
    const id = await mkPlaylist(ctx, STRANGER, "Theirs", 1, [GUILD]);
    ctx.directory.botChannels.set(GUILD, VC_BOT); // the bot is in a channel, the caller is not
    const res = await play(ctx, id);
    expect(res.statusCode).toBe(403);
    expect(res.json().error).toBe("blocked");
  });
});

describe("GET /api/g/:guildId/home", () => {
  const hist = (ctx: Ctx, url: string, at: number, guildId = GUILD) => ctx.db.addHistory({ guildId, title: url, url, durationMs: 1000, thumbnailUrl: "", requestedBy: USER, playedAt: at });

  it("returns shared, mine and recent in their shapes (and charts)", async () => {
    const ctx = await setup();
    await mkPlaylist(ctx, STRANGER, "Theirs", 2, [GUILD]);
    await mkPlaylist(ctx, USER, "Mine", 1, [GUILD]);
    const first = hist(ctx, "https://y/a", Date.parse("2026-01-01T00:00:00Z"));
    const res = await send(ctx, "GET", `/api/g/${GUILD}/home`);
    expect(res.statusCode).toBe(200);
    const home = res.json();
    expect(Object.keys(home).sort()).toEqual(["charts", "favorites", "mine", "recent", "shared"]);
    expect(home.shared.map((p: { name: string; mine: boolean }) => [p.name, p.mine])).toEqual([["Mine", true], ["Theirs", false]]);
    expect(home.shared[1].owner.id).toBe(STRANGER);
    expect(home.mine).toHaveLength(1);
    expect(home.mine[0]).toMatchObject({ name: "Mine", sharedGuildIds: [GUILD] });
    // Exactly the item shape of GET /history.
    const history = (await send(ctx, "GET", `/api/g/${GUILD}/history`)).json().items;
    expect(home.recent).toEqual(history);
    expect(home.recent[0]).toMatchObject({ id: String(first), url: "https://y/a", requestedBy: { id: USER }, playedAt: "2026-01-01T00:00:00.000Z" });
  });

  it("de-duplicates recent by url, newest first, at most 12, only this guild", async () => {
    const ctx = await setup();
    for (let n = 1; n <= 15; n++) hist(ctx, `https://y/${n}`, n);
    const again = hist(ctx, "https://y/1", 100); // played again: moves to the top
    hist(ctx, "https://y/other-guild", 101, OTHER_GUILD);
    const { recent } = (await send(ctx, "GET", `/api/g/${GUILD}/home`)).json();
    expect(recent).toHaveLength(12);
    expect(recent.map((r: { url: string }) => r.url)).toEqual(["https://y/1", ...Array.from({ length: 11 }, (_, i) => `https://y/${15 - i}`)]);
    expect(recent[0].id).toBe(String(again)); // the entry id of the latest play, playable via /history/:id/play
  });

  it("caps shared at 12 and mine at 10 (the most recently updated)", async () => {
    const ctx = await setup();
    for (let n = 1; n <= 14; n++) await mkPlaylist(ctx, STRANGER, `S${n}`, 1, [GUILD]);
    for (let n = 1; n <= 12; n++) await mkPlaylist(ctx, USER, `M${n}`, 1);
    const home = (await send(ctx, "GET", `/api/g/${GUILD}/home`)).json();
    expect(home.shared).toHaveLength(12);
    expect(home.shared[0].name).toBe("S14");
    expect(home.mine.map((p: { name: string }) => p.name)).toEqual(Array.from({ length: 10 }, (_, i) => `M${12 - i}`));
    expect((await send(ctx, "GET", `/api/g/${GUILD}/shared-playlists`)).json().playlists).toHaveLength(14);
  });

  it("is empty for a quiet guild, needs a session and a member", async () => {
    const ctx = await setup();
    expect((await send(ctx, "GET", `/api/g/${GUILD}/home`)).json()).toMatchObject({ shared: [], mine: [], favorites: [], recent: [], charts: [] });
    expect((await ctx.app.inject({ method: "GET", url: `/api/g/${GUILD}/home` })).statusCode).toBe(401);
    expect((await send(ctx, "GET", `/api/g/${OTHER_GUILD}/home`, undefined, as(STRANGER))).statusCode).toBe(404);
  });
});
