import { pino } from "pino";
import { afterEach, describe, expect, it, vi } from "vitest";
import { messages } from "../messages.js";
import type { QueueSnapshot } from "../musicClient.js";
import { toWebState } from "./adapter.js";
import { DEV_GUILD, DEV_USER, startFakeBackend } from "./fakeBackend.js";
import { signToken } from "./session.js";
import { GUILD, makeServer, POST_HEADERS, ROLE_DJ, STRANGER, USER, VC_BOT, VC_OTHER } from "./testkit.js";

type Ctx = Awaited<ReturnType<typeof makeServer>>;
const API = `/api/g/${GUILD}`;
const post = (ctx: Ctx, payload?: unknown, extra: Record<string, string> = {}) =>
  ctx.app.inject({ method: "POST", url: `${API}/autoplay`, headers: { ...POST_HEADERS(), ...extra }, payload: payload === undefined ? undefined : JSON.stringify(payload) });

function controller(ctx: Ctx) {
  ctx.directory.userChannels.set(`${GUILD}:${USER}`, VC_BOT);
  ctx.directory.botChannels.set(GUILD, VC_BOT);
  ctx.directory.botHumans.set(GUILD, [USER, STRANGER]);
}

describe("POST /api/g/:id/autoplay", () => {
  it("turns autoplay on, stores it, re-checks at once and pushes a fresh state", async () => {
    const ctx = await makeServer();
    controller(ctx);
    const refresh = vi.spyOn(ctx.hub, "refreshGuild");
    const res = await post(ctx, { enabled: true });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ autoplay: true });
    expect(ctx.settings.getGuild(GUILD).autoplay).toBe(true);
    expect(ctx.autoplay.maybe).toHaveBeenCalledWith(GUILD);
    expect(refresh).toHaveBeenCalledWith(GUILD);
  });

  it("turns it off without a re-check", async () => {
    const ctx = await makeServer();
    controller(ctx);
    ctx.settings.setGuild(GUILD, { autoplay: true });
    const res = await post(ctx, { enabled: false });
    expect(res.json()).toEqual({ autoplay: false });
    expect(ctx.settings.getGuild(GUILD).autoplay).toBe(false);
    expect(ctx.autoplay.maybe).not.toHaveBeenCalled();
  });

  it("stays in sync with the settings endpoint, both ways", async () => {
    const ctx = await makeServer();
    controller(ctx);
    ctx.directory.manage.add(`${GUILD}:${USER}`);
    const refresh = vi.spyOn(ctx.hub, "refreshGuild");
    await post(ctx, { enabled: true });
    expect((await ctx.app.inject({ method: "GET", url: `${API}/settings`, headers: { cookie: POST_HEADERS().cookie } })).json().settings.autoplay).toBe(true);
    refresh.mockClear();
    const put = await ctx.app.inject({ method: "PUT", url: `${API}/settings`, headers: POST_HEADERS(), payload: JSON.stringify({ autoplay: false }) });
    expect(put.statusCode).toBe(200);
    expect(refresh).toHaveBeenCalledWith(GUILD);
    expect(ctx.settings.getGuild(GUILD).autoplay).toBe(false);
  });

  it("is refused for a non-DJ while DJ mode restricts, in the viewer's language", async () => {
    const ctx = await makeServer();
    controller(ctx);
    ctx.settings.setGuild(GUILD, { djEnabled: true, djRoleId: ROLE_DJ });
    const res = await post(ctx, { enabled: true }, { "accept-language": "zh-TW" });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual({ error: "dj_required", message: messages("zh-TW").djRequired });
    expect(ctx.settings.getGuild(GUILD).autoplay).toBe(false);
    expect(ctx.autoplay.maybe).not.toHaveBeenCalled();
    ctx.directory.roleIds.set(`${GUILD}:${USER}`, [ROLE_DJ]);
    expect((await post(ctx, { enabled: true })).statusCode).toBe(200);
  });

  it("is blocked for a member outside the bot's voice channel", async () => {
    const ctx = await makeServer();
    expect((await post(ctx, { enabled: true })).json()).toMatchObject({ error: "blocked", block: "join-voice" });
    ctx.directory.userChannels.set(`${GUILD}:${USER}`, VC_OTHER);
    ctx.directory.botChannels.set(GUILD, VC_BOT);
    const res = await post(ctx, { enabled: true });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ block: "other-channel" });
    expect(ctx.settings.getGuild(GUILD).autoplay).toBe(false);
  });

  it.each([{}, { enabled: "yes" }, { enabled: 1 }, { enabled: null }, { enabled: true, extra: 1 }])("rejects %j with 400", async (body) => {
    const ctx = await makeServer();
    controller(ctx);
    expect((await post(ctx, body)).statusCode).toBe(400);
    expect(ctx.settings.getGuild(GUILD).autoplay).toBe(false);
  });

  it("needs a session and the right origin", async () => {
    const ctx = await makeServer();
    controller(ctx);
    expect((await ctx.app.inject({ method: "POST", url: `${API}/autoplay`, headers: { "content-type": "application/json" }, payload: JSON.stringify({ enabled: true }) })).statusCode).toBeGreaterThanOrEqual(401);
  });
});

describe("autoplay in the player state", () => {
  const idle: QueueSnapshot = { upcoming: [], paused: false, positionMs: 0, loopMode: "LOOP_OFF", volume: 100 };
  const dir = { member: async (_g: string, id: string) => ({ id, name: id }) };

  it("toWebState reflects the setting", async () => {
    expect((await toWebState(GUILD, idle, dir, "en")).autoplay).toBe(false);
    expect((await toWebState(GUILD, idle, dir, "en", null, true)).autoplay).toBe(true);
  });
});

describe("fake backend", () => {
  const started: Awaited<ReturnType<typeof startFakeBackend>>[] = [];
  afterEach(async () => {
    for (const b of started.splice(0)) await b.close();
  });

  it("serves the toggle and reports it in the state", async () => {
    const origin = "http://localhost:5173";
    const b = await startFakeBackend({ port: 0, publicUrl: origin, log: pino({ level: "silent" }), voice: "same" });
    started.push(b);
    const cookie = `dcdj_session=${signToken({ uid: DEV_USER.id, name: DEV_USER.name, exp: Math.floor(Date.now() / 1000) + 3600 }, "fake-backend-session-secret-0123456789abcdef")}`;
    const state = async () => (await b.app.inject({ method: "GET", url: `/api/g/${DEV_GUILD}`, headers: { cookie } })).json().state.autoplay;
    expect(await state()).toBe(false);
    const res = await b.app.inject({ method: "POST", url: `/api/g/${DEV_GUILD}/autoplay`, headers: { cookie, origin, "content-type": "application/json" }, payload: JSON.stringify({ enabled: true }) });
    expect(res.json()).toEqual({ autoplay: true });
    expect(await state()).toBe(true);
  });
});
