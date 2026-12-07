import { describe, expect, it, vi } from "vitest";
import { messages } from "../messages.js";
import { SpotifyError } from "../spotify.js";
import type { TrackInfo } from "../musicClient.js";
import { ClearUndoStore, UNDO_TTL_MS } from "../undoStore.js";
import { grpcError, GUILD, makeServer, POST_HEADERS, sessionCookie, USER, VC_BOT, VC_OTHER } from "./testkit.js";

const msg = messages("en");
type Ctx = Awaited<ReturnType<typeof makeServer>>;

function controller(ctx: Ctx) {
  ctx.directory.userChannels.set(`${GUILD}:${USER}`, VC_BOT);
  ctx.directory.botChannels.set(GUILD, VC_BOT);
}

const post = (ctx: Ctx, path: string, payload?: unknown, headers: Record<string, string> = POST_HEADERS()) =>
  ctx.app.inject({ method: "POST", url: `/api/g/${GUILD}/${path}`, headers, payload: payload === undefined ? undefined : JSON.stringify(payload) });

const t = (id: string, extra: Partial<TrackInfo> = {}): TrackInfo => ({ id, title: `Song ${id}`, url: `https://y/${id}`, durationMs: 1000, requestedBy: USER, thumbnailUrl: "", ...extra });
const queued = (ctx: Ctx, ...ids: string[]) => ctx.music.getQueue.mockResolvedValue({ upcoming: ids.map((id) => t(id)), paused: false, positionMs: 0, loopMode: "LOOP_OFF", volume: 100 });

const spotifyTracks = [t("", { url: "https://open.spotify.com/track/aaaaaaaaaaaaaaaaaaaaaa", searchQuery: "Artist Song" })];
const spotifyLink = "https://open.spotify.com/album/0123456789abcdefghijAB";

describe("GET /api/g/:id features", () => {
  it("reports whether Spotify links are enabled", async () => {
    const off = await makeServer();
    const on = await makeServer({ spotify: { resolve: vi.fn() } });
    const get = (ctx: Ctx) => ctx.app.inject({ method: "GET", url: `/api/g/${GUILD}`, headers: { cookie: sessionCookie() } });
    expect((await get(off)).json().features).toEqual({ spotify: false, lyrics: false });
    expect((await get(on)).json().features).toEqual({ spotify: true, lyrics: false });
  });
});

describe("play placement", () => {
  it("defaults to the end and maps end / next / now", async () => {
    const ctx = await makeServer();
    controller(ctx);
    await post(ctx, "play", { query: "a" });
    await post(ctx, "play", { query: "b", placement: "end" });
    await post(ctx, "play", { query: "c", placement: "next" });
    await post(ctx, "play", { query: "d", placement: "now" });
    expect(ctx.music.play.mock.calls.map((c) => c[3])).toEqual(["PLACEMENT_END", "PLACEMENT_END", "PLACEMENT_NEXT", "PLACEMENT_NOW"]);
  });

  it("rejects an unknown placement or extra fields", async () => {
    const ctx = await makeServer();
    controller(ctx);
    expect((await post(ctx, "play", { query: "a", placement: "later" })).statusCode).toBe(400);
    expect((await post(ctx, "play", { query: "a", placement: 1 })).statusCode).toBe(400);
    expect((await post(ctx, "play", { query: "a", extra: true })).statusCode).toBe(400);
    expect(ctx.music.play).not.toHaveBeenCalled();
  });
});

describe("play with a Spotify link", () => {
  it("is refused with 400 spotify_disabled when Spotify is not configured, in the request's language", async () => {
    const ctx = await makeServer();
    controller(ctx);
    const res = await post(ctx, "play", { query: spotifyLink });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: "spotify_disabled", message: msg.spotifyDisabled });
    const zh = await post(ctx, "play", { query: spotifyLink }, { ...POST_HEADERS(), "accept-language": "zh-TW" });
    expect(zh.json().message).toBe(messages("zh-TW").spotifyDisabled);
    expect(ctx.music.play).not.toHaveBeenCalled();
    expect(ctx.music.enqueueTracks).not.toHaveBeenCalled();
  });

  it("resolves the link and enqueues the tracks with the placement and playlist title", async () => {
    const resolve = vi.fn(async () => ({ kind: "album" as const, title: "The Album", tracks: spotifyTracks, skipped: 1 }));
    const ctx = await makeServer({ spotify: { resolve } });
    controller(ctx);
    const res = await post(ctx, "play", { query: `${spotifyLink}?si=abc`, placement: "next" });
    expect(res.statusCode).toBe(200);
    expect(resolve).toHaveBeenCalledWith({ kind: "album", id: "0123456789abcdefghijAB" }, USER);
    expect(ctx.music.enqueueTracks).toHaveBeenCalledWith(GUILD, spotifyTracks, "PLACEMENT_NEXT", "The Album");
    expect(ctx.music.play).not.toHaveBeenCalled();
    expect(res.json()).toMatchObject({ added: 1, skipped: 1, playlistTitle: "The Album" });
  });

  it("maps a Spotify failure to 502 spotify_failed, localized, without leaking the reason", async () => {
    const resolve = vi.fn().mockRejectedValue(new SpotifyError("failed", "HTTP 500 internal detail"));
    const ctx = await makeServer({ spotify: { resolve } });
    controller(ctx);
    const res = await post(ctx, "play", { query: spotifyLink }, { ...POST_HEADERS(), "accept-language": "zh-TW" });
    expect(res.statusCode).toBe(502);
    expect(res.json()).toEqual({ error: "spotify_failed", message: messages("zh-TW").errors.spotifyFailed });
    expect(res.body).not.toContain("internal detail");
  });

  it("maps a missing Spotify item to 404 not_found", async () => {
    const resolve = vi.fn().mockRejectedValue(new SpotifyError("not_found", "HTTP 404"));
    const ctx = await makeServer({ spotify: { resolve } });
    controller(ctx);
    const res = await post(ctx, "play", { query: spotifyLink });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: "not_found", message: msg.errors.notFound });
  });

  it("still requires a voice channel before resolving anything", async () => {
    const resolve = vi.fn();
    const ctx = await makeServer({ spotify: { resolve } });
    expect((await post(ctx, "play", { query: spotifyLink })).statusCode).toBe(403);
    expect(resolve).not.toHaveBeenCalled();
  });
});

describe("POST /clear", () => {
  it("clears the queue and returns the count and an undo token", async () => {
    const ctx = await makeServer();
    controller(ctx);
    ctx.music.clearQueue.mockResolvedValue({ cleared: [t("a"), t("b")] });
    const res = await post(ctx, "clear", {});
    expect(res.statusCode).toBe(200);
    const body = res.json() as { cleared: number; undoToken: string };
    expect(body.cleared).toBe(2);
    expect(body.undoToken).toMatch(/^[0-9a-f]{32}$/);
    expect(ctx.music.clearQueue).toHaveBeenCalledWith(GUILD);
  });

  it("works without a body, like the other buttons", async () => {
    const ctx = await makeServer();
    controller(ctx);
    expect((await post(ctx, "clear")).statusCode).toBe(200);
  });

  it("returns a null token when there was nothing to clear", async () => {
    const ctx = await makeServer();
    controller(ctx);
    const res = await post(ctx, "clear", {});
    expect(res.json()).toEqual({ cleared: 0, undoToken: null });
  });

  it("needs control rights, a valid origin and a session", async () => {
    const ctx = await makeServer();
    expect((await post(ctx, "clear", {})).statusCode).toBe(403); // not in voice
    ctx.directory.userChannels.set(`${GUILD}:${USER}`, VC_OTHER);
    ctx.directory.botChannels.set(GUILD, VC_BOT);
    expect((await post(ctx, "clear", {})).json()).toMatchObject({ block: "other-channel" });
    controller(ctx);
    expect((await post(ctx, "clear", {}, { ...POST_HEADERS(), origin: "https://evil.example" })).statusCode).toBe(403);
    expect((await ctx.app.inject({ method: "POST", url: `/api/g/${GUILD}/clear`, headers: { origin: POST_HEADERS().origin } })).statusCode).toBe(401);
    expect(ctx.music.clearQueue).not.toHaveBeenCalled();
  });
});

describe("POST /clear/undo", () => {
  const cleared = [t("a", { requestedBy: "555", searchQuery: "Q" }), t("b")];

  async function clearedCtx(over: Parameters<typeof makeServer>[0] = {}) {
    const ctx = await makeServer(over);
    controller(ctx);
    ctx.music.clearQueue.mockResolvedValue({ cleared });
    const { undoToken } = (await post(ctx, "clear", {})).json() as { undoToken: string };
    return { ctx, undoToken };
  }

  it("restores the cleared tracks at the end, keeping requesters and search queries", async () => {
    const { ctx, undoToken } = await clearedCtx();
    const res = await post(ctx, "clear/undo", { undoToken });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ restored: 2 });
    expect(ctx.music.enqueueTracks).toHaveBeenCalledWith(GUILD, cleared, "PLACEMENT_END", "");
  });

  it("is single use: the second attempt is 410 undo_expired", async () => {
    const { ctx, undoToken } = await clearedCtx();
    await post(ctx, "clear/undo", { undoToken });
    const again = await post(ctx, "clear/undo", { undoToken });
    expect(again.statusCode).toBe(410);
    expect(again.json()).toEqual({ error: "undo_expired", message: msg.web.undoExpired });
    expect(ctx.music.enqueueTracks).toHaveBeenCalledTimes(1);
  });

  it("answers 410 for an unknown token, localized", async () => {
    const { ctx } = await clearedCtx();
    const res = await post(ctx, "clear/undo", { undoToken: "nope" }, { ...POST_HEADERS(), "accept-language": "zh-TW" });
    expect(res.statusCode).toBe(410);
    expect(res.json()).toEqual({ error: "undo_expired", message: messages("zh-TW").web.undoExpired });
  });

  it("expires after 60 seconds", async () => {
    let now = 1_000_000;
    const { ctx, undoToken } = await clearedCtx({ undo: new ClearUndoStore(() => now) });
    now += UNDO_TTL_MS + 1;
    expect((await post(ctx, "clear/undo", { undoToken })).statusCode).toBe(410);
    expect(ctx.music.enqueueTracks).not.toHaveBeenCalled();
  });

  it("a newer clear replaces the older token", async () => {
    const { ctx, undoToken: first } = await clearedCtx();
    ctx.music.clearQueue.mockResolvedValue({ cleared: [t("z")] });
    const { undoToken: second } = (await post(ctx, "clear", {})).json() as { undoToken: string };
    expect((await post(ctx, "clear/undo", { undoToken: first })).statusCode).toBe(410);
    expect((await post(ctx, "clear/undo", { undoToken: second })).statusCode).toBe(200);
  });

  it("keeps the undo available when the restore itself fails", async () => {
    const { ctx, undoToken } = await clearedCtx();
    ctx.music.enqueueTracks.mockRejectedValueOnce(grpcError(14, "down"));
    expect((await post(ctx, "clear/undo", { undoToken })).statusCode).toBe(503);
    expect((await post(ctx, "clear/undo", { undoToken })).statusCode).toBe(200);
  });

  it("does not let a token from another guild's clear through, and needs control rights", async () => {
    const { ctx, undoToken } = await clearedCtx();
    ctx.directory.userChannels.set(`${GUILD}:${USER}`, VC_OTHER);
    expect((await post(ctx, "clear/undo", { undoToken })).statusCode).toBe(403);
    expect(ctx.music.enqueueTracks).not.toHaveBeenCalled();
  });

  it("rejects a missing or malformed token", async () => {
    const { ctx } = await clearedCtx();
    expect((await post(ctx, "clear/undo", {})).statusCode).toBe(400);
    expect((await post(ctx, "clear/undo", { undoToken: 5 })).statusCode).toBe(400);
    expect((await post(ctx, "clear/undo", { undoToken: "" })).statusCode).toBe(400);
    expect((await post(ctx, "clear/undo", { undoToken: "x", more: 1 })).statusCode).toBe(400);
  });
});

describe("POST /jump", () => {
  it("starts the queued track now", async () => {
    const ctx = await makeServer();
    controller(ctx);
    queued(ctx, "a", "b", "c");
    expect((await post(ctx, "jump", { position: 2, trackId: "b" })).statusCode).toBe(204);
    expect(ctx.music.playQueued).toHaveBeenCalledWith(GUILD, 2);
  });

  it("follows the track when its position is stale (same check as move)", async () => {
    const ctx = await makeServer();
    controller(ctx);
    queued(ctx, "b", "c"); // "a" left; the client still thinks b is at 2
    expect((await post(ctx, "jump", { position: 2, trackId: "b" })).statusCode).toBe(204);
    expect(ctx.music.playQueued).toHaveBeenCalledWith(GUILD, 1);
  });

  it("answers 409 queue_changed, without jumping, when the track is gone", async () => {
    const ctx = await makeServer();
    controller(ctx);
    queued(ctx, "a", "c");
    const res = await post(ctx, "jump", { position: 2, trackId: "b" });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: "queue_changed", message: msg.web.queueChanged });
    const zh = await post(ctx, "jump", { position: 2, trackId: "b" }, { ...POST_HEADERS(), "accept-language": "zh-TW" });
    expect(zh.json().message).toBe(messages("zh-TW").web.queueChanged);
    expect(ctx.music.playQueued).not.toHaveBeenCalled();
  });

  it("requires both fields and rejects bad values", async () => {
    const ctx = await makeServer();
    controller(ctx);
    for (const body of [{ position: 1 }, { trackId: "a" }, { position: 0, trackId: "a" }, { position: 1.5, trackId: "a" }, { position: "1", trackId: "a" }, { position: 1, trackId: "" }, { position: 1, trackId: "a", x: 1 }]) {
      expect((await post(ctx, "jump", body)).statusCode, JSON.stringify(body)).toBe(400);
    }
    expect(ctx.music.playQueued).not.toHaveBeenCalled();
  });

  it("needs control rights and shares the control rate limit", async () => {
    const ctx = await makeServer();
    queued(ctx, "a");
    expect((await post(ctx, "jump", { position: 1, trackId: "a" })).statusCode).toBe(403);
    controller(ctx);
    let last = 0;
    for (let i = 0; i < 61; i++) last = (await post(ctx, "jump", { position: 1, trackId: "a" })).statusCode;
    expect(last).toBe(429);
  });

  it("maps a music-server error through the normal handler", async () => {
    const ctx = await makeServer();
    controller(ctx);
    queued(ctx, "a");
    ctx.music.playQueued.mockRejectedValueOnce(grpcError(11, "no track at that position"));
    expect((await post(ctx, "jump", { position: 1, trackId: "a" })).statusCode).toBe(400);
  });
});
