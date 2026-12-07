import { pino } from "pino";
import { afterEach, describe, expect, it } from "vitest";
import { DEV_GUILD, DEV_USER, FAKE_AIKO, startFakeBackend } from "./fakeBackend.js";
import { signToken } from "./session.js";

const ORIGIN = "http://localhost:5173";
const OTHER_FAKE_GUILD = "222222222222222222";
const started: Awaited<ReturnType<typeof startFakeBackend>>[] = [];
afterEach(async () => {
  for (const b of started.splice(0)) await b.close();
});

async function backend() {
  const b = await startFakeBackend({ port: 0, publicUrl: ORIGIN, log: pino({ level: "silent" }), voice: "same" });
  started.push(b);
  const cookie = `dcdj_session=${signToken({ uid: DEV_USER.id, name: DEV_USER.name, exp: Math.floor(Date.now() / 1000) + 3600 }, "fake-backend-session-secret-0123456789abcdef")}`;
  const get = (url: string) => b.app.inject({ method: "GET", url, headers: { cookie } });
  const send = (method: "POST" | "PUT", url: string, payload?: unknown) =>
    b.app.inject({ method, url, headers: { cookie, origin: ORIGIN, "content-type": "application/json" }, payload: payload === undefined ? undefined : JSON.stringify(payload) });
  return { b, get, send };
}

describe("fake backend: public playlists and home", () => {
  it("seeds two playlists shared by another member (with a name and avatar) plus one of the Dev User's own", async () => {
    const { get } = await backend();
    const { playlists } = (await get(`/api/g/${DEV_GUILD}/shared-playlists`)).json();
    expect(playlists.map((p: { name: string; mine: boolean }) => [p.name, p.mine])).toEqual([
      ["深夜 Chill", false],
      ["Aiko 的通勤歌單", false],
      ["Lofi 收藏", true],
    ]);
    expect(playlists[0].owner).toEqual({ id: FAKE_AIKO.id, name: FAKE_AIKO.name, avatarUrl: FAKE_AIKO.avatarUrl });
    expect(playlists[2].owner.id).toBe(DEV_USER.id);
    expect(playlists[0]).not.toHaveProperty("sharedGuildIds");
    expect((await get(`/api/g/${OTHER_FAKE_GUILD}/shared-playlists`)).json().playlists).toEqual([]);

    const own = (await get("/api/playlists")).json().playlists;
    expect(own.map((p: { name: string; sharedGuildIds: string[] }) => [p.name, p.sharedGuildIds])).toEqual([["Lofi 收藏", [DEV_GUILD]], ["動漫 OP", []]]);
  });

  it("shows a shared playlist's tracks, copies it, and shares and unshares the Dev User's own", async () => {
    const { get, send } = await backend();
    const [aiko] = (await get(`/api/g/${DEV_GUILD}/shared-playlists`)).json().playlists;
    const detail = (await get(`/api/g/${DEV_GUILD}/shared-playlists/${aiko.id}`)).json();
    expect(detail.tracks.length).toBe(aiko.trackCount);
    expect((await get(`/api/g/${DEV_GUILD}/shared-playlists/99999`)).statusCode).toBe(404);

    const copy = await send("POST", `/api/g/${DEV_GUILD}/shared-playlists/${aiko.id}/copy`);
    expect(copy.statusCode).toBe(201);
    expect(copy.json()).toMatchObject({ name: aiko.name, trackCount: aiko.trackCount, skipped: 0, sharedGuildIds: [] });

    const own = (await get("/api/playlists")).json().playlists.find((p: { name: string }) => p.name === "動漫 OP");
    expect((await send("PUT", `/api/playlists/${own.id}/shares`, { guildIds: [DEV_GUILD, OTHER_FAKE_GUILD] })).statusCode).toBe(200);
    expect((await get(`/api/g/${OTHER_FAKE_GUILD}/shared-playlists`)).json().playlists.map((p: { name: string }) => p.name)).toEqual(["動漫 OP"]);
    expect((await send("PUT", `/api/playlists/${own.id}/shares`, { guildIds: ["333333333333333333"] })).json().error).toBe("bad_guild");
    expect((await send("PUT", `/api/playlists/${own.id}/shares`, { guildIds: [] })).json()).toEqual({ guildIds: [] });
  });

  it("plays a playlist another member shared", async () => {
    const { get, send } = await backend();
    const [aiko] = (await get(`/api/g/${DEV_GUILD}/shared-playlists`)).json().playlists;
    const res = await send("POST", `/api/g/${DEV_GUILD}/playlists/${aiko.id}/play`, {});
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ added: aiko.trackCount, playlistTitle: aiko.name });
  });

  it("answers the home page with shared, mine and a de-duplicated, non-empty recent", async () => {
    const { get } = await backend();
    const res = await get(`/api/g/${DEV_GUILD}/home`);
    expect(res.statusCode).toBe(200);
    const home = res.json();
    expect(home.shared).toHaveLength(3);
    expect(home.mine.map((p: { name: string }) => p.name)).toEqual(["Lofi 收藏", "動漫 OP"]);
    // Five plays were seeded, one song twice.
    expect(home.recent).toHaveLength(4);
    expect(new Set(home.recent.map((r: { url: string }) => r.url)).size).toBe(4);
    expect(home.recent[0]).toMatchObject({ requestedBy: { id: FAKE_AIKO.id, name: FAKE_AIKO.name } });
    expect(home.recent.map((r: { playedAt: string }) => r.playedAt)).toEqual([...home.recent.map((r: { playedAt: string }) => r.playedAt)].sort().reverse());
  });

  it("seeds 3 demo favorites for the Dev User (c7 newest, c4 liked)", async () => {
    const { get } = await backend();
    const fav = (await get("/api/favorites")).json();
    expect(fav.trackCount).toBe(3);
    expect(fav.tracks.map((t: { url: string }) => t.url)).toEqual([
      "https://example.test/c7",
      "https://example.test/c4",
      "https://example.test/c1",
    ]);
    const home = (await get(`/api/g/${DEV_GUILD}/home`)).json();
    expect(home.favorites.map((t: { url: string }) => t.url)).toEqual([
      "https://example.test/c7",
      "https://example.test/c4",
      "https://example.test/c1",
    ]);
  });
});
