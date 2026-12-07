import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { messages } from "../messages.js";
import type { QueueSnapshot, TrackInfo } from "../musicClient.js";
import { GUILD, makeServer, OTHER_GUILD, OWNER, POST_HEADERS, PUBLIC_URL, ROLE_DJ, ROLE_MOD, sessionCookie, STRANGER, USER, VC_BOT } from "./testkit.js";

const en = messages("en");
const zh = messages("zh-TW");
type Ctx = Awaited<ReturnType<typeof makeServer>>;

const ME = sessionCookie();
const OWNER_COOKIE = sessionCookie({ uid: OWNER });
const API = "/api/g/" + GUILD;

const get = (ctx: Ctx, url: string, cookie = ME, headers: Record<string, string> = {}) => ctx.app.inject({ method: "GET", url, headers: { cookie, ...headers } });
const send = (ctx: Ctx, method: "POST" | "PUT", url: string, payload?: unknown, cookie = ME, extra: Record<string, string> = {}) =>
  ctx.app.inject({ method, url, headers: { ...POST_HEADERS(cookie), ...extra }, payload: payload === undefined ? undefined : JSON.stringify(payload) });

/** USER is in the bot's channel, with somebody else, so they are not "alone" (and so not a DJ by that rule). */
function crowd(ctx: Ctx) {
  ctx.directory.userChannels.set(`${GUILD}:${USER}`, VC_BOT);
  ctx.directory.botChannels.set(GUILD, VC_BOT);
  ctx.directory.botHumans.set(GUILD, [USER, STRANGER]);
}

const restrict = (ctx: Ctx) => ctx.settings.setGuild(GUILD, { djEnabled: true, djRoleId: ROLE_DJ });

const track = (id: string, requestedBy: string): TrackInfo => ({ id, title: `Song ${id}`, url: `https://y/${id}`, durationMs: 1000, requestedBy, thumbnailUrl: "" });
function queue(ctx: Ctx, over: Partial<QueueSnapshot> = {}) {
  const snap: QueueSnapshot = { current: track("cur", STRANGER), upcoming: [track("a", STRANGER), track("b", USER), track("c", "autoplay")], paused: false, positionMs: 0, loopMode: "LOOP_OFF", volume: 100, ...over };
  ctx.music.getQueue.mockResolvedValue(snap);
  return snap;
}

// ------------------------------------------------------------------ prefs

describe("GET /api/me and PUT /api/me/prefs", () => {
  it("returns default prefs and owner=false for an ordinary user", async () => {
    const ctx = await makeServer();
    const res = await get(ctx, "/api/me");
    expect(res.json()).toMatchObject({ id: USER, name: "Mei", prefs: { theme: "system", locale: "system", upNextOpen: false, fxStyle: "classic", fxIntensity: 80, fxSpeed: 100 }, owner: false });
  });

  it("marks owners", async () => {
    const ctx = await makeServer();
    expect((await get(ctx, "/api/me", OWNER_COOKIE)).json().owner).toBe(true);
    const none = await makeServer({ ownerIds: [] });
    expect((await get(none, "/api/me", OWNER_COOKIE)).json().owner).toBe(false);
  });

  it("saves any subset (204) and returns it next time, per user", async () => {
    const ctx = await makeServer();
    expect((await send(ctx, "PUT", "/api/me/prefs", { theme: "dark" })).statusCode).toBe(204);
    expect((await send(ctx, "PUT", "/api/me/prefs", { locale: "zh-TW", upNextOpen: false })).statusCode).toBe(204);
    expect((await get(ctx, "/api/me")).json().prefs).toEqual({
      theme: "dark",
      locale: "zh-TW",
      upNextOpen: false,
      fxStyle: "classic",
      fxIntensity: 80,
      fxSpeed: 100,
      homeOrder: ["radio", "favorites", "shared", "mine", "charts", "recent"],
      homeHidden: [],
      shareLikeActivity: true,
    });
    expect((await get(ctx, "/api/me", OWNER_COOKIE)).json().prefs).toEqual({
      theme: "system",
      locale: "system",
      upNextOpen: false,
      fxStyle: "classic",
      fxIntensity: 80,
      fxSpeed: 100,
      homeOrder: ["radio", "favorites", "shared", "mine", "charts", "recent"],
      homeHidden: [],
      shareLikeActivity: true,
    });
  });

  it("saves the M17 full-screen background prefs, M19 home section prefs, and M23 shareLikeActivity", async () => {
    const ctx = await makeServer();
    expect((await get(ctx, "/api/me")).json().prefs.shareLikeActivity).toBe(true);
    expect((await send(ctx, "PUT", "/api/me/prefs", { shareLikeActivity: false })).statusCode).toBe(204);
    expect((await get(ctx, "/api/me")).json().prefs.shareLikeActivity).toBe(false);
    expect((await send(ctx, "PUT", "/api/me/prefs", { shareLikeActivity: true })).statusCode).toBe(204);
    expect((await get(ctx, "/api/me")).json().prefs.shareLikeActivity).toBe(true);
    expect((await send(ctx, "PUT", "/api/me/prefs", { fxStyle: "aurora", fxIntensity: 30, fxSpeed: 250 })).statusCode).toBe(204);
    expect((await get(ctx, "/api/me")).json().prefs).toMatchObject({ fxStyle: "aurora", fxIntensity: 30, fxSpeed: 250 });
    const homeOrder = ["recent", "charts", "mine", "shared", "favorites"];
    const homeHidden = ["recent", "charts"];
    expect((await send(ctx, "PUT", "/api/me/prefs", { homeOrder, homeHidden })).statusCode).toBe(204);
    expect((await get(ctx, "/api/me")).json().prefs).toMatchObject({ homeOrder: [...homeOrder, "radio"], homeHidden });
  });

  it("accepts an empty body", async () => {
    const ctx = await makeServer();
    expect((await send(ctx, "PUT", "/api/me/prefs", {})).statusCode).toBe(204);
  });

  it("validates strictly: unknown values, extra fields and wrong types are 400", async () => {
    const ctx = await makeServer();
    for (const bad of [
      { theme: "neon" },
      { locale: "fr" },
      { upNextOpen: "yes" },
      { theme: "dark", extra: 1 },
      { theme: 1 },
      { upNextOpen: 1 },
      { fxStyle: "plasma" },
      { fxIntensity: 101 },
      { fxIntensity: -1 },
      { fxIntensity: 5.5 },
      { fxSpeed: 301 },
      { fxSpeed: "100" },
      { homeOrder: [] },
      { homeOrder: ["favorites", "favorites", "shared", "mine", "charts"] },
      { homeOrder: ["favorites", "shared", "mine", "charts", "unknown"] },
      { homeHidden: ["favorites", "favorites"] },
      { homeHidden: ["unknown"] },
      { shareLikeActivity: "false" },
      { shareLikeActivity: 0 },
      { shareLikeActivity: null },
    ]) {
      const res = await send(ctx, "PUT", "/api/me/prefs", bad);
      expect(res.statusCode, JSON.stringify(bad)).toBe(400);
      expect(res.json().error).toBe("bad_request");
    }
    expect((await get(ctx, "/api/me")).json().prefs.theme).toBe("system");
  });

  it("needs a session and the right origin", async () => {
    const ctx = await makeServer();
    expect((await ctx.app.inject({ method: "PUT", url: "/api/me/prefs", headers: { origin: PUBLIC_URL, "content-type": "application/json" }, payload: "{}" })).statusCode).toBe(401);
    expect((await ctx.app.inject({ method: "PUT", url: "/api/me/prefs", headers: { cookie: ME, origin: "https://evil.test", "content-type": "application/json" }, payload: "{}" })).statusCode).toBe(403);
  });
});

// ------------------------------------------------------------------ guild settings

describe("GET /api/g/:id/settings", () => {
  it("lets any member read the defaults, the roles and whether they may edit", async () => {
    const ctx = await makeServer();
    const res = await get(ctx, `${API}/settings`);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      settings: { djEnabled: false, djRoleId: null, autoplay: false, defaultVolume: 100, idleLeaveSeconds: 300, loudnorm: false, showRequesterChart: true },
      canEdit: false,
      roles: [
        { id: ROLE_DJ, name: "DJ", color: 0xff0000 },
        { id: ROLE_MOD, name: "Mod", color: 0 },
      ],
    });
  });

  it("canEdit follows Manage Server", async () => {
    const ctx = await makeServer();
    ctx.directory.manage.add(`${GUILD}:${USER}`);
    expect((await get(ctx, `${API}/settings`)).json().canEdit).toBe(true);
  });

  it("shows the instance defaults a guild has not overridden", async () => {
    const ctx = await makeServer();
    ctx.settings.setInstance({ defaults: { defaultVolume: 65, idleLeaveSeconds: 900 } });
    expect((await get(ctx, `${API}/settings`)).json().settings).toMatchObject({ defaultVolume: 65, idleLeaveSeconds: 900 });
  });

  it("is a 404 for non-members and unknown guilds, 401 without a session", async () => {
    const ctx = await makeServer();
    expect((await get(ctx, `${API}/settings`, sessionCookie({ uid: STRANGER }))).statusCode).toBe(404);
    expect((await get(ctx, `/api/g/${OTHER_GUILD}/settings`)).statusCode).toBe(404);
    expect((await ctx.app.inject({ method: "GET", url: `${API}/settings` })).statusCode).toBe(401);
  });
});

describe("PUT /api/g/:id/settings", () => {
  const manager = async () => {
    const ctx = await makeServer();
    ctx.directory.manage.add(`${GUILD}:${USER}`);
    return ctx;
  };

  it("saves a subset and returns the whole settings object", async () => {
    const ctx = await manager();
    const res = await send(ctx, "PUT", `${API}/settings`, { autoplay: true, defaultVolume: 80, djEnabled: true, djRoleId: ROLE_DJ, idleLeaveSeconds: 120 });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ settings: { djEnabled: true, djRoleId: ROLE_DJ, autoplay: true, defaultVolume: 80, idleLeaveSeconds: 120, loudnorm: false, showRequesterChart: true } });
    expect(ctx.settings.getGuild(GUILD).defaultVolume).toBe(80);
    const next = await send(ctx, "PUT", `${API}/settings`, { djRoleId: null });
    expect(next.json().settings).toMatchObject({ djRoleId: null, autoplay: true });
  });

  it("is 403 forbidden without Manage Server, and changes nothing", async () => {
    const ctx = await makeServer();
    const res = await send(ctx, "PUT", `${API}/settings`, { autoplay: true });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual({ error: "forbidden", message: en.web.forbidden });
    expect(ctx.settings.getGuild(GUILD).autoplay).toBe(false);
    expect((await send(ctx, "PUT", `${API}/settings`, { autoplay: true }, ME, { "accept-language": "zh-TW" })).json().message).toBe(zh.web.forbidden);
  });

  it("is a 404 for a non-member, 401 without a session, 403 for a bad origin", async () => {
    const ctx = await manager();
    expect((await send(ctx, "PUT", `${API}/settings`, { autoplay: true }, sessionCookie({ uid: STRANGER }))).statusCode).toBe(404);
    expect((await ctx.app.inject({ method: "PUT", url: `${API}/settings`, headers: { origin: PUBLIC_URL, "content-type": "application/json" }, payload: "{}" })).statusCode).toBe(401);
    expect((await ctx.app.inject({ method: "PUT", url: `${API}/settings`, headers: { cookie: ME, origin: "https://evil.test", "content-type": "application/json" }, payload: "{}" })).statusCode).toBe(403);
  });

  it("validates strictly (400 bad_request)", async () => {
    const ctx = await manager();
    const bad: unknown[] = [
      { autoplay: "yes" },
      { djEnabled: 1 },
      { defaultVolume: 151 },
      { defaultVolume: -1 },
      { defaultVolume: 50.5 },
      { idleLeaveSeconds: 59 },
      { idleLeaveSeconds: 3601 },
      { loudnorm: "on" },
      { djRoleId: "not-a-snowflake" },
      { djRoleId: 12345678901 },
      { unknown: true },
      { autoplay: true, extra: 1 },
    ];
    for (const body of bad) {
      const res = await send(ctx, "PUT", `${API}/settings`, body);
      expect(res.statusCode, JSON.stringify(body)).toBe(400);
      expect(res.json().error).toBe("bad_request");
    }
    expect(ctx.settings.getGuild(GUILD).autoplay).toBe(false);
  });

  it("only accepts a DJ role that exists in that guild", async () => {
    const ctx = await manager();
    const res = await send(ctx, "PUT", `${API}/settings`, { djRoleId: "799999999999999999" });
    expect(res.statusCode).toBe(400);
    expect(ctx.settings.getGuild(GUILD).djRoleId).toBeNull();
    expect((await send(ctx, "PUT", `${API}/settings`, { djRoleId: ROLE_MOD })).statusCode).toBe(200);
  });

  it("pushes loudnorm to the music server whenever it is edited", async () => {
    const ctx = await manager();
    await send(ctx, "PUT", `${API}/settings`, { loudnorm: true });
    expect(ctx.music.setGuildOptions).toHaveBeenLastCalledWith(GUILD, true);
    await send(ctx, "PUT", `${API}/settings`, { loudnorm: false });
    expect(ctx.music.setGuildOptions).toHaveBeenLastCalledWith(GUILD, false);
    await send(ctx, "PUT", `${API}/settings`, { autoplay: true });
    expect(ctx.music.setGuildOptions).toHaveBeenCalledTimes(2); // not touched by other settings
  });

  it("applies the guild volume right away while the bot is in voice, and only then", async () => {
    const ctx = await manager();
    await send(ctx, "PUT", `${API}/settings`, { defaultVolume: 70 });
    expect(ctx.music.setVolume).not.toHaveBeenCalled(); // not in voice: the next join applies it
    ctx.directory.botChannels.set(GUILD, VC_BOT);
    await send(ctx, "PUT", `${API}/settings`, { defaultVolume: 60 });
    expect(ctx.music.setVolume).toHaveBeenCalledWith(GUILD, 60);
    await send(ctx, "PUT", `${API}/settings`, { autoplay: true });
    expect(ctx.music.setVolume).toHaveBeenCalledTimes(1); // not touched by other settings
    ctx.music.setVolume.mockRejectedValueOnce(new Error("unavailable"));
    expect((await send(ctx, "PUT", `${API}/settings`, { defaultVolume: 50 })).statusCode).toBe(200);
    expect(ctx.settings.getGuild(GUILD).defaultVolume).toBe(50);
  });

  it("still saves when the music server cannot be reached", async () => {
    const ctx = await manager();
    ctx.music.setGuildOptions.mockRejectedValueOnce(new Error("unavailable"));
    const res = await send(ctx, "PUT", `${API}/settings`, { loudnorm: true });
    expect(res.statusCode).toBe(200);
    expect(ctx.settings.getGuild(GUILD).loudnorm).toBe(true);
  });

  it("looks at the queue right away when autoplay is switched on", async () => {
    const ctx = await manager();
    await send(ctx, "PUT", `${API}/settings`, { autoplay: true });
    expect(ctx.autoplay.maybe).toHaveBeenCalledWith(GUILD);
    ctx.autoplay.maybe.mockClear();
    await send(ctx, "PUT", `${API}/settings`, { autoplay: false });
    expect(ctx.autoplay.maybe).not.toHaveBeenCalled();
  });
});

// ------------------------------------------------------------------ DJ on the web

describe("access.dj", () => {
  it("is true for everybody while DJ mode is off, including viewers outside voice", async () => {
    const ctx = await makeServer();
    expect((await get(ctx, API)).json()).toMatchObject({ block: "join-voice", dj: true });
  });

  it("is false for a non-DJ and true for a DJ, in the initial GET", async () => {
    const ctx = await makeServer();
    crowd(ctx);
    restrict(ctx);
    expect((await get(ctx, API)).json()).toMatchObject({ block: null, dj: false });
    ctx.directory.roleIds.set(`${GUILD}:${USER}`, [ROLE_DJ]);
    expect((await get(ctx, API)).json().dj).toBe(true);
  });

  it("counts Manage Server and being alone with the bot", async () => {
    const ctx = await makeServer();
    crowd(ctx);
    restrict(ctx);
    ctx.directory.manage.add(`${GUILD}:${USER}`);
    expect((await get(ctx, API)).json().dj).toBe(true);
    ctx.directory.manage.clear();
    ctx.directory.botHumans.set(GUILD, [USER]);
    expect((await get(ctx, API)).json().dj).toBe(true);
    ctx.directory.botHumans.set(GUILD, [USER, STRANGER]);
    expect((await get(ctx, API)).json().dj).toBe(false);
  });

  it("is not restricted when DJ mode is on but no role is chosen", async () => {
    const ctx = await makeServer();
    crowd(ctx);
    ctx.settings.setGuild(GUILD, { djEnabled: true });
    expect((await get(ctx, API)).json().dj).toBe(true);
  });
});

describe("access.dj on the live stream", () => {
  const open: AbortController[] = [];
  const servers: Ctx[] = [];
  afterEach(async () => {
    open.splice(0).forEach((c) => c.abort());
    for (const s of servers.splice(0)) {
      s.hub.stop();
      await s.app.close();
    }
  });

  async function connect(ctx: Ctx) {
    await ctx.app.listen({ port: 0, host: "127.0.0.1" });
    const base = `http://127.0.0.1:${(ctx.app.server.address() as AddressInfo).port}`;
    const abort = new AbortController();
    open.push(abort);
    const res = await fetch(`${base}/api/g/${GUILD}/events`, { headers: { cookie: ME }, signal: abort.signal });
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    return async (): Promise<{ event: string; data: Record<string, unknown> }> => {
      for (;;) {
        const sep = buffer.indexOf("\n\n");
        if (sep >= 0) {
          const block = buffer.slice(0, sep);
          buffer = buffer.slice(sep + 2);
          const event = /^event: (.*)$/m.exec(block)?.[1];
          const data = /^data: (.*)$/m.exec(block)?.[1];
          if (event && data) return { event, data: JSON.parse(data) };
          continue;
        }
        const { value, done } = await reader.read();
        if (done) throw new Error("stream ended");
        buffer += decoder.decode(value, { stream: true });
      }
    };
  }

  it("is sent with the first state and updates live when voice membership changes", async () => {
    const ctx = await makeServer();
    servers.push(ctx);
    crowd(ctx);
    restrict(ctx);
    const next = await connect(ctx);
    expect((await next()).data).toMatchObject({ block: null, dj: false });

    // Everybody else leaves the channel: the user is alone with the bot, hence a DJ.
    ctx.directory.botHumans.set(GUILD, [USER]);
    ctx.hub.pokeAccess(GUILD);
    expect(await next()).toEqual({ event: "access", data: { block: null, dj: true } });

    ctx.directory.botHumans.set(GUILD, [USER, STRANGER]);
    ctx.hub.pokeAccess(GUILD);
    expect((await next()).data).toEqual({ block: null, dj: false });
  });

  it("is on every pushed state, and changes when the settings change", async () => {
    const ctx = await makeServer();
    servers.push(ctx);
    crowd(ctx);
    restrict(ctx);
    ctx.directory.manage.add(`${GUILD}:${USER}`);
    const next = await connect(ctx);
    expect((await next()).data).toMatchObject({ dj: true });
    ctx.hub.onMusicEvent({ seq: 1, guildId: GUILD });
    expect(await next()).toMatchObject({ event: "state", data: { dj: true, block: null } });

    // The owner of the server turns the restriction off: everybody watching hears about it at once.
    const res = await send(ctx, "PUT", `${API}/settings`, { djEnabled: false });
    expect(res.statusCode).toBe(200);
    expect(await next()).toEqual({ event: "access", data: { block: null, dj: true } });
  });
});

describe("restricted actions return 403 dj_required", () => {
  /** [path, payload, which mock proves it ran] */
  const RESTRICTED: [string, unknown, (c: Ctx) => unknown][] = [
    ["stop", undefined, (c) => c.music.stop],
    ["shuffle", undefined, (c) => c.music.shuffle],
    ["loop", { mode: "LOOP_TRACK" }, (c) => c.music.setLoop],
    ["autoplay", { enabled: true }, (c) => c.autoplay.maybe],
    ["seek", { positionMs: 1000 }, (c) => c.music.seek],
    ["clear", undefined, (c) => c.music.clearQueue],
    ["clear/undo", { undoToken: "x" }, (c) => c.music.enqueueTracks],
    ["play", { query: "lofi", placement: "next" }, (c) => c.music.play],
    ["play", { query: "lofi", placement: "now" }, (c) => c.music.play],
    ["history/1/play", { placement: "next" }, (c) => c.music.enqueueTracks],
    ["history/1/play", { placement: "now" }, (c) => c.music.enqueueTracks],
    ["saved/resume", undefined, (c) => c.music.enqueueTracks],
    ["saved/discard", undefined, (c) => c.db.getSnapshot],
  ];

  async function setup(who: "non-dj" | "role" | "manage" | "alone" | "off") {
    const ctx = await makeServer();
    crowd(ctx);
    restrict(ctx);
    if (who === "role") ctx.directory.roleIds.set(`${GUILD}:${USER}`, [ROLE_DJ]);
    if (who === "manage") ctx.directory.manage.add(`${GUILD}:${USER}`);
    if (who === "alone") ctx.directory.botHumans.set(GUILD, [USER]);
    if (who === "off") ctx.settings.setGuild(GUILD, { djEnabled: false });
    ctx.db.addHistory({ guildId: GUILD, title: "h", url: "https://y/h", durationMs: 1000, thumbnailUrl: "", requestedBy: USER, playedAt: 1 });
    ctx.db.saveSnapshot({ guildId: GUILD, voiceChannelId: VC_BOT, current: track("a", USER), positionMs: 0, upcoming: [], loopMode: "LOOP_OFF", volume: 100, resumable: true, updatedAt: Date.now() });
    return ctx;
  }

  it.each(RESTRICTED)("POST %s %j is refused for a non-DJ, in the viewer's language, with no side effects", async (path, payload, ran) => {
    const ctx = await setup("non-dj");
    const entry = ctx.db.listHistory({ guildId: GUILD, limit: 1 })[0]!.id;
    const url = `${API}/${path.replace("history/1/", `history/${entry}/`)}`;
    const res = await send(ctx, "POST", url, payload, ME, { "accept-language": "zh-TW" });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual({ error: "dj_required", message: zh.djRequired });
    expect(ctx.autoplay.suppress).not.toHaveBeenCalled();
    if (path !== "saved/discard") expect(ran(ctx)).not.toHaveBeenCalled();
    expect(ctx.db.getSnapshot(GUILD)).not.toBeNull();
    expect((await send(ctx, "POST", url, payload)).json().message).toBe(en.djRequired);
  });

  it.each(["role", "manage", "alone", "off"] as const)("lets a member through who counts as a DJ (%s)", async (who) => {
    const ctx = await setup(who);
    for (const [path, payload] of [["stop", undefined], ["shuffle", undefined], ["loop", { mode: "LOOP_QUEUE" }], ["seek", { positionMs: 5 }], ["clear", undefined], ["play", { query: "lofi", placement: "next" }]] as [string, unknown][]) {
      const res = await send(ctx, "POST", `${API}/${path}`, payload);
      expect(res.statusCode, `${who} ${path}`).not.toBe(403);
    }
    expect(ctx.music.stop).toHaveBeenCalled();
    expect(ctx.music.setLoop).toHaveBeenCalled();
    expect(ctx.music.play).toHaveBeenCalledWith(GUILD, "lofi", USER, "PLACEMENT_NEXT");
  });

  it("restricts saved-queue resume and discard but not adding at the end", async () => {
    const ctx = await setup("non-dj");
    expect((await send(ctx, "POST", `${API}/saved/resume`)).statusCode).toBe(403);
    expect((await send(ctx, "POST", `${API}/saved/discard`)).statusCode).toBe(403);
    expect(ctx.db.getSnapshot(GUILD)).not.toBeNull();
    const dj = await setup("manage");
    expect((await send(dj, "POST", `${API}/saved/resume`)).statusCode).toBe(200);
    expect(dj.autoplay.userAdded).toHaveBeenCalledWith(GUILD);
  });

  it("never restricts adding at the end, pause, resume or previous", async () => {
    const ctx = await setup("non-dj");
    const id = ctx.db.listHistory({ guildId: GUILD, limit: 1 })[0]!.id;
    for (const [path, payload] of [["play", { query: "lofi" }], ["play", { query: "lofi", placement: "end" }], [`history/${id}/play`, {}], ["pause", undefined], ["resume", undefined], ["previous", undefined]] as [string, unknown][]) {
      const res = await send(ctx, "POST", `${API}/${path}`, payload);
      expect(res.statusCode, path).toBeLessThan(300);
    }
    expect(ctx.music.pause).toHaveBeenCalled();
    expect(ctx.music.previous).toHaveBeenCalled();
  });

  it("stop and clear suppress autoplay before the call", async () => {
    const ctx = await setup("manage");
    await send(ctx, "POST", `${API}/stop`);
    await send(ctx, "POST", `${API}/clear`);
    expect(ctx.autoplay.suppress).toHaveBeenCalledTimes(2);
    expect(ctx.autoplay.suppress.mock.invocationCallOrder[0]).toBeLessThan(ctx.music.stop.mock.invocationCallOrder[0]!);
    expect(ctx.autoplay.suppress.mock.invocationCallOrder[1]).toBeLessThan(ctx.music.clearQueue.mock.invocationCallOrder[0]!);
  });

  it("adding tracks tells autoplay a user added something, and joins with the guild's default volume", async () => {
    const ctx = await makeServer();
    ctx.directory.userChannels.set(`${GUILD}:${USER}`, VC_BOT); // bot idle: this play joins
    ctx.settings.setGuild(GUILD, { defaultVolume: 60 });
    expect((await send(ctx, "POST", `${API}/play`, { query: "lofi" })).statusCode).toBe(200);
    expect(ctx.voice.join).toHaveBeenCalled();
    expect(ctx.music.setVolume).toHaveBeenCalledWith(GUILD, 60);
    expect(ctx.autoplay.userAdded).toHaveBeenCalledWith(GUILD);
  });

  it("does not touch the volume when the bot is already in the channel", async () => {
    const ctx = await makeServer();
    crowd(ctx);
    ctx.settings.setGuild(GUILD, { defaultVolume: 60 });
    await send(ctx, "POST", `${API}/play`, { query: "lofi" });
    expect(ctx.music.setVolume).not.toHaveBeenCalled();
  });
});

describe("DJ restriction on tracks (skip, remove, move, jump)", () => {
  // Queue: current = STRANGER's; upcoming 1 = STRANGER's, 2 = USER's, 3 = autoplay's.
  async function setup(dj = false, over: Partial<QueueSnapshot> = {}) {
    const ctx = await makeServer();
    crowd(ctx);
    restrict(ctx);
    if (dj) ctx.directory.roleIds.set(`${GUILD}:${USER}`, [ROLE_DJ]);
    queue(ctx, over);
    return ctx;
  }
  const denied = (res: { statusCode: number; json(): unknown }) => {
    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual({ error: "dj_required", message: en.djRequired });
  };

  describe("skip (the current track's requester)", () => {
    it("is refused for someone else's track", async () => {
      const ctx = await setup();
      denied(await send(ctx, "POST", `${API}/skip`));
      expect(ctx.music.skip).not.toHaveBeenCalled();
    });

    it.each([USER, "autoplay"])("is allowed for a track requested by %s", async (requestedBy) => {
      const ctx = await setup(false, { current: track("cur", requestedBy) });
      expect((await send(ctx, "POST", `${API}/skip`)).statusCode).toBe(204);
      expect(ctx.music.skip).toHaveBeenCalled();
    });

    it("is always allowed for a DJ, without reading the queue", async () => {
      const ctx = await setup(true);
      expect((await send(ctx, "POST", `${API}/skip`)).statusCode).toBe(204);
      expect(ctx.music.getQueue).not.toHaveBeenCalled();
    });
  });

  describe("remove", () => {
    it("refuses somebody else's track (by position and by track id) and allows own and autoplay's", async () => {
      const ctx = await setup();
      denied(await send(ctx, "POST", `${API}/remove`, { position: 1 }));
      denied(await send(ctx, "POST", `${API}/remove`, { position: 1, trackId: "a" }));
      expect(ctx.music.removeTrack).not.toHaveBeenCalled();
      expect((await send(ctx, "POST", `${API}/remove`, { position: 2 })).statusCode).toBe(204);
      expect((await send(ctx, "POST", `${API}/remove`, { position: 3, trackId: "c" })).statusCode).toBe(204);
      expect(ctx.music.removeTrack.mock.calls.map((c) => c[1])).toEqual([2, 3]);
    });

    it("follows a stale position to the track by id before deciding", async () => {
      const ctx = await setup();
      // The client saw its own track "b" at position 1, but it is at 2 now: allowed, and removes 2.
      expect((await send(ctx, "POST", `${API}/remove`, { position: 1, trackId: "b" })).statusCode).toBe(204);
      expect(ctx.music.removeTrack).toHaveBeenCalledWith(GUILD, 2);
    });

    it("lets a DJ remove anything", async () => {
      const ctx = await setup(true);
      expect((await send(ctx, "POST", `${API}/remove`, { position: 1 })).statusCode).toBe(204);
    });

    it("leaves an out-of-range position to the music server's own error", async () => {
      const ctx = await setup();
      expect((await send(ctx, "POST", `${API}/remove`, { position: 9 })).statusCode).toBe(204);
    });
  });

  describe("move", () => {
    it("moves only own or autoplay tracks for a non-DJ", async () => {
      const ctx = await setup();
      denied(await send(ctx, "POST", `${API}/move`, { from: 1, to: 3 }));
      denied(await send(ctx, "POST", `${API}/move`, { from: 1, to: 2, trackId: "a" }));
      expect(ctx.music.moveTrack).not.toHaveBeenCalled();
      expect((await send(ctx, "POST", `${API}/move`, { from: 2, to: 1, trackId: "b" })).statusCode).toBe(204);
      expect((await send(ctx, "POST", `${API}/move`, { from: 3, to: 1 })).statusCode).toBe(204);
      expect(ctx.music.moveTrack.mock.calls.map((c) => [c[1], c[2]])).toEqual([[2, 1], [3, 1]]);
    });

    it("lets a DJ move anything", async () => {
      const ctx = await setup(true);
      expect((await send(ctx, "POST", `${API}/move`, { from: 1, to: 3 })).statusCode).toBe(204);
    });
  });

  describe("jump (plays a queued track now, ending the current one)", () => {
    it("needs the right to move that track AND to skip the current one", async () => {
      const ctx = await setup(); // current is STRANGER's
      denied(await send(ctx, "POST", `${API}/jump`, { position: 2, trackId: "b" })); // mine, but the current one is not
      denied(await send(ctx, "POST", `${API}/jump`, { position: 1, trackId: "a" }));
      expect(ctx.music.playQueued).not.toHaveBeenCalled();

      queue(ctx, { current: track("cur", USER) });
      expect((await send(ctx, "POST", `${API}/jump`, { position: 2, trackId: "b" })).statusCode).toBe(204);
      expect((await send(ctx, "POST", `${API}/jump`, { position: 3, trackId: "c" })).statusCode).toBe(204);
      denied(await send(ctx, "POST", `${API}/jump`, { position: 1, trackId: "a" })); // current is mine, track is not
      expect(ctx.music.playQueued.mock.calls.map((c) => c[1])).toEqual([2, 3]);
    });

    it("works for a track autoplay requested while autoplay's track is playing", async () => {
      const ctx = await setup(false, { current: track("cur", "autoplay") });
      expect((await send(ctx, "POST", `${API}/jump`, { position: 3, trackId: "c" })).statusCode).toBe(204);
    });

    it("lets a DJ jump to anything", async () => {
      const ctx = await setup(true);
      expect((await send(ctx, "POST", `${API}/jump`, { position: 1, trackId: "a" })).statusCode).toBe(204);
    });
  });

  it("with DJ mode off, nobody is held back", async () => {
    const ctx = await setup();
    ctx.settings.setGuild(GUILD, { djEnabled: false });
    expect((await send(ctx, "POST", `${API}/skip`)).statusCode).toBe(204);
    expect((await send(ctx, "POST", `${API}/remove`, { position: 1 })).statusCode).toBe(204);
    expect((await send(ctx, "POST", `${API}/jump`, { position: 1, trackId: "a" })).statusCode).toBe(204);
  });

  it("the block rules still apply first (a viewer outside voice gets blocked, not dj_required)", async () => {
    const ctx = await setup();
    ctx.directory.userChannels.clear();
    const res = await send(ctx, "POST", `${API}/stop`);
    expect(res.json()).toMatchObject({ error: "blocked", block: "join-voice" });
  });
});

describe("autoplay requesters in the API", () => {
  it("shows the localized Autoplay member for tracks and history", async () => {
    const ctx = await makeServer();
    ctx.db.addHistory({ guildId: GUILD, title: "auto", url: "https://y/auto", durationMs: 1000, thumbnailUrl: "", requestedBy: "autoplay", playedAt: 1 });
    const en_ = (await get(ctx, `${API}/history`)).json();
    expect(en_.items[0].requestedBy).toEqual({ id: "autoplay", name: "Autoplay" });
    const zh_ = (await get(ctx, `${API}/history`, ME, { "accept-language": "zh-TW" })).json();
    expect(zh_.items[0].requestedBy).toEqual({ id: "autoplay", name: zh.autoplayName });
  });
});

// ------------------------------------------------------------------ admin

describe("owner admin endpoints", () => {
  const FULL = { limits: { maxQueue: 500, maxTrackMinutes: 180, maxPlaylistTracks: 100, maxPlaylists: 100, maxPlaylistSize: 1000 }, defaults: { idleLeaveSeconds: 300, defaultVolume: 100 } };

  describe("access control", () => {
    it("is 401 without a session, 403 forbidden for non-owners and for everybody when OWNER_IDS is empty", async () => {
      const ctx = await makeServer();
      expect((await ctx.app.inject({ method: "GET", url: "/api/admin" })).statusCode).toBe(401);
      const res = await get(ctx, "/api/admin");
      expect(res.statusCode).toBe(403);
      expect(res.json()).toEqual({ error: "forbidden", message: en.web.forbidden });
      expect((await send(ctx, "PUT", "/api/admin/settings", { limits: { maxQueue: 5 } })).statusCode).toBe(403);
      expect((await send(ctx, "POST", `/api/admin/guilds/${GUILD}/stop`)).statusCode).toBe(403);
      expect((await send(ctx, "POST", `/api/admin/guilds/${GUILD}/leave`)).statusCode).toBe(403);
      expect(ctx.settings.getInstance()).toEqual(FULL);
      expect(ctx.music.stop).not.toHaveBeenCalled();
      expect(ctx.directory.left).toEqual([]);

      const none = await makeServer({ ownerIds: [] });
      expect((await get(none, "/api/admin", OWNER_COOKIE)).statusCode).toBe(403);
    });

    it("writes need the right origin", async () => {
      const ctx = await makeServer();
      const res = await ctx.app.inject({ method: "POST", url: `/api/admin/guilds/${GUILD}/leave`, headers: { cookie: OWNER_COOKIE, origin: "https://evil.test" } });
      expect(res.statusCode).toBe(403);
      expect(ctx.directory.left).toEqual([]);
    });
  });

  describe("GET /api/admin", () => {
    it("returns info, limits, defaults and every guild the bot is in", async () => {
      const ctx = await makeServer();
      ctx.directory.guilds = [
        { id: GUILD, name: "Lab", iconUrl: "https://cdn.discordapp.com/icons/1/a.png", memberCount: 12 },
        { id: OTHER_GUILD, name: "Other", memberCount: 3 },
      ];
      ctx.directory.botChannels.set(GUILD, VC_BOT);
      queue(ctx, { current: track("cur", USER) });
      const res = await get(ctx, "/api/admin", OWNER_COOKIE);
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({
        info: { botVersion: "1.2.3", musicVersion: "9.9.9", ytdlpVersion: "2099.01.01", spotify: false, commandScope: "guild" },
        ...FULL,
        guilds: [
          { id: GUILD, name: "Lab", iconUrl: "https://cdn.discordapp.com/icons/1/a.png", memberCount: 12, connected: true, nowPlaying: "Song cur" },
          { id: OTHER_GUILD, name: "Other", memberCount: 3, connected: false },
        ],
      });
      expect(ctx.music.getQueue).toHaveBeenCalledTimes(1); // only the connected guild is asked
    });

    it("reports Spotify as on when it is configured, and survives an unreachable music server", async () => {
      const ctx = await makeServer({ spotify: { resolve: async () => ({ kind: "track", title: "", tracks: [], skipped: 0 }) } });
      ctx.music.getInfo.mockRejectedValueOnce(new Error("down"));
      const body = (await get(ctx, "/api/admin", OWNER_COOKIE)).json();
      expect(body.info).toMatchObject({ spotify: true, musicVersion: "", ytdlpVersion: "" });
    });

    it("shows edited values", async () => {
      const ctx = await makeServer();
      ctx.settings.setInstance({ limits: { maxQueue: 77 } });
      expect((await get(ctx, "/api/admin", OWNER_COOKIE)).json().limits.maxQueue).toBe(77);
    });
  });

  describe("PUT /api/admin/settings", () => {
    it("saves a subset, returns both groups, and pushes the limits to the music server", async () => {
      const ctx = await makeServer();
      const res = await send(ctx, "PUT", "/api/admin/settings", { limits: { maxQueue: 120, maxTrackMinutes: 20 }, defaults: { defaultVolume: 55 } }, OWNER_COOKIE);
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ limits: { maxQueue: 120, maxTrackMinutes: 20, maxPlaylistTracks: 100, maxPlaylists: 100, maxPlaylistSize: 1000 }, defaults: { idleLeaveSeconds: 300, defaultVolume: 55 } });
      expect(ctx.music.setLimits).toHaveBeenCalledWith({ maxQueue: 120, maxTrackDurationMs: 1_200_000, maxPlaylistTracks: 100 });
      // The new defaults reach guilds that never chose their own.
      expect(ctx.settings.getGuild(GUILD).defaultVolume).toBe(55);
    });

    it("does not push limits when only defaults changed", async () => {
      const ctx = await makeServer();
      await send(ctx, "PUT", "/api/admin/settings", { defaults: { idleLeaveSeconds: 600 } }, OWNER_COOKIE);
      expect(ctx.music.setLimits).not.toHaveBeenCalled();
    });

    it("still saves when the music server is unreachable", async () => {
      const ctx = await makeServer();
      ctx.music.setLimits.mockRejectedValueOnce(new Error("down"));
      const res = await send(ctx, "PUT", "/api/admin/settings", { limits: { maxQueue: 9 } }, OWNER_COOKIE);
      expect(res.statusCode).toBe(200);
      expect(ctx.settings.getInstance().limits.maxQueue).toBe(9);
    });

    it("rejects invalid input with 400 and changes nothing", async () => {
      const ctx = await makeServer();
      const bad: unknown[] = [
        { limits: { maxQueue: 0 } },
        { limits: { maxQueue: 5001 } },
        { limits: { maxTrackMinutes: 0 } },
        { limits: { maxTrackMinutes: 1441 } },
        { limits: { maxPlaylistTracks: 1001 } },
        { limits: { maxQueue: "10" } },
        { limits: { maxQueue: 10.5 } },
        { limits: { unknown: 1 } },
        { defaults: { idleLeaveSeconds: 59 } },
        { defaults: { idleLeaveSeconds: 3601 } },
        { defaults: { defaultVolume: 151 } },
        { defaults: { defaultVolume: -1 } },
        { extra: {} },
        { limits: { maxQueue: 10 }, defaults: { defaultVolume: 999 } },
      ];
      for (const body of bad) {
        const res = await send(ctx, "PUT", "/api/admin/settings", body, OWNER_COOKIE);
        expect(res.statusCode, JSON.stringify(body)).toBe(400);
        expect(res.json().error).toBe("bad_request");
      }
      expect(ctx.settings.getInstance()).toEqual(FULL);
      expect(ctx.music.setLimits).not.toHaveBeenCalled();
    });
  });

  describe("force stop and leave", () => {
    it("stop: stops playback, drops the saved queue, suppresses autoplay and leaves voice, then 204", async () => {
      const ctx = await makeServer();
      ctx.directory.botChannels.set(GUILD, VC_BOT);
      const res = await send(ctx, "POST", `/api/admin/guilds/${GUILD}/stop`, undefined, OWNER_COOKIE);
      expect(res.statusCode).toBe(204);
      expect(ctx.autoplay.suppress).toHaveBeenCalledWith(GUILD);
      expect(ctx.music.stop).toHaveBeenCalledWith(GUILD);
      expect(ctx.voice.leave).toHaveBeenCalledWith(GUILD);
      expect(ctx.directory.left).toEqual([]); // stop does not leave the server
    });

    it("stop works even when nothing is playing or the stop call fails", async () => {
      const ctx = await makeServer();
      ctx.music.stop.mockRejectedValueOnce(new Error("not connected"));
      const res = await send(ctx, "POST", `/api/admin/guilds/${GUILD}/stop`, undefined, OWNER_COOKIE);
      expect(res.statusCode).toBe(204);
      expect(ctx.voice.leave).toHaveBeenCalled();
    });

    it("leave: stops, leaves voice and then leaves the Discord server", async () => {
      const ctx = await makeServer();
      const res = await send(ctx, "POST", `/api/admin/guilds/${GUILD}/leave`, undefined, OWNER_COOKIE);
      expect(res.statusCode).toBe(204);
      expect(ctx.music.stop).toHaveBeenCalledWith(GUILD);
      expect(ctx.voice.leave).toHaveBeenCalledWith(GUILD);
      expect(ctx.directory.left).toEqual([GUILD]);
    });

    it("works on guilds the owner is not a member of, and 404s on unknown guilds or bad ids", async () => {
      const ctx = await makeServer(); // OWNER is a member of no guild
      expect((await send(ctx, "POST", `/api/admin/guilds/${OTHER_GUILD}/stop`, undefined, OWNER_COOKIE)).statusCode).toBe(204);
      expect((await send(ctx, "POST", "/api/admin/guilds/999999999999999999/stop", undefined, OWNER_COOKIE)).statusCode).toBe(404);
      expect((await send(ctx, "POST", "/api/admin/guilds/999999999999999999/leave", undefined, OWNER_COOKIE)).statusCode).toBe(404);
      expect((await send(ctx, "POST", "/api/admin/guilds/abc/leave", undefined, OWNER_COOKIE)).statusCode).toBe(400);
      expect(ctx.directory.left).toEqual([]);
    });
  });
});
