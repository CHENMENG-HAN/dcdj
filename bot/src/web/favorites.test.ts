import { describe, expect, it } from "vitest";
import { messages } from "../messages.js";
import type { TrackInfo } from "../musicClient.js";
import { GUILD, makeServer, OTHER_GUILD, POST_HEADERS, PUBLIC_URL, ROLE_DJ, sessionCookie, STRANGER, USER, VC_BOT, VC_OTHER } from "./testkit.js";

type Ctx = Awaited<ReturnType<typeof makeServer>>;
const en = messages("en");
const zh = messages("zh-TW");

const send = (ctx: Ctx, method: "GET" | "POST" | "PUT", url: string, payload?: unknown, over: { cookie?: string; lang?: string } = {}) =>
  ctx.app.inject({
    method,
    url,
    headers: { ...(method === "GET" ? { cookie: over.cookie ?? sessionCookie() } : POST_HEADERS(over.cookie)), ...(over.lang ? { "accept-language": over.lang } : {}) },
    payload: payload === undefined ? undefined : JSON.stringify(payload),
  });

const strangerCookie = () => sessionCookie({ uid: STRANGER });
const input = (n: number, over: Record<string, unknown> = {}) => ({
  title: `Song ${n}`,
  url: `https://y/${n}`,
  durationMs: 1000 * n,
  thumbnailUrl: n % 2 ? `https://i.ytimg.com/vi/${n}/mqdefault.jpg` : "",
  ...over,
});

function controller(ctx: Ctx, uid = USER) {
  ctx.directory.members.get(GUILD)!.add(uid);
  ctx.directory.userChannels.set(`${GUILD}:${uid}`, VC_BOT);
  ctx.directory.botChannels.set(GUILD, VC_BOT);
}

describe("favorites API: auth and CRUD", () => {
  it("requires a session on all routes and origin on mutations", async () => {
    const ctx = await makeServer();
    for (const [method, url, body] of [
      ["GET", "/api/favorites", undefined],
      ["POST", "/api/favorites", input(1)],
      ["POST", "/api/favorites/remove", { url: "https://y/1" }],
      ["POST", `/api/g/${GUILD}/favorites/play`, {}],
    ] as const) {
      const res = await ctx.app.inject({
        method,
        url,
        headers: method === "GET" ? {} : { origin: PUBLIC_URL, "content-type": "application/json" },
        payload: body === undefined ? undefined : JSON.stringify(body),
      });
      expect(res.statusCode, `${method} ${url}`).toBe(401);
    }
    const noOrigin = await ctx.app.inject({
      method: "POST",
      url: "/api/favorites",
      headers: { cookie: sessionCookie(), "content-type": "application/json" },
      payload: JSON.stringify(input(1)),
    });
    expect(noOrigin.statusCode).toBe(403);
  });

  it("likes, deduplicates, lists newest-first with summary & limit, and removes idempotently", async () => {
    const ctx = await makeServer();
    expect((await send(ctx, "GET", "/api/favorites")).json()).toEqual({ trackCount: 0, durationMs: 0, covers: [], sharedGuildIds: [], tracks: [], limit: 1000 });

    const first = await send(ctx, "POST", "/api/favorites", input(1, { searchQuery: "q1" }));
    expect(first.statusCode).toBe(201);
    expect(first.json()).toMatchObject({ added: true, track: { title: "Song 1", url: "https://y/1", durationMs: 1000 } });

    const dup = await send(ctx, "POST", "/api/favorites", input(1, { title: "Ignored" }));
    expect(dup.statusCode).toBe(200);
    expect(dup.json()).toEqual({ track: first.json().track, added: false });

    await send(ctx, "POST", "/api/favorites", input(2));
    await send(ctx, "POST", "/api/favorites", input(3));

    const list = (await send(ctx, "GET", "/api/favorites")).json();
    expect(list.trackCount).toBe(3);
    expect(list.durationMs).toBe(6000);
    expect(list.covers).toEqual([input(3).thumbnailUrl, input(1).thumbnailUrl]);
    expect(list.tracks.map((t: { url: string }) => t.url)).toEqual(["https://y/3", "https://y/2", "https://y/1"]);
    expect(list.tracks[0]).toEqual({
      id: expect.stringMatching(/^\d+$/),
      title: "Song 3",
      url: "https://y/3",
      durationMs: 3000,
      thumbnailUrl: input(3).thumbnailUrl,
      likedAt: expect.any(String),
    });

    // Per-user isolation
    expect((await send(ctx, "GET", "/api/favorites", undefined, { cookie: strangerCookie() })).json().tracks).toEqual([]);

    // Remove is 204 whether present or absent
    expect((await send(ctx, "POST", "/api/favorites/remove", { url: "https://y/2" })).statusCode).toBe(204);
    expect((await send(ctx, "POST", "/api/favorites/remove", { url: "https://y/2" })).statusCode).toBe(204);
    expect((await send(ctx, "GET", "/api/favorites")).json().tracks.map((t: { url: string }) => t.url)).toEqual(["https://y/3", "https://y/1"]);
  });

  it("enforces maxPlaylistSize with 409 favorites_full, still allowing idempotent re-add", async () => {
    const ctx = await makeServer();
    ctx.settings.setInstance({ limits: { maxPlaylistSize: 2 } });
    await send(ctx, "POST", "/api/favorites", input(1));
    await send(ctx, "POST", "/api/favorites", input(2));

    const fullEn = await send(ctx, "POST", "/api/favorites", input(3), { lang: "en" });
    expect(fullEn.statusCode).toBe(409);
    expect(fullEn.json()).toEqual({ error: "favorites_full", message: en.web.favoritesFull });

    const fullZh = await send(ctx, "POST", "/api/favorites", input(3), { lang: "zh-TW" });
    expect(fullZh.statusCode).toBe(409);
    expect(fullZh.json()).toEqual({ error: "favorites_full", message: zh.web.favoritesFull });

    expect((await send(ctx, "POST", "/api/favorites", input(1))).statusCode).toBe(200);
  });

  it("validates request bodies strictly", async () => {
    const ctx = await makeServer();
    for (const bad of [{}, input(1, { url: "ftp://y/1" }), input(1, { title: "" }), input(1, { durationMs: -1 }), input(1, { extra: 1 })]) {
      expect((await send(ctx, "POST", "/api/favorites", bad)).statusCode).toBe(400);
    }
    for (const bad of [{}, { url: "not-a-url" }, { url: "https://y/1", extra: 1 }]) {
      expect((await send(ctx, "POST", "/api/favorites/remove", bad)).statusCode).toBe(400);
    }
  });
});

describe("POST /api/g/:guildId/favorites/play", () => {
  const play = (ctx: Ctx, payload?: unknown, over: { cookie?: string; lang?: string; guild?: string } = {}) =>
    send(ctx, "POST", `/api/g/${over.guild ?? GUILD}/favorites/play`, payload, over);

  it("enqueues all favorites (newest first) with localized playlistTitle, keeping searchQuery", async () => {
    const ctx = await makeServer();
    controller(ctx);
    await send(ctx, "POST", "/api/favorites", input(1));
    await send(ctx, "POST", "/api/favorites", input(2, { searchQuery: "Artist Two" }));

    const res = await play(ctx, {}, { lang: "en" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ track: expect.objectContaining({ url: "https://y/2" }), position: 1, added: 2, skipped: 0, playlistTitle: en.favoritesName });
    const [guild, tracks, placement, title] = ctx.music.enqueueTracks.mock.calls[0]!;
    expect(guild).toBe(GUILD);
    expect((tracks as TrackInfo[]).map((t) => t.url)).toEqual(["https://y/2", "https://y/1"]);
    expect((tracks as TrackInfo[])[0]!.searchQuery).toBe("Artist Two");
    expect(placement).toBe("PLACEMENT_END");
    expect(title).toBe(en.favoritesName);
  });

  it("supports next, now, shuffle, and single trackId (without playlistTitle)", async () => {
    const ctx = await makeServer();
    controller(ctx);
    for (let i = 1; i <= 12; i++) await send(ctx, "POST", "/api/favorites", input(i));
    const list = (await send(ctx, "GET", "/api/favorites")).json().tracks as { id: string; url: string }[];

    await play(ctx, { placement: "next" }, { lang: "zh-TW" });
    await play(ctx, { placement: "now" }, { lang: "zh-TW" });
    expect(ctx.music.enqueueTracks.mock.calls.map((c) => [c[2], c[3]])).toEqual([
      ["PLACEMENT_NEXT", zh.favoritesName],
      ["PLACEMENT_NOW", zh.favoritesName],
    ]);

    const orders = new Set<string>();
    for (let i = 0; i < 6; i++) {
      await play(ctx, { shuffle: true });
      const urls = (ctx.music.enqueueTracks.mock.calls.at(-1)![1] as TrackInfo[]).map((t) => t.url);
      expect([...urls].sort()).toEqual(list.map((t) => t.url).sort());
      orders.add(urls.join());
    }
    expect(orders.size).toBeGreaterThan(1);

    const one = await play(ctx, { trackId: list[3]!.id, shuffle: true });
    expect(one.statusCode).toBe(200);
    expect(one.json()).toMatchObject({ track: { url: list[3]!.url }, added: 1 });
    expect(one.json().playlistTitle).toBeUndefined();
    expect(ctx.music.enqueueTracks.mock.calls.at(-1)![3]).toBe("");
  });

  it("returns 409 favorites_empty when empty and 404 when trackId is unknown or belongs to someone else", async () => {
    const ctx = await makeServer();
    controller(ctx);
    const empty = await play(ctx, {}, { lang: "zh-TW" });
    expect(empty.statusCode).toBe(409);
    expect(empty.json()).toEqual({ error: "favorites_empty", message: zh.favoritesEmpty });

    await send(ctx, "POST", "/api/favorites", input(1), { cookie: strangerCookie() });
    const foreignId = (await send(ctx, "GET", "/api/favorites", undefined, { cookie: strangerCookie() })).json().tracks[0].id;
    expect((await play(ctx, { trackId: "999999" })).statusCode).toBe(404);
    expect((await play(ctx, { trackId: foreignId })).statusCode).toBe(404);
  });

  it("checks voice channel, guild membership, DJ restriction, and body schema", async () => {
    const ctx = await makeServer();
    await send(ctx, "POST", "/api/favorites", input(1));
    expect((await play(ctx, {})).json()).toMatchObject({ error: "blocked", block: "join-voice" });
    ctx.directory.userChannels.set(`${GUILD}:${USER}`, VC_OTHER);
    ctx.directory.botChannels.set(GUILD, VC_BOT);
    expect((await play(ctx, {})).json()).toMatchObject({ error: "blocked", block: "other-channel" });
    expect((await play(ctx, {}, { guild: OTHER_GUILD })).statusCode).toBe(404);

    controller(ctx);
    ctx.directory.botHumans.set(GUILD, [USER, STRANGER]);
    ctx.settings.setGuild(GUILD, { djEnabled: true, djRoleId: ROLE_DJ });
    expect((await play(ctx, {})).statusCode).toBe(200);
    expect((await play(ctx, { placement: "next" })).json().error).toBe("dj_required");
    expect((await play(ctx, { placement: "now" })).json().error).toBe("dj_required");

    ctx.directory.roleIds.set(`${GUILD}:${USER}`, [ROLE_DJ]);
    expect((await play(ctx, { placement: "next" })).statusCode).toBe(200);
    for (const bad of [{ placement: "later" }, { trackId: "abc" }, { extra: 1 }]) {
      expect((await play(ctx, bad)).statusCode).toBe(400);
    }
  });
});

describe("GET /api/g/:guildId/home favorites", () => {
  it("returns up to 12 newest favorites for the caller on /home", async () => {
    const ctx = await makeServer();
    for (let i = 1; i <= 15; i++) await send(ctx, "POST", "/api/favorites", input(i));
    const home = (await send(ctx, "GET", `/api/g/${GUILD}/home`)).json();
    expect(home.favorites).toHaveLength(12);
    expect(home.favorites[0].url).toBe("https://y/15");
    expect(home.favorites[11].url).toBe("https://y/4");

    ctx.directory.members.get(GUILD)!.add(STRANGER);
    expect((await send(ctx, "GET", `/api/g/${GUILD}/home`, undefined, { cookie: strangerCookie() })).json().favorites).toEqual([]);
  });
});

describe("favorites sharing (PUT /api/favorites/shares and shared-playlists integration)", () => {
  it("shares and unshares favorites, validates guild membership, and merges into shared-playlists and home", async () => {
    const ctx = await makeServer();
    ctx.directory.members.get(GUILD)!.add(STRANGER);
    await send(ctx, "POST", "/api/favorites", input(1), { cookie: strangerCookie() });
    await send(ctx, "POST", "/api/favorites", input(3), { cookie: strangerCookie() });

    // Cannot share to a guild the user or bot is not in
    const badGuild = await send(ctx, "PUT", "/api/favorites/shares", { guildIds: [OTHER_GUILD] }, { cookie: strangerCookie(), lang: "en" });
    expect(badGuild.statusCode).toBe(400);
    expect(badGuild.json()).toEqual({ error: "bad_guild", message: en.web.badGuild });

    // Share to GUILD (deduplicates guildIds)
    const sharedRes = await send(ctx, "PUT", "/api/favorites/shares", { guildIds: [GUILD, GUILD] }, { cookie: strangerCookie() });
    expect(sharedRes.statusCode).toBe(200);
    expect(sharedRes.json()).toEqual({ guildIds: [GUILD] });

    const strangerFavs = (await send(ctx, "GET", "/api/favorites", undefined, { cookie: strangerCookie() })).json();
    expect(strangerFavs.sharedGuildIds).toEqual([GUILD]);

    // Visible in /shared-playlists and /home for USER
    const sharedList = (await send(ctx, "GET", `/api/g/${GUILD}/shared-playlists`, undefined, { lang: "zh-TW" })).json().playlists;
    expect(sharedList).toEqual([
      expect.objectContaining({
        id: `fav:${STRANGER}`,
        kind: "favorites",
        name: zh.favoritesName,
        trackCount: 2,
        durationMs: 4000,
        mine: false,
        owner: expect.objectContaining({ id: STRANGER }),
      }),
    ]);

    const home = (await send(ctx, "GET", `/api/g/${GUILD}/home`, undefined, { lang: "en" })).json();
    expect(home.shared).toEqual([expect.objectContaining({ id: `fav:${STRANGER}`, kind: "favorites", name: en.favoritesName, mine: false })]);

    // Detail view GET /api/g/:guildId/shared-playlists/fav:<uid>
    const detail = await send(ctx, "GET", `/api/g/${GUILD}/shared-playlists/fav:${STRANGER}`, undefined, { lang: "zh-TW" });
    expect(detail.statusCode).toBe(200);
    expect(detail.json()).toMatchObject({
      id: `fav:${STRANGER}`,
      kind: "favorites",
      name: zh.favoritesName,
      mine: false,
      tracks: [expect.objectContaining({ url: "https://y/3" }), expect.objectContaining({ url: "https://y/1" })],
    });

    // Play shared favorites POST /api/g/:guildId/playlists/fav:<uid>/play
    controller(ctx);
    const playAll = await send(ctx, "POST", `/api/g/${GUILD}/playlists/fav:${STRANGER}/play`, {}, { lang: "zh-TW" });
    expect(playAll.statusCode).toBe(200);
    expect(playAll.json().playlistTitle).toContain("的喜歡的歌曲");

    // Copy shared favorites POST /api/g/:guildId/shared-playlists/fav:<uid>/copy
    const copied = await send(ctx, "POST", `/api/g/${GUILD}/shared-playlists/fav:${STRANGER}/copy`, undefined, { lang: "zh-TW" });
    expect(copied.statusCode).toBe(201);
    expect(copied.json()).toMatchObject({ name: expect.stringContaining("的喜歡的歌曲"), trackCount: 2, skipped: 0 });

    // Unshare hides it from shared-playlists, detail, play, and copy
    await send(ctx, "PUT", "/api/favorites/shares", { guildIds: [] }, { cookie: strangerCookie() });
    expect((await send(ctx, "GET", `/api/g/${GUILD}/shared-playlists`)).json().playlists).toEqual([]);
    expect((await send(ctx, "GET", `/api/g/${GUILD}/shared-playlists/fav:${STRANGER}`)).statusCode).toBe(404);
    expect((await send(ctx, "POST", `/api/g/${GUILD}/playlists/fav:${STRANGER}/play`, {})).statusCode).toBe(404);
    expect((await send(ctx, "POST", `/api/g/${GUILD}/shared-playlists/fav:${STRANGER}/copy`)).statusCode).toBe(404);
  });
});
