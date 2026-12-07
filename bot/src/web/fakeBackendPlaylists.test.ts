import { pino } from "pino";
import { afterEach, describe, expect, it } from "vitest";
import { DEV_GUILD, DEV_USER, startFakeBackend, SimulatedMusic } from "./fakeBackend.js";
import { signToken } from "./session.js";

const ORIGIN = "http://localhost:5173";
const started: Awaited<ReturnType<typeof startFakeBackend>>[] = [];
afterEach(async () => {
  for (const b of started.splice(0)) await b.close();
});

async function backend(opts: { spotify?: boolean; voice?: "same" | "idle" } = {}) {
  const b = await startFakeBackend({ port: 0, publicUrl: ORIGIN, log: pino({ level: "silent" }), voice: opts.voice ?? "same", spotify: opts.spotify });
  started.push(b);
  const cookie = `dcdj_session=${signToken({ uid: DEV_USER.id, name: DEV_USER.name, exp: Math.floor(Date.now() / 1000) + 3600 }, "fake-backend-session-secret-0123456789abcdef")}`;
  const get = (url: string) => b.app.inject({ method: "GET", url, headers: { cookie } });
  const send = (method: "POST" | "PATCH" | "DELETE", url: string, payload?: unknown) =>
    b.app.inject({ method, url, headers: { cookie, origin: ORIGIN, "content-type": "application/json" }, payload: payload === undefined ? undefined : JSON.stringify(payload) });
  return { b, get, send };
}

describe("fake backend: playlists", () => {
  it("seeds two demo playlists for the Dev User, the newest first", async () => {
    const { get } = await backend();
    const list = (await get("/api/playlists")).json();
    expect(list.limits).toEqual({ maxPlaylists: 100, maxPlaylistSize: 1000 });
    expect(list.playlists.map((p: { name: string; trackCount: number }) => [p.name, p.trackCount])).toEqual([
      ["Lofi 收藏", 6],
      ["動漫 OP", 4],
    ]);
    expect(list.playlists[0].covers.length).toBeGreaterThan(0);
    expect(list.playlists[0].covers.length).toBeLessThanOrEqual(4);
    const detail = (await get(`/api/playlists/${list.playlists[0].id}`)).json();
    expect(detail.tracks).toHaveLength(6);
    expect(detail.tracks[0].url).toBe("https://example.test/c4");
  });

  it("imports any url: a playlist url gives 8 songs and the source title, other urls one song, 'nothing' finds nothing", async () => {
    const { send, get } = await backend();
    const pl = await send("POST", "/api/playlists/import", { url: "https://www.youtube.com/playlist?list=PLfake" });
    expect(pl.statusCode).toBe(201);
    expect(pl.json()).toMatchObject({ added: 8, skipped: 0, duplicates: 0, playlist: { name: "Fake Playlist 假歌單", trackCount: 8 } });
    expect((await send("POST", "/api/playlists/import", { url: "https://soundcloud.com/a/sets/b?skip=1" })).json()).toMatchObject({ added: 8, skipped: 2 });
    const one = await send("POST", "/api/playlists/import", { url: "https://www.youtube.com/watch?v=abc", name: "Single" });
    expect(one.json()).toMatchObject({ added: 1, playlist: { name: "Single", trackCount: 1 } });
    const none = await send("POST", "/api/playlists/import", { url: "https://example.test/nothing" });
    expect(none.statusCode).toBe(422);
    expect(none.json().error).toBe("nothing_found");
    expect((await get("/api/playlists")).json().playlists).toHaveLength(5);
  });

  it("honors the Spotify flag: Spotify albums import when on, spotify_disabled when off", async () => {
    const on = await backend();
    const album = await on.send("POST", "/api/playlists/import", { url: "https://open.spotify.com/album/4aawyAB9vmqN3uQ7FjRGTy" });
    expect(album.statusCode).toBe(201);
    expect(album.json()).toMatchObject({ added: 6, playlist: { name: "Fake Album", trackCount: 6 } });
    const tracks = (await on.get(`/api/playlists/${album.json().playlist.id}`)).json().tracks;
    expect(tracks[0].url).toMatch(/^https:\/\/open\.spotify\.com\/track\//);

    const off = await backend({ spotify: false });
    const res = await off.send("POST", "/api/playlists/import", { url: "https://open.spotify.com/album/4aawyAB9vmqN3uQ7FjRGTy" });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe("spotify_disabled");
  });

  it("edits, reorders, adds from a url and removes", async () => {
    const { get, send } = await backend();
    const [first] = (await get("/api/playlists")).json().playlists;
    expect((await send("PATCH", `/api/playlists/${first.id}`, { name: "Renamed" })).json().name).toBe("Renamed");
    const tracks = (await get(`/api/playlists/${first.id}`)).json().tracks;
    expect((await send("POST", `/api/playlists/${first.id}/move`, { trackId: tracks[5].id, to: 1 })).statusCode).toBe(204);
    expect((await get(`/api/playlists/${first.id}`)).json().tracks[0].id).toBe(tracks[5].id);
    const added = await send("POST", `/api/playlists/${first.id}/tracks`, { url: "https://www.youtube.com/watch?v=zzz" });
    expect(added.json()).toMatchObject({ added: 1, playlist: { trackCount: 7 } });
    expect((await send("DELETE", `/api/playlists/${first.id}/tracks/${tracks[0].id}`)).statusCode).toBe(204);
    expect((await get(`/api/playlists/${first.id}`)).json().tracks).toHaveLength(6);
    expect((await send("DELETE", `/api/playlists/${first.id}`)).statusCode).toBe(204);
  });

  it("plays a playlist into the simulated queue, and saves the queue as a playlist", async () => {
    const { get, send } = await backend();
    const [first] = (await get("/api/playlists")).json().playlists;
    const res = await send("POST", `/api/g/${DEV_GUILD}/playlists/${first.id}/play`, { shuffle: true });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ added: 6, playlistTitle: "Lofi 收藏", position: 0 });
    const state = (await get(`/api/g/${DEV_GUILD}`)).json().state;
    expect(state.current.requestedBy.id).toBe(DEV_USER.id);
    expect(state.queue).toHaveLength(5);

    const saved = await send("POST", `/api/g/${DEV_GUILD}/playlists/from-queue`, { name: "Queue" });
    expect(saved.statusCode).toBe(201);
    expect(saved.json()).toMatchObject({ name: "Queue", trackCount: 6 });
  });

  it("answers 409 queue_empty for from-queue on an idle guild", async () => {
    const { send } = await backend();
    const res = await send("POST", `/api/g/${DEV_GUILD}/playlists/from-queue`, { name: "Queue" });
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toBe("queue_empty");
  });
});

describe("SimulatedMusic.resolve", () => {
  it("honors the limit and rejects non-urls", async () => {
    const music = new SimulatedMusic();
    expect((await music.resolve("https://y/x?list=1", 3)).tracks).toHaveLength(3);
    await expect(music.resolve("keywords")).rejects.toMatchObject({ code: 3 });
    expect((await music.resolve("https://example.test/c2")).tracks[0]).toMatchObject({ url: "https://example.test/c2", id: "", requestedBy: "" });
  });
});
