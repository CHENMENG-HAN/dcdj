import { describe, expect, it, vi } from "vitest";
import { status } from "@grpc/grpc-js";
import { messages } from "../messages.js";
import type { QueueSnapshot, TrackInfo } from "../musicClient.js";
import { SpotifyError, type SpotifyClient } from "../spotify.js";
import { GUILD, grpcError, makeServer, OTHER_GUILD, OWNER, POST_HEADERS, PUBLIC_URL, ROLE_DJ, sessionCookie, STRANGER, USER, VC_BOT } from "./testkit.js";

type Ctx = Awaited<ReturnType<typeof makeServer>>;
const en = messages("en");
const zh = messages("zh-TW");

const send = (ctx: Ctx, method: "GET" | "POST" | "PATCH" | "DELETE" | "PUT", url: string, payload?: unknown, over: { cookie?: string; lang?: string } = {}) =>
  ctx.app.inject({
    method,
    url,
    headers: { ...(method === "GET" ? { cookie: over.cookie ?? sessionCookie() } : POST_HEADERS(over.cookie)), ...(over.lang ? { "accept-language": over.lang } : {}) },
    payload: payload === undefined ? undefined : JSON.stringify(payload),
  });

const strangerCookie = () => sessionCookie({ uid: STRANGER });
const input = (n: number, over: Record<string, unknown> = {}) => ({ title: `Song ${n}`, url: `https://y/${n}`, durationMs: 1000 * n, thumbnailUrl: n % 2 ? `https://i.ytimg.com/vi/${n}/mqdefault.jpg` : "", ...over });
const inputs = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => input(from + i));

async function createPlaylist(ctx: Ctx, name = "Mix", cookie?: string) {
  const res = await send(ctx, "POST", "/api/playlists", { name }, { cookie });
  expect(res.statusCode).toBe(201);
  return res.json() as { id: string; name: string };
}
async function filled(ctx: Ctx, n = 3, name = "Mix", cookie?: string) {
  const p = await createPlaylist(ctx, name, cookie);
  const res = await send(ctx, "POST", `/api/playlists/${p.id}/tracks`, { tracks: inputs(1, n) }, { cookie });
  expect(res.statusCode).toBe(200);
  return p;
}
const detail = async (ctx: Ctx, id: string, cookie?: string) => (await send(ctx, "GET", `/api/playlists/${id}`, undefined, { cookie })).json();

function controller(ctx: Ctx, uid = USER) {
  ctx.directory.members.get(GUILD)!.add(uid);
  ctx.directory.userChannels.set(`${GUILD}:${uid}`, VC_BOT);
  ctx.directory.botChannels.set(GUILD, VC_BOT);
}
const play = (ctx: Ctx, id: string, payload?: unknown, cookie?: string) => send(ctx, "POST", `/api/g/${GUILD}/playlists/${id}/play`, payload ?? {}, { cookie });

describe("playlist API: auth", () => {
  it("needs a session on every route, and an origin on every change", async () => {
    const ctx = await makeServer();
    const p = await createPlaylist(ctx);
    const none = { cookie: "" };
    for (const [method, url, body] of [
      ["GET", "/api/playlists", undefined],
      ["POST", "/api/playlists", { name: "x" }],
      ["POST", "/api/playlists/import", { url: "https://y/list" }],
      ["GET", `/api/playlists/${p.id}`, undefined],
      ["PATCH", `/api/playlists/${p.id}`, { name: "x" }],
      ["DELETE", `/api/playlists/${p.id}`, undefined],
      ["POST", `/api/playlists/${p.id}/duplicate`, undefined],
      ["POST", `/api/playlists/${p.id}/tracks`, { url: "https://y/list" }],
      ["DELETE", `/api/playlists/${p.id}/tracks/1`, undefined],
      ["POST", `/api/playlists/${p.id}/move`, { trackId: "1", to: 1 }],
      ["POST", `/api/g/${GUILD}/playlists/from-queue`, { name: "x" }],
      ["POST", `/api/g/${GUILD}/playlists/${p.id}/play`, {}],
    ] as const) {
      const res = await ctx.app.inject({ method, url, headers: { ...(method === "GET" ? {} : { origin: PUBLIC_URL, "content-type": "application/json" }), ...none }, payload: body === undefined ? undefined : JSON.stringify(body) });
      expect(res.statusCode, `${method} ${url}`).toBe(401);
    }
    const noOrigin = await ctx.app.inject({ method: "POST", url: "/api/playlists", headers: { cookie: sessionCookie(), "content-type": "application/json" }, payload: JSON.stringify({ name: "x" }) });
    expect(noOrigin.statusCode).toBe(403);
  });

  it("answers 404 not_found for somebody else's playlist, on every route", async () => {
    const ctx = await makeServer();
    const p = await filled(ctx);
    const trackId = (await detail(ctx, p.id)).tracks[0].id;
    controller(ctx, STRANGER);
    const as = { cookie: strangerCookie() };
    const attempts: [Parameters<typeof send>[1], string, unknown?][] = [
      ["GET", `/api/playlists/${p.id}`],
      ["PATCH", `/api/playlists/${p.id}`, { name: "x" }],
      ["DELETE", `/api/playlists/${p.id}`],
      ["POST", `/api/playlists/${p.id}/duplicate`],
      ["POST", `/api/playlists/${p.id}/tracks`, { tracks: [input(9)] }],
      ["DELETE", `/api/playlists/${p.id}/tracks/${trackId}`],
      ["POST", `/api/playlists/${p.id}/move`, { trackId, to: 1 }],
      ["POST", `/api/g/${GUILD}/playlists/${p.id}/play`, {}],
    ];
    for (const [method, url, body] of attempts) {
      const res = await send(ctx, method, url, body, as);
      expect(res.statusCode, `${method} ${url}`).toBe(404);
      expect(res.json()).toMatchObject({ error: "not_found", message: en.playlistNotFound });
    }
    expect((await send(ctx, "GET", "/api/playlists", undefined, as)).json().playlists).toEqual([]);
    expect((await detail(ctx, p.id)).tracks).toHaveLength(3); // untouched
    expect((await send(ctx, "GET", "/api/playlists/999999")).statusCode).toBe(404);
  });
});

describe("playlist API: CRUD", () => {
  it("creates, lists (newest update first, with limits) and reads one", async () => {
    const ctx = await makeServer();
    const a = await createPlaylist(ctx, "  Alpha  ");
    expect(a.name).toBe("Alpha"); // trimmed
    const created = (await send(ctx, "POST", "/api/playlists", { name: "Beta", description: "  about  " })).json();
    expect(created).toMatchObject({ name: "Beta", description: "about", trackCount: 0, durationMs: 0, covers: [] });
    expect(created.id).toMatch(/^\d+$/);
    expect(new Date(created.createdAt).toISOString()).toBe(created.createdAt);

    await send(ctx, "POST", `/api/playlists/${a.id}/tracks`, { tracks: inputs(1, 5) });
    const list = (await send(ctx, "GET", "/api/playlists")).json();
    expect(list.limits).toEqual({ maxPlaylists: 100, maxPlaylistSize: 1000 });
    expect(list.playlists.map((p: { name: string }) => p.name)).toEqual(["Alpha", "Beta"]);
    expect(list.playlists[0]).toMatchObject({ trackCount: 5, durationMs: 15_000, covers: [input(1).thumbnailUrl, input(3).thumbnailUrl] });

    const one = await detail(ctx, a.id);
    expect(one).toMatchObject({ id: a.id, name: "Alpha", trackCount: 5 });
    expect(one.tracks.map((t: { title: string }) => t.title)).toEqual(["Song 1", "Song 2", "Song 3", "Song 4", "Song 5"]);
    expect(one.tracks[0]).toEqual({ id: expect.stringMatching(/^\d+$/), title: "Song 1", url: "https://y/1", durationMs: 1000, thumbnailUrl: input(1).thumbnailUrl, addedAt: expect.any(String) });
  });

  it("validates names and descriptions", async () => {
    const ctx = await makeServer();
    for (const body of [{}, { name: "" }, { name: "   " }, { name: "x".repeat(101) }, { name: "ok", description: "d".repeat(501) }, { name: "ok", extra: 1 }, { name: 5 }]) {
      expect((await send(ctx, "POST", "/api/playlists", body)).statusCode, JSON.stringify(body)).toBe(400);
    }
    expect((await send(ctx, "POST", "/api/playlists", { name: "x".repeat(100), description: "d".repeat(500) })).statusCode).toBe(201);
    // duplicates are fine
    expect((await send(ctx, "POST", "/api/playlists", { name: "x".repeat(100) })).statusCode).toBe(201);
    const p = await createPlaylist(ctx);
    expect((await send(ctx, "PATCH", `/api/playlists/${p.id}`, { name: " " })).statusCode).toBe(400);
    expect((await send(ctx, "PATCH", `/api/playlists/${p.id}`, { description: "d".repeat(501) })).statusCode).toBe(400);
    expect((await send(ctx, "GET", "/api/playlists/abc")).statusCode).toBe(400);
  });

  it("409 playlist_limit when the owner has too many, in both languages", async () => {
    const ctx = await makeServer();
    ctx.settings.setInstance({ limits: { maxPlaylists: 2 } });
    await createPlaylist(ctx);
    const second = await createPlaylist(ctx);
    const res = await send(ctx, "POST", "/api/playlists", { name: "third" });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: "playlist_limit", message: en.web.playlistLimit });
    expect((await send(ctx, "POST", "/api/playlists", { name: "third" }, { lang: "zh-TW" })).json().message).toBe(zh.web.playlistLimit);
    expect((await send(ctx, "POST", `/api/playlists/${second.id}/duplicate`)).json().error).toBe("playlist_limit");
    expect((await send(ctx, "POST", "/api/playlists/import", { url: "https://y/list" })).json().error).toBe("playlist_limit");
    expect(ctx.music.resolve).not.toHaveBeenCalled(); // nothing was fetched for nothing
    // another user is not affected
    expect((await send(ctx, "POST", "/api/playlists", { name: "mine" }, { cookie: strangerCookie() })).statusCode).toBe(201);
  });

  it("renames and edits, answering the new summary; an empty patch changes nothing", async () => {
    const ctx = await makeServer();
    const p = await createPlaylist(ctx, "Old");
    const before = await detail(ctx, p.id);
    const same = (await send(ctx, "PATCH", `/api/playlists/${p.id}`, {})).json();
    expect(same.updatedAt).toBe(before.updatedAt);
    const res = await send(ctx, "PATCH", `/api/playlists/${p.id}`, { name: " New ", description: "About" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ id: p.id, name: "New", description: "About" });
    expect(res.json().updatedAt > before.updatedAt).toBe(true);
    expect((await send(ctx, "PATCH", `/api/playlists/${p.id}`, { description: "" })).json()).toMatchObject({ name: "New", description: "" });
  });

  it("deletes with 204 and then 404", async () => {
    const ctx = await makeServer();
    const p = await filled(ctx);
    expect((await send(ctx, "DELETE", `/api/playlists/${p.id}`)).statusCode).toBe(204);
    expect((await send(ctx, "DELETE", `/api/playlists/${p.id}`)).statusCode).toBe(404);
    expect((await send(ctx, "GET", "/api/playlists")).json().playlists).toEqual([]);
  });

  it("duplicates as 'Name (copy)' / 'Name(複本)', truncating a long name to 100 characters", async () => {
    const ctx = await makeServer();
    const p = await filled(ctx, 3, "Road trip");
    const copy = await send(ctx, "POST", `/api/playlists/${p.id}/duplicate`);
    expect(copy.statusCode).toBe(201);
    expect(copy.json()).toMatchObject({ name: "Road trip (copy)", trackCount: 3 });
    expect((await send(ctx, "POST", `/api/playlists/${p.id}/duplicate`, undefined, { lang: "zh-TW" })).json().name).toBe("Road trip(複本)");

    const long = await createPlaylist(ctx, "あ".repeat(100));
    const cut = (await send(ctx, "POST", `/api/playlists/${long.id}/duplicate`)).json();
    expect([...cut.name]).toHaveLength(100);
    expect(cut.name.endsWith(" (copy)")).toBe(true);
    expect(cut.name.startsWith("あ".repeat(93))).toBe(true);
    expect((await detail(ctx, copy.json().id)).tracks.map((t: { url: string }) => t.url)).toEqual(["https://y/1", "https://y/2", "https://y/3"]);
  });
});

describe("playlist API: tracks", () => {
  it("adds in order with added/skipped/duplicates and the new summary", async () => {
    const ctx = await makeServer();
    const p = await createPlaylist(ctx);
    const first = await send(ctx, "POST", `/api/playlists/${p.id}/tracks`, { tracks: [input(1), input(2), input(1)] });
    expect(first.statusCode).toBe(200);
    expect(first.json()).toMatchObject({ added: 2, skipped: 0, duplicates: 1, playlist: { id: p.id, trackCount: 2, durationMs: 3000 } });
    const again = await send(ctx, "POST", `/api/playlists/${p.id}/tracks`, { tracks: [input(2)] });
    expect(again.statusCode).toBe(200);
    expect(again.json()).toMatchObject({ added: 0, skipped: 0, duplicates: 1 });
    expect((await detail(ctx, p.id)).tracks).toHaveLength(2);
  });

  it("stores the Spotify searchQuery and passes it on when playing", async () => {
    const ctx = await makeServer();
    controller(ctx);
    const p = await createPlaylist(ctx);
    await send(ctx, "POST", `/api/playlists/${p.id}/tracks`, { tracks: [input(1, { url: "https://open.spotify.com/track/abc123def456", searchQuery: "Artist Song" })] });
    await play(ctx, p.id);
    const tracks = ctx.music.enqueueTracks.mock.calls[0]![1] as TrackInfo[];
    expect(tracks[0]).toMatchObject({ url: "https://open.spotify.com/track/abc123def456", searchQuery: "Artist Song", requestedBy: USER, id: "" });
  });

  it("validates track inputs: http(s) url, lengths, integer non-negative duration, 1-100 tracks", async () => {
    const ctx = await makeServer();
    const p = await createPlaylist(ctx);
    const url = `/api/playlists/${p.id}/tracks`;
    const bad: unknown[] = [
      {},
      { tracks: [] },
      { tracks: inputs(1, 101) },
      { tracks: [input(1, { url: "javascript:alert(1)" })] },
      { tracks: [input(1, { url: "ftp://y/1" })] },
      { tracks: [input(1, { url: `https://y/${"a".repeat(2000)}` })] },
      { tracks: [input(1, { title: "" })] },
      { tracks: [input(1, { title: "t".repeat(301) })] },
      { tracks: [input(1, { durationMs: -1 })] },
      { tracks: [input(1, { durationMs: 1.5 })] },
      { tracks: [input(1, { durationMs: "10" })] },
      { tracks: [input(1, { thumbnailUrl: "javascript:x" })] },
      { tracks: [input(1, { searchQuery: "q".repeat(301) })] },
      { tracks: [input(1, { extra: true })] },
      { tracks: [input(1)], url: "https://y/list" },
      { url: "ftp://y/list" },
      { url: "not a url" },
    ];
    for (const body of bad) expect((await send(ctx, "POST", url, body)).statusCode, JSON.stringify(body).slice(0, 80)).toBe(400);
    expect((await send(ctx, "POST", url, { tracks: inputs(1, 100) })).json().added).toBe(100); // a full batch fits the body limit
    expect((await send(ctx, "POST", url, { tracks: [input(200, { durationMs: 0, thumbnailUrl: "" })] })).json().added).toBe(1);
  });

  it("adds up to the capacity, skips the rest, and 409 playlist_full when nothing fits", async () => {
    const ctx = await makeServer();
    ctx.settings.setInstance({ limits: { maxPlaylistSize: 4 } });
    const p = await createPlaylist(ctx);
    const part = await send(ctx, "POST", `/api/playlists/${p.id}/tracks`, { tracks: inputs(1, 6) });
    expect(part.statusCode).toBe(200);
    expect(part.json()).toMatchObject({ added: 4, skipped: 2, duplicates: 0, playlist: { trackCount: 4 } });
    const full = await send(ctx, "POST", `/api/playlists/${p.id}/tracks`, { tracks: [input(9)] });
    expect(full.statusCode).toBe(409);
    expect(full.json()).toEqual({ error: "playlist_full", message: en.web.playlistFull });
    expect((await send(ctx, "POST", `/api/playlists/${p.id}/tracks`, { tracks: [input(9)] }, { lang: "zh-TW" })).json().message).toBe(zh.web.playlistFull);
    // a duplicate in a full playlist is still just a duplicate
    expect((await send(ctx, "POST", `/api/playlists/${p.id}/tracks`, { tracks: [input(1)] })).json()).toMatchObject({ added: 0, skipped: 0, duplicates: 1 });
    // a url is refused before anything is fetched
    expect((await send(ctx, "POST", `/api/playlists/${p.id}/tracks`, { url: "https://y/list" })).statusCode).toBe(409);
    expect(ctx.music.resolve).not.toHaveBeenCalled();
  });

  it("removes a track (204) and renumbers; 404 when it is already gone", async () => {
    const ctx = await makeServer();
    const p = await filled(ctx, 3);
    const [a, b, c] = (await detail(ctx, p.id)).tracks.map((t: { id: string }) => t.id);
    expect((await send(ctx, "DELETE", `/api/playlists/${p.id}/tracks/${b}`)).statusCode).toBe(204);
    expect((await detail(ctx, p.id)).tracks.map((t: { id: string }) => t.id)).toEqual([a, c]);
    const gone = await send(ctx, "DELETE", `/api/playlists/${p.id}/tracks/${b}`);
    expect(gone.statusCode).toBe(404);
    expect(gone.json().error).toBe("not_found");
    // a track of another playlist is not found here either
    const other = await filled(ctx, 1, "Other");
    const foreign = (await detail(ctx, other.id)).tracks[0].id;
    expect((await send(ctx, "DELETE", `/api/playlists/${p.id}/tracks/${foreign}`)).statusCode).toBe(404);
    expect((await detail(ctx, other.id)).tracks).toHaveLength(1);
  });

  it("moves to a 1-based position (clamped); 404 when the track is gone; bumps updatedAt", async () => {
    const ctx = await makeServer();
    const p = await filled(ctx, 4);
    const ids = async () => (await detail(ctx, p.id)).tracks.map((t: { id: string }) => t.id) as string[];
    const [a, b, c, d] = await ids();
    const before = (await detail(ctx, p.id)).updatedAt;
    expect((await send(ctx, "POST", `/api/playlists/${p.id}/move`, { trackId: d, to: 1 })).statusCode).toBe(204);
    expect(await ids()).toEqual([d, a, b, c]);
    expect((await send(ctx, "POST", `/api/playlists/${p.id}/move`, { trackId: d, to: 99 })).statusCode).toBe(204);
    expect(await ids()).toEqual([a, b, c, d]);
    expect((await send(ctx, "POST", `/api/playlists/${p.id}/move`, { trackId: a, to: 3 })).statusCode).toBe(204);
    expect(await ids()).toEqual([b, c, a, d]);
    expect((await detail(ctx, p.id)).updatedAt > before).toBe(true);
    expect((await send(ctx, "POST", `/api/playlists/${p.id}/move`, { trackId: "999999", to: 1 })).statusCode).toBe(404);
    expect((await send(ctx, "POST", `/api/playlists/${p.id}/move`, { trackId: a, to: 0 })).statusCode).toBe(400);
    expect((await send(ctx, "POST", `/api/playlists/${p.id}/move`, { trackId: a })).statusCode).toBe(400);
  });
});

describe("playlist API: import and add from a url", () => {
  const yt = (n: number): TrackInfo => ({ id: "", title: `YT ${n}`, url: `https://www.youtube.com/watch?v=${n}`, durationMs: 60_000 * n, requestedBy: "", thumbnailUrl: `https://i.ytimg.com/vi/${n}/mq.jpg` });

  it("imports a YouTube playlist through Resolve, named after the source, with the remaining capacity as the limit", async () => {
    const ctx = await makeServer();
    ctx.music.resolve.mockResolvedValueOnce({ tracks: [yt(1), yt(2), yt(2), yt(3)], playlistTitle: "Chill Mix", skipped: 2 });
    const res = await send(ctx, "POST", "/api/playlists/import", { url: "https://www.youtube.com/playlist?list=PL1" });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ added: 3, skipped: 2, duplicates: 1, playlist: { name: "Chill Mix", trackCount: 3 } });
    expect(ctx.music.resolve).toHaveBeenCalledWith("https://www.youtube.com/playlist?list=PL1", 1000);
    const tracks = (await detail(ctx, res.json().playlist.id)).tracks;
    expect(tracks.map((t: { title: string }) => t.title)).toEqual(["YT 1", "YT 2", "YT 3"]);
    expect(tracks[0].url).toBe(yt(1).url);
  });

  it("uses the given name, the single video's title, or 'Imported playlist' as the name", async () => {
    const ctx = await makeServer();
    ctx.music.resolve.mockResolvedValueOnce({ tracks: [yt(1), yt(2)], playlistTitle: "Chill Mix", skipped: 0 });
    expect((await send(ctx, "POST", "/api/playlists/import", { url: "https://y/list", name: "  Mine  " })).json().playlist.name).toBe("Mine");
    ctx.music.resolve.mockResolvedValueOnce({ tracks: [yt(7)], playlistTitle: "", skipped: 0 });
    expect((await send(ctx, "POST", "/api/playlists/import", { url: "https://y/v" })).json().playlist.name).toBe("YT 7");
    ctx.music.resolve.mockResolvedValueOnce({ tracks: [yt(1), yt(2)], playlistTitle: "", skipped: 0 });
    expect((await send(ctx, "POST", "/api/playlists/import", { url: "https://y/x" })).json().playlist.name).toBe("Imported playlist");
    ctx.music.resolve.mockResolvedValueOnce({ tracks: [yt(1), yt(2)], playlistTitle: "", skipped: 0 });
    expect((await send(ctx, "POST", "/api/playlists/import", { url: "https://y/x" }, { lang: "zh-TW" })).json().playlist.name).toBe("匯入的歌單");
    ctx.music.resolve.mockResolvedValueOnce({ tracks: [yt(1), yt(2)], playlistTitle: "T".repeat(300), skipped: 0 });
    expect([...(await send(ctx, "POST", "/api/playlists/import", { url: "https://y/x" })).json().playlist.name]).toHaveLength(100);
  });

  it("422 nothing_found and no playlist when nothing can be added", async () => {
    const ctx = await makeServer();
    ctx.music.resolve.mockResolvedValueOnce({ tracks: [], playlistTitle: "Empty", skipped: 3 });
    const res = await send(ctx, "POST", "/api/playlists/import", { url: "https://y/list" });
    expect(res.statusCode).toBe(422);
    expect(res.json()).toEqual({ error: "nothing_found", message: en.web.nothingFound });
    ctx.music.resolve.mockRejectedValueOnce(grpcError(status.NOT_FOUND, "nothing playable"));
    expect((await send(ctx, "POST", "/api/playlists/import", { url: "https://y/dead" }, { lang: "zh-TW" })).json()).toEqual({ error: "nothing_found", message: zh.web.nothingFound });
    expect((await send(ctx, "GET", "/api/playlists")).json().playlists).toEqual([]);
    ctx.music.resolve.mockRejectedValueOnce(grpcError(status.UNAVAILABLE, "down"));
    expect((await send(ctx, "POST", "/api/playlists/import", { url: "https://y/list" })).statusCode).toBe(503);
  });

  it("caps an import at the playlist size, counting the overflow as skipped", async () => {
    const ctx = await makeServer();
    ctx.settings.setInstance({ limits: { maxPlaylistSize: 2 } });
    ctx.music.resolve.mockResolvedValueOnce({ tracks: [yt(1), yt(2), yt(3)], playlistTitle: "Big", skipped: 1 });
    const res = await send(ctx, "POST", "/api/playlists/import", { url: "https://y/list" });
    expect(res.json()).toMatchObject({ added: 2, skipped: 2, duplicates: 0 });
    expect(ctx.music.resolve).toHaveBeenCalledWith("https://y/list", 2);
  });

  it("imports Spotify albums and playlists through the Spotify module, keeping the url and searchQuery", async () => {
    const spotifyTracks: TrackInfo[] = [1, 2].map((n) => ({ id: "", title: `Artist - Song ${n}`, url: `https://open.spotify.com/track/ID${n}`, durationMs: 200_000, requestedBy: USER, thumbnailUrl: `https://i.scdn.co/image/${n}`, searchQuery: `Artist Song ${n}` }));
    const resolve = vi.fn(async (_l: unknown, _u: string, _m?: number) => ({ kind: "album" as const, title: "The Album", tracks: spotifyTracks, skipped: 1 }));
    const ctx = await makeServer({ spotify: { resolve, trackCover: async () => "" } as SpotifyClient });
    const res = await send(ctx, "POST", "/api/playlists/import", { url: "https://open.spotify.com/album/4aawyAB9vmqN3uQ7FjRGTy" });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ added: 2, skipped: 1, playlist: { name: "The Album" } });
    expect(resolve).toHaveBeenCalledWith({ kind: "album", id: "4aawyAB9vmqN3uQ7FjRGTy" }, USER, 1000);
    expect(ctx.music.resolve).not.toHaveBeenCalled();
    controller(ctx);
    await play(ctx, res.json().playlist.id);
    expect((ctx.music.enqueueTracks.mock.calls[0]![1] as TrackInfo[]).map((t) => t.searchQuery)).toEqual(["Artist Song 1", "Artist Song 2"]);
    expect((await detail(ctx, res.json().playlist.id)).tracks[0].url).toBe("https://open.spotify.com/track/ID1");

    resolve.mockRejectedValueOnce(new SpotifyError("not_found", "gone"));
    expect((await send(ctx, "POST", "/api/playlists/import", { url: "https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M" })).statusCode).toBe(404);
    resolve.mockRejectedValueOnce(new SpotifyError("failed", "boom"));
    expect((await send(ctx, "POST", "/api/playlists/import", { url: "https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M" })).statusCode).toBe(502);
  });

  it("refuses Spotify urls with the existing spotify_disabled error when Spotify is off", async () => {
    const ctx = await makeServer();
    const res = await send(ctx, "POST", "/api/playlists/import", { url: "https://open.spotify.com/album/4aawyAB9vmqN3uQ7FjRGTy" });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: "spotify_disabled", message: en.spotifyDisabled });
    const p = await createPlaylist(ctx);
    expect((await send(ctx, "POST", `/api/playlists/${p.id}/tracks`, { url: "https://open.spotify.com/track/4aawyAB9vmqN3uQ7FjRGTy" })).json().error).toBe("spotify_disabled");
    expect(ctx.music.resolve).not.toHaveBeenCalled();
  });

  it("adds from a url with the free room as the limit, appending after what is there", async () => {
    const ctx = await makeServer();
    ctx.settings.setInstance({ limits: { maxPlaylistSize: 10 } });
    const p = await filled(ctx, 3);
    ctx.music.resolve.mockResolvedValueOnce({ tracks: [yt(1), yt(2)], playlistTitle: "More", skipped: 1 });
    const res = await send(ctx, "POST", `/api/playlists/${p.id}/tracks`, { url: "https://y/list" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ added: 2, skipped: 1, duplicates: 0, playlist: { id: p.id, trackCount: 5 } });
    expect(ctx.music.resolve).toHaveBeenCalledWith("https://y/list", 7);
    expect((await detail(ctx, p.id)).tracks.map((t: { title: string }) => t.title)).toEqual(["Song 1", "Song 2", "Song 3", "YT 1", "YT 2"]);
    ctx.music.resolve.mockResolvedValueOnce({ tracks: [], playlistTitle: "", skipped: 1 });
    expect((await send(ctx, "POST", `/api/playlists/${p.id}/tracks`, { url: "https://y/list" })).statusCode).toBe(422);
  });

  it("rate-limits imports and adding from a url like search (30 per minute), but not plain adds", async () => {
    const ctx = await makeServer();
    const p = await createPlaylist(ctx);
    for (let n = 0; n < 30; n++) expect((await send(ctx, "POST", `/api/playlists/${p.id}/tracks`, { url: `https://y/v${n}` })).statusCode).toBe(200);
    const limited = await send(ctx, "POST", `/api/playlists/${p.id}/tracks`, { url: "https://y/more" });
    expect(limited.statusCode).toBe(429);
    expect(limited.json().error).toBe("rate_limited");
    expect((await send(ctx, "POST", `/api/playlists/${p.id}/tracks`, { tracks: [input(1)] })).statusCode).toBe(200);

    const fresh = await makeServer();
    for (let n = 0; n < 30; n++) await send(fresh, "POST", "/api/playlists/import", { url: `https://y/v${n}` }, { cookie: sessionCookie({ uid: `1000000000000010${String(n % 5)}` }) });
    expect((await send(fresh, "POST", "/api/playlists/import", { url: "https://y/z" })).statusCode).toBe(201); // other users have their own budget
    for (let n = 0; n < 30; n++) await send(fresh, "POST", "/api/playlists/import", { url: `https://y/w${n}` });
    expect((await send(fresh, "POST", "/api/playlists/import", { url: "https://y/z" })).statusCode).toBe(429);
  });
});

describe("POST /api/g/:guildId/playlists/from-queue", () => {
  const q = (id: string, n = 1): TrackInfo => ({ id, title: `Q${id}`, url: `https://y/${id}`, durationMs: 1000 * n, requestedBy: STRANGER, thumbnailUrl: "" });
  const queue = (over: Partial<QueueSnapshot>): QueueSnapshot => ({ upcoming: [], paused: false, positionMs: 0, loopMode: "LOOP_OFF", volume: 100, ...over });
  const post = (ctx: Ctx, body: unknown, guild = GUILD, cookie?: string) => send(ctx, "POST", `/api/g/${guild}/playlists/from-queue`, body, { cookie });

  it("saves the current track and the upcoming ones in order, deduplicated; viewing the server is enough", async () => {
    const ctx = await makeServer();
    ctx.music.getQueue.mockResolvedValue(queue({ current: q("a"), upcoming: [q("b"), q("a"), q("c")] }));
    // not in a voice channel at all: still allowed
    const res = await post(ctx, { name: "  Tonight " });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ name: "Tonight", trackCount: 3, durationMs: 3000 });
    expect((await detail(ctx, res.json().id)).tracks.map((t: { title: string }) => t.title)).toEqual(["Qa", "Qb", "Qc"]);
    expect(ctx.music.getQueue).toHaveBeenCalledWith(GUILD);
  });

  it("works with only upcoming tracks, drops what does not fit, and 409 queue_empty for an empty queue", async () => {
    const ctx = await makeServer();
    expect((await post(ctx, { name: "x" })).json()).toEqual({ error: "queue_empty", message: en.queueEmpty });
    expect((await post(ctx, { name: "x" })).statusCode).toBe(409);
    expect((await send(ctx, "GET", "/api/playlists")).json().playlists).toEqual([]);

    ctx.settings.setInstance({ limits: { maxPlaylistSize: 2 } });
    ctx.music.getQueue.mockResolvedValue(queue({ upcoming: [q("a"), q("b"), q("c")] }));
    expect((await post(ctx, { name: "x" })).json().trackCount).toBe(2);
  });

  it("needs membership (404 like any guild route), a valid name and room for another playlist", async () => {
    const ctx = await makeServer();
    ctx.music.getQueue.mockResolvedValue(queue({ current: q("a") }));
    expect((await post(ctx, { name: "x" }, OTHER_GUILD)).statusCode).toBe(404);
    expect((await post(ctx, { name: "x" }, GUILD, strangerCookie())).statusCode).toBe(404);
    expect((await post(ctx, { name: "  " })).statusCode).toBe(400);
    expect((await post(ctx, {})).statusCode).toBe(400);
    ctx.settings.setInstance({ limits: { maxPlaylists: 1 } });
    expect((await post(ctx, { name: "one" })).statusCode).toBe(201);
    expect((await post(ctx, { name: "two" })).json().error).toBe("playlist_limit");
  });
});

describe("POST /api/g/:guildId/playlists/:id/play", () => {
  it("enqueues the whole playlist in order with the playlist name, requested by the caller", async () => {
    const ctx = await makeServer();
    controller(ctx);
    const p = await filled(ctx, 3, "Road trip");
    const res = await play(ctx, p.id);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ track: expect.objectContaining({ url: "https://y/1" }), position: 1, added: 3, skipped: 0, playlistTitle: "Road trip" });
    expect(ctx.music.enqueueTracks).toHaveBeenCalledTimes(1);
    const [guild, tracks, placement, title] = ctx.music.enqueueTracks.mock.calls[0]!;
    expect(guild).toBe(GUILD);
    expect((tracks as TrackInfo[]).map((t) => t.url)).toEqual(["https://y/1", "https://y/2", "https://y/3"]);
    expect((tracks as TrackInfo[]).every((t) => t.requestedBy === USER && t.id === "")).toBe(true);
    expect(placement).toBe("PLACEMENT_END");
    expect(title).toBe("Road trip");
    expect(ctx.autoplay.userAdded).toHaveBeenCalledWith(GUILD);
  });

  it("places next and now, and shuffles before enqueueing", async () => {
    const ctx = await makeServer();
    controller(ctx);
    const p = await filled(ctx, 12);
    await play(ctx, p.id, { placement: "next" });
    await play(ctx, p.id, { placement: "now" });
    expect(ctx.music.enqueueTracks.mock.calls.map((c) => c[2])).toEqual(["PLACEMENT_NEXT", "PLACEMENT_NOW"]);

    const orders = new Set<string>();
    for (let i = 0; i < 6; i++) {
      await play(ctx, p.id, { shuffle: true });
      const tracks = ctx.music.enqueueTracks.mock.calls.at(-1)![1] as TrackInfo[];
      expect(tracks.map((t) => t.url).sort()).toEqual(inputs(1, 12).map((t) => t.url).sort()); // same songs
      orders.add(tracks.map((t) => t.url).join());
    }
    expect(orders.size).toBeGreaterThan(1);
  });

  it("with trackId enqueues just that track, without a playlist title, ignoring shuffle", async () => {
    const ctx = await makeServer();
    controller(ctx);
    const p = await filled(ctx, 3);
    const second = (await detail(ctx, p.id)).tracks[1];
    const res = await play(ctx, p.id, { trackId: second.id, shuffle: true });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ track: { url: "https://y/2" }, added: 1 });
    expect(res.json().playlistTitle).toBeUndefined();
    const [, tracks, , title] = ctx.music.enqueueTracks.mock.calls[0]!;
    expect(tracks).toEqual([expect.objectContaining({ title: "Song 2", url: "https://y/2", requestedBy: USER, durationMs: 2000 })]);
    expect(title).toBe("");
    expect(ctx.music.play).not.toHaveBeenCalled(); // no yt-dlp round trip

    const missing = await play(ctx, p.id, { trackId: "999999" });
    expect(missing.statusCode).toBe(404);
  });

  it("409 playlist_empty for an empty playlist", async () => {
    const ctx = await makeServer();
    controller(ctx);
    const p = await createPlaylist(ctx);
    const res = await play(ctx, p.id);
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: "playlist_empty", message: en.playlistEmpty });
    expect((await play(ctx, p.id, {}, undefined)).json().error).toBe("playlist_empty");
    expect(ctx.music.enqueueTracks).not.toHaveBeenCalled();
  });

  it("needs control rights: a voice channel, the bot's channel; the playlist must be the caller's", async () => {
    const ctx = await makeServer();
    const p = await filled(ctx);
    const res = await play(ctx, p.id);
    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ error: "blocked", block: "join-voice" });
    ctx.directory.userChannels.set(`${GUILD}:${USER}`, "900000000000000002");
    ctx.directory.botChannels.set(GUILD, VC_BOT);
    expect((await play(ctx, p.id)).json()).toMatchObject({ error: "blocked", block: "other-channel" });
    expect(ctx.music.enqueueTracks).not.toHaveBeenCalled();
    expect((await send(ctx, "POST", `/api/g/${OTHER_GUILD}/playlists/${p.id}/play`, {})).statusCode).toBe(404);
  });

  it("joins the caller's channel when the bot is idle", async () => {
    const ctx = await makeServer();
    ctx.directory.userChannels.set(`${GUILD}:${USER}`, VC_BOT);
    const p = await filled(ctx);
    expect((await play(ctx, p.id)).statusCode).toBe(200);
    expect(ctx.voice.join).toHaveBeenCalledWith(GUILD, VC_BOT);
  });

  it("DJ mode: a non-DJ may add to the end, but not play next or now", async () => {
    const ctx = await makeServer();
    controller(ctx);
    ctx.settings.setGuild(GUILD, { djEnabled: true, djRoleId: ROLE_DJ });
    ctx.directory.botHumans.set(GUILD, [USER, STRANGER]); // not alone with the bot
    const p = await filled(ctx);
    expect((await play(ctx, p.id)).statusCode).toBe(200);
    expect((await play(ctx, p.id, { trackId: (await detail(ctx, p.id)).tracks[0].id })).statusCode).toBe(200);
    for (const placement of ["next", "now"]) {
      const res = await play(ctx, p.id, { placement });
      expect(res.statusCode, placement).toBe(403);
      expect(res.json().error).toBe("dj_required");
    }
    expect(ctx.music.enqueueTracks).toHaveBeenCalledTimes(2);

    ctx.directory.roleIds.set(`${GUILD}:${USER}`, [ROLE_DJ]);
    expect((await play(ctx, p.id, { placement: "next" })).statusCode).toBe(200);
    expect(ctx.music.enqueueTracks.mock.calls.at(-1)![2]).toBe("PLACEMENT_NEXT");
  });

  it("reports skipped tracks from the music server, and validates the body", async () => {
    const ctx = await makeServer();
    controller(ctx);
    const p = await filled(ctx, 3);
    ctx.music.enqueueTracks.mockResolvedValueOnce({ track: { id: "9", title: "Song 1", url: "https://y/1", durationMs: 1, requestedBy: USER, thumbnailUrl: "" }, position: 0, added: 2, skipped: 1, playlistTitle: "Mix" });
    expect((await play(ctx, p.id)).json()).toMatchObject({ added: 2, skipped: 1, position: 0, playlistTitle: "Mix" });
    for (const body of [{ placement: "later" }, { shuffle: "yes" }, { trackId: "abc" }, { extra: 1 }]) {
      expect((await play(ctx, p.id, body)).statusCode, JSON.stringify(body)).toBe(400);
    }
  });
});

describe("admin limits for playlists", () => {
  const put = (ctx: Ctx, body: unknown) => send(ctx, "PUT", "/api/admin/settings", body, { cookie: sessionCookie({ uid: OWNER }) });

  it("returns the two limits with the others, and lets the owner change them within their ranges", async () => {
    const ctx = await makeServer();
    const admin = await send(ctx, "GET", "/api/admin", undefined, { cookie: sessionCookie({ uid: OWNER }) });
    expect(admin.json().limits).toEqual({ maxQueue: 500, maxTrackMinutes: 180, maxPlaylistTracks: 100, maxPlaylists: 100, maxPlaylistSize: 1000 });

    const res = await put(ctx, { limits: { maxPlaylists: 5, maxPlaylistSize: 4000 } });
    expect(res.statusCode).toBe(200);
    expect(res.json().limits).toMatchObject({ maxPlaylists: 5, maxPlaylistSize: 4000, maxQueue: 500 });
    expect((await send(ctx, "GET", "/api/playlists")).json().limits).toEqual({ maxPlaylists: 5, maxPlaylistSize: 4000 });
    for (const limits of [{ maxPlaylists: 0 }, { maxPlaylists: 1001 }, { maxPlaylistSize: 0 }, { maxPlaylistSize: 5001 }, { maxPlaylists: 1.5 }]) {
      expect((await put(ctx, { limits })).statusCode, JSON.stringify(limits)).toBe(400);
    }
    expect((await put(ctx, { limits: { maxPlaylists: 1000, maxPlaylistSize: 5000 } })).statusCode).toBe(200);
    expect((await send(ctx, "PUT", "/api/admin/settings", { limits: { maxPlaylists: 5 } })).statusCode).toBe(403); // not an owner
  });

  it("keeps them in the bot: never sent to the music server", async () => {
    const ctx = await makeServer();
    await put(ctx, { limits: { maxPlaylists: 5, maxPlaylistSize: 40 } });
    expect(ctx.music.setLimits).not.toHaveBeenCalled();
    await put(ctx, { limits: { maxQueue: 120, maxPlaylists: 6 } });
    expect(ctx.music.setLimits).toHaveBeenCalledTimes(1);
    expect(ctx.music.setLimits).toHaveBeenCalledWith({ maxQueue: 120, maxTrackDurationMs: 10_800_000, maxPlaylistTracks: 100 });
  });
});
