import { pino } from "pino";
import { afterEach, describe, expect, it } from "vitest";
import { DEV_GUILD, DEV_USER, startFakeBackend, SimulatedMusic } from "./fakeBackend.js";
import { signToken } from "./session.js";

const ORIGIN = "http://localhost:5173";
const started: Awaited<ReturnType<typeof startFakeBackend>>[] = [];
afterEach(async () => {
  for (const b of started.splice(0)) await b.close();
});

async function backend(opts: { owner?: boolean; voice?: "same" | "idle" } = {}) {
  const b = await startFakeBackend({ port: 0, publicUrl: ORIGIN, log: pino({ level: "silent" }), voice: opts.voice ?? "same", owner: opts.owner });
  started.push(b);
  const cookie = `dcdj_session=${signToken({ uid: DEV_USER.id, name: DEV_USER.name, exp: Math.floor(Date.now() / 1000) + 3600 }, "fake-backend-session-secret-0123456789abcdef")}`;
  const get = (url: string) => b.app.inject({ method: "GET", url, headers: { cookie } });
  const send = (method: "POST" | "PUT", url: string, payload?: unknown) =>
    b.app.inject({ method, url, headers: { cookie, origin: ORIGIN, "content-type": "application/json" }, payload: payload === undefined ? undefined : JSON.stringify(payload) });
  return { b, get, send };
}

describe("fake backend: M9 support", () => {
  it("the Dev User is an owner by default, and can be made an ordinary user", async () => {
    const { get } = await backend();
    expect((await get("/api/me")).json()).toMatchObject({ owner: true, prefs: { theme: "system", locale: "system", upNextOpen: false, fxStyle: "classic", fxIntensity: 80, fxSpeed: 100 } });
    const plain = await backend({ owner: false });
    expect((await plain.get("/api/me")).json().owner).toBe(false);
    expect((await plain.get("/api/admin")).statusCode).toBe(403);
  });

  it("serves the admin page data, edits and force actions", async () => {
    const { get, send } = await backend();
    const admin = (await get("/api/admin")).json();
    expect(admin.info).toMatchObject({ botVersion: "0.0.0-fake", musicVersion: "0.0.0-fake", spotify: true, commandScope: "guild" });
    expect(admin.guilds.map((g: { id: string }) => g.id)).toContain(DEV_GUILD);
    expect(admin.guilds[0]).toMatchObject({ memberCount: 12 });

    const saved = await send("PUT", "/api/admin/settings", { limits: { maxQueue: 50 } });
    expect(saved.json().limits.maxQueue).toBe(50);
    expect((await send("PUT", "/api/admin/settings", { limits: { maxQueue: 0 } })).statusCode).toBe(400);

    expect((await send("POST", `/api/admin/guilds/${DEV_GUILD}/stop`)).statusCode).toBe(204);
    expect((await send("POST", "/api/admin/guilds/222222222222222222/leave")).statusCode).toBe(204);
    expect((await get("/api/admin")).json().guilds.map((g: { id: string }) => g.id)).toEqual([DEV_GUILD]);
  });

  it("serves guild settings with roles, editable by the Dev User, and the prefs round trip", async () => {
    const { get, send } = await backend();
    const s = (await get(`/api/g/${DEV_GUILD}/settings`)).json();
    expect(s.canEdit).toBe(true);
    expect(s.roles.length).toBeGreaterThan(1);
    const res = await send("PUT", `/api/g/${DEV_GUILD}/settings`, { djEnabled: true, djRoleId: s.roles[0].id, loudnorm: true });
    expect(res.json().settings).toMatchObject({ djEnabled: true, djRoleId: s.roles[0].id, loudnorm: true });
    expect((await send("PUT", "/api/me/prefs", { theme: "dark" })).statusCode).toBe(204);
    expect((await get("/api/me")).json().prefs.theme).toBe("dark");
  });

  it("/dev/perms switches the Dev User between DJ and non-DJ live", async () => {
    const { b, get, send } = await backend();
    const roles = (await get(`/api/g/${DEV_GUILD}/settings`)).json().roles;
    await send("PUT", `/api/g/${DEV_GUILD}/settings`, { djEnabled: true, djRoleId: roles[0].id });
    await send("POST", `/api/g/${DEV_GUILD}/play`, { query: "祈りの唄" });

    expect((await get(`/api/g/${DEV_GUILD}`)).json().dj).toBe(true); // alone in the channel
    await b.app.inject({ method: "GET", url: "/dev/perms?manage=0&role=0&others=2" });
    expect((await get(`/api/g/${DEV_GUILD}`)).json().dj).toBe(false);
    const refused = await send("POST", `/api/g/${DEV_GUILD}/stop`);
    expect(refused.statusCode).toBe(403);
    expect(refused.json().error).toBe("dj_required");
    await b.app.inject({ method: "GET", url: "/dev/perms?role=1" });
    expect((await get(`/api/g/${DEV_GUILD}`)).json().dj).toBe(true);
    expect((await send("POST", `/api/g/${DEV_GUILD}/stop`)).statusCode).toBe(204);
  });

  it("autoplay queues a related track as the Autoplay member, and stop suppresses it", async () => {
    const { b, get, send } = await backend();
    await send("PUT", `/api/g/${DEV_GUILD}/settings`, { autoplay: true });
    await send("POST", `/api/g/${DEV_GUILD}/play`, { query: "祈りの唄" });
    await new Promise((r) => setTimeout(r, 50));
    const queue = (await b.music.getQueue(DEV_GUILD)).upcoming;
    expect(queue).toHaveLength(1);
    expect(queue[0]!.requestedBy).toBe("autoplay");
    expect((await get(`/api/g/${DEV_GUILD}`)).json().state.queue[0].requestedBy).toEqual({ id: "autoplay", name: "自動播放" });

    await send("POST", `/api/g/${DEV_GUILD}/stop`);
    await new Promise((r) => setTimeout(r, 50));
    expect((await b.music.getQueue(DEV_GUILD)).upcoming).toHaveLength(0);
    expect((await b.music.getQueue(DEV_GUILD)).current).toBeUndefined();
  });

  it("the simulated music server keeps limits and loudnorm like the real one and answers Related", async () => {
    const music = new SimulatedMusic();
    await music.setLimits({ maxQueue: 5, maxTrackDurationMs: 60_000, maxPlaylistTracks: 3 });
    await music.setGuildOptions("g", true);
    expect((await music.getInfo()).limits).toEqual({ maxQueue: 5, maxTrackDurationMs: 60_000, maxPlaylistTracks: 3 });
    expect(music.loudnorm.get("g")).toBe(true);
    const [first] = await music.search("lofi");
    const related = await music.related(first!.url, 3);
    expect(related).toHaveLength(3);
    expect(related.map((r) => r.url)).not.toContain(first!.url);
    expect(await music.related("https://unknown.test/x")).toEqual([]);
  });
});
