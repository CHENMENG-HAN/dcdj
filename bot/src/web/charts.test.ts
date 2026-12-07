import { describe, expect, it } from "vitest";
import { messages } from "../messages.js";
import type { PlayInput } from "../database.js";
import { GUILD, makeServer, OTHER_GUILD, POST_HEADERS, ROLE_DJ, sessionCookie, STRANGER, USER, VC_BOT } from "./testkit.js";

type Ctx = Awaited<ReturnType<typeof makeServer>>;
const DAY = 86_400_000;
const NOW = 1_800_000_000_000;

const play = (n: number, ago: number, over: Partial<PlayInput> = {}): PlayInput => ({
  guildId: GUILD,
  url: `https://y/${n}`,
  title: `Song ${n}`,
  thumbnailUrl: n % 2 ? `https://i.ytimg.com/vi/${n}/mqdefault.jpg` : "",
  durationMs: 1000 * n,
  requestedBy: USER,
  playedAt: NOW - ago,
  listenedMs: 60_000,
  ...over,
});

const server = () => makeServer({ now: () => NOW });
const get = (ctx: Ctx, query: string, guild = GUILD, cookie = sessionCookie()) => ctx.app.inject({ method: "GET", url: `/api/g/${guild}/charts${query}`, headers: { cookie } });
const playRoute = (ctx: Ctx, payload: unknown, guild = GUILD, cookie = sessionCookie()) =>
  ctx.app.inject({ method: "POST", url: `/api/g/${guild}/charts/play`, headers: POST_HEADERS(cookie), payload: JSON.stringify(payload) });
const controller = (ctx: Ctx) => {
  ctx.directory.userChannels.set(`${GUILD}:${USER}`, VC_BOT);
  ctx.directory.botChannels.set(GUILD, VC_BOT);
};

describe("GET /charts (tracks)", () => {
  it("returns the ranked tracks in the documented shape", async () => {
    const ctx = await server();
    ctx.db.addPlay(play(1, DAY));
    ctx.db.addPlay(play(1, 2 * DAY));
    ctx.db.addPlay(play(2, DAY / 2));
    ctx.db.addPlay(play(3, 40 * DAY));
    ctx.db.addPlay(play(9, DAY, { guildId: OTHER_GUILD }));
    const res = await get(ctx, "?kind=tracks&range=week");
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      items: [
        { rank: 1, url: "https://y/1", title: "Song 1", thumbnailUrl: "https://i.ytimg.com/vi/1/mqdefault.jpg", durationMs: 1000, plays: 2, lastPlayedAt: new Date(NOW - DAY).toISOString() },
        { rank: 2, url: "https://y/2", title: "Song 2", durationMs: 2000, plays: 1, lastPlayedAt: new Date(NOW - DAY / 2).toISOString() },
      ],
      requestersEnabled: true,
    });
    expect((await get(ctx, "?kind=tracks&range=all")).json().items.map((i: { url: string }) => i.url)).toEqual(["https://y/1", "https://y/2", "https://y/3"]);
    expect((await get(ctx, "?kind=tracks&range=month")).json().items).toHaveLength(2);
  });

  it("is strict about parameters", async () => {
    const ctx = await server();
    for (const q of ["", "?kind=tracks", "?range=week", "?kind=x&range=week", "?kind=tracks&range=year", "?kind=tracks&range=week&foo=1"]) {
      expect((await get(ctx, q)).statusCode, q).toBe(400);
    }
  });

  it("needs a session, and non-members get 404", async () => {
    const ctx = await server();
    expect((await ctx.app.inject({ method: "GET", url: `/api/g/${GUILD}/charts?kind=tracks&range=all` })).statusCode).toBe(401);
    expect((await get(ctx, "?kind=tracks&range=all", GUILD, sessionCookie({ uid: STRANGER }))).statusCode).toBe(404);
  });

  it("works for a member who is not in voice", async () => {
    const ctx = await server();
    expect((await get(ctx, "?kind=tracks&range=all")).statusCode).toBe(200);
  });
});

describe("GET /charts (requesters)", () => {
  it("returns people with plays and listened time, resolved like the history requester", async () => {
    const ctx = await server();
    ctx.db.addPlay(play(1, DAY, { requestedBy: USER }));
    ctx.db.addPlay(play(2, DAY, { requestedBy: USER }));
    ctx.db.addPlay(play(3, DAY, { requestedBy: "100000000000000009", listenedMs: null }));
    ctx.db.addPlay(play(4, DAY, { requestedBy: "autoplay" }));
    const res = await get(ctx, "?kind=requesters&range=week");
    expect(res.statusCode).toBe(200);
    const { items } = res.json();
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({ rank: 1, user: { id: USER }, plays: 2, listenedMs: 120_000 });
    expect(items[1]).toEqual({ rank: 2, user: { id: "100000000000000009", name: messages("en").unknownUser }, plays: 1, listenedMs: 0 });
  });

  it("answers 404 disabled when the server turned the ranking off, in the caller's language", async () => {
    const ctx = await server();
    ctx.db.addPlay(play(1, DAY));
    ctx.settings.setGuild(GUILD, { showRequesterChart: false });
    const res = await get(ctx, "?kind=requesters&range=all");
    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({ error: "disabled", message: messages("en").web.chartDisabled });
    const tracks = await get(ctx, "?kind=tracks&range=all");
    expect(tracks.statusCode).toBe(200);
    expect(tracks.json().requestersEnabled).toBe(false);
  });
});

describe("POST /charts/play", () => {
  it("enqueues the track stored in plays, without resolving, as the current user", async () => {
    const ctx = await server();
    controller(ctx);
    ctx.db.addPlay(play(1, 2 * DAY, { title: "Old" }));
    ctx.db.addPlay(play(1, DAY, { title: "Newest", requestedBy: "100000000000000009" }));
    const res = await playRoute(ctx, { url: "https://y/1" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ position: 1, added: 1, skipped: 0 });
    expect(ctx.music.play).not.toHaveBeenCalled();
    const [guild, tracks, placement] = ctx.music.enqueueTracks.mock.calls[0]!;
    expect(guild).toBe(GUILD);
    expect(placement).toBe("PLACEMENT_END");
    expect(tracks).toEqual([{ id: "", title: "Newest", url: "https://y/1", durationMs: 1000, requestedBy: USER, thumbnailUrl: "https://i.ytimg.com/vi/1/mqdefault.jpg", searchQuery: "" }]);
  });

  it("honours the placement and rejects bad bodies", async () => {
    const ctx = await server();
    controller(ctx);
    ctx.db.addPlay(play(1, DAY));
    await playRoute(ctx, { url: "https://y/1", placement: "now" });
    expect(ctx.music.enqueueTracks.mock.calls[0]![2]).toBe("PLACEMENT_NOW");
    for (const body of [{}, { url: "" }, { url: "https://y/1", placement: "later" }, { url: "https://y/1", title: "x" }, { url: 5 }]) {
      expect((await playRoute(ctx, body)).statusCode, JSON.stringify(body)).toBe(400);
    }
  });

  it("404 for a url with no play in this guild", async () => {
    const ctx = await server();
    controller(ctx);
    ctx.db.addPlay(play(1, DAY, { guildId: OTHER_GUILD }));
    const res = await playRoute(ctx, { url: "https://y/1" });
    expect(res.statusCode).toBe(404);
    expect(res.json().error).toBe("not_found");
    expect(ctx.music.enqueueTracks).not.toHaveBeenCalled();
  });

  it("403 without voice and for non-members, and joins the user's channel when the bot is idle", async () => {
    const ctx = await server();
    ctx.db.addPlay(play(1, DAY));
    expect((await playRoute(ctx, { url: "https://y/1" })).json()).toMatchObject({ error: "blocked", block: "join-voice" });
    expect((await playRoute(ctx, { url: "https://y/1" }, GUILD, sessionCookie({ uid: STRANGER }))).statusCode).toBe(404);
    ctx.directory.userChannels.set(`${GUILD}:${USER}`, VC_BOT);
    expect((await playRoute(ctx, { url: "https://y/1" })).statusCode).toBe(200);
    expect(ctx.voice.join).toHaveBeenCalledWith(GUILD, VC_BOT);
  });

  it("follows the DJ rule: a non-DJ may add to the end only", async () => {
    const ctx = await server();
    controller(ctx);
    ctx.db.addPlay(play(1, DAY));
    ctx.settings.setGuild(GUILD, { djEnabled: true, djRoleId: ROLE_DJ });
    expect((await playRoute(ctx, { url: "https://y/1" })).statusCode).toBe(200);
    for (const placement of ["next", "now"]) {
      const res = await playRoute(ctx, { url: "https://y/1", placement });
      expect(res.statusCode).toBe(403);
      expect(res.json().error).toBe("dj_required");
    }
    ctx.directory.roleIds.set(`${GUILD}:${USER}`, [ROLE_DJ]);
    expect((await playRoute(ctx, { url: "https://y/1", placement: "next" })).statusCode).toBe(200);
  });
});

describe("home charts and the guild setting", () => {
  it("home carries the week's top 10 in the chart item shape", async () => {
    const ctx = await server();
    for (let i = 1; i <= 12; i++) for (let k = 0; k < 13 - i; k++) ctx.db.addPlay(play(i, DAY + k));
    ctx.db.addPlay(play(20, 10 * DAY));
    const home = (await ctx.app.inject({ method: "GET", url: `/api/g/${GUILD}/home`, headers: { cookie: sessionCookie() } })).json();
    expect(home.charts).toHaveLength(10);
    expect(home.charts[0]).toMatchObject({ rank: 1, url: "https://y/1", plays: 12 });
    expect(home.charts.some((c: { url: string }) => c.url === "https://y/20")).toBe(false);
    const empty = await makeServer();
    expect((await empty.app.inject({ method: "GET", url: `/api/g/${GUILD}/home`, headers: { cookie: sessionCookie() } })).json().charts).toEqual([]);
  });

  it("showRequesterChart defaults on and round-trips through the settings API (managers only)", async () => {
    const ctx = await server();
    const API = `/api/g/${GUILD}/settings`;
    const put = (payload: unknown) => ctx.app.inject({ method: "PUT", url: API, headers: POST_HEADERS(), payload: JSON.stringify(payload) });
    expect((await ctx.app.inject({ method: "GET", url: API, headers: { cookie: sessionCookie() } })).json().settings.showRequesterChart).toBe(true);
    expect((await put({ showRequesterChart: false })).statusCode).toBe(403);
    ctx.directory.manage.add(`${GUILD}:${USER}`);
    expect((await put({ showRequesterChart: "no" })).statusCode).toBe(400);
    expect((await put({ showRequesterChart: false })).json().settings.showRequesterChart).toBe(false);
    expect(ctx.settings.getGuild(GUILD).showRequesterChart).toBe(false);
    expect((await put({ showRequesterChart: true })).json().settings.showRequesterChart).toBe(true);
  });
});
