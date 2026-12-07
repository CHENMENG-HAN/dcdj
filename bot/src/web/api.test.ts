import { describe, expect, it } from "vitest";
import { grpc, grpcError, GUILD, makeServer, OTHER_GUILD, POST_HEADERS, PUBLIC_URL, sessionCookie, STRANGER, USER, VC_BOT, VC_OTHER } from "./testkit.js";
import { messages } from "../messages.js";

// No Accept-Language header: the API answers in English.
const msg = messages("en");

type Ctx = Awaited<ReturnType<typeof makeServer>>;

/** A member in the same voice channel as the bot: full control. */
function controller(ctx: Ctx) {
  ctx.directory.userChannels.set(`${GUILD}:${USER}`, VC_BOT);
  ctx.directory.botChannels.set(GUILD, VC_BOT);
}

const post = (ctx: Ctx, path: string, payload?: unknown, headers = POST_HEADERS()) =>
  ctx.app.inject({ method: "POST", url: `/api/g/${GUILD}/${path}`, headers, payload: payload === undefined ? undefined : JSON.stringify(payload) });

describe("who can see what", () => {
  it("requires a session everywhere", async () => {
    const ctx = await makeServer();
    for (const url of ["/api/guilds", `/api/g/${GUILD}`, `/api/g/${GUILD}/search?q=x`]) {
      expect((await ctx.app.inject({ method: "GET", url })).statusCode, url).toBe(401);
    }
    expect((await ctx.app.inject({ method: "POST", url: `/api/g/${GUILD}/pause`, headers: { origin: PUBLIC_URL } })).statusCode).toBe(401);
  });

  it("lists only the guilds the user shares with the bot, with what is playing", async () => {
    const ctx = await makeServer();
    const res = await ctx.app.inject({ method: "GET", url: "/api/guilds", headers: { cookie: sessionCookie() } });
    expect(res.statusCode).toBe(200);
    expect(res.json().map((g: { id: string }) => g.id)).toEqual([GUILD]);
  });

  it("answers non-members exactly like an unknown guild, so membership cannot be probed", async () => {
    const ctx = await makeServer();
    const stranger = sessionCookie({ uid: STRANGER });
    const asStranger = await ctx.app.inject({ method: "GET", url: `/api/g/${GUILD}`, headers: { cookie: stranger } });
    const unknown = await ctx.app.inject({ method: "GET", url: `/api/g/${OTHER_GUILD}`, headers: { cookie: sessionCookie() } });
    const missing = await ctx.app.inject({ method: "GET", url: "/api/g/333333333333333333", headers: { cookie: sessionCookie() } });
    expect([asStranger.statusCode, unknown.statusCode, missing.statusCode]).toEqual([404, 404, 404]);
    expect(asStranger.body).toBe(unknown.body);
    expect(asStranger.body).toBe(missing.body);
  });

  it("returns state and the viewer's block reason to a member", async () => {
    const ctx = await makeServer();
    const res = await ctx.app.inject({ method: "GET", url: `/api/g/${GUILD}`, headers: { cookie: sessionCookie() } });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ guild: { id: GUILD }, block: "join-voice", state: { current: null, volume: 100 } });
  });

  it("revokes access immediately when the user leaves the guild", async () => {
    const ctx = await makeServer();
    const url = `/api/g/${GUILD}`;
    expect((await ctx.app.inject({ method: "GET", url, headers: { cookie: sessionCookie() } })).statusCode).toBe(200);
    ctx.directory.members.get(GUILD)!.delete(USER); // the session cookie is still valid
    expect((await ctx.app.inject({ method: "GET", url, headers: { cookie: sessionCookie() } })).statusCode).toBe(404);
  });
});

describe("who can control", () => {
  it("blocks a member who is not in a voice channel", async () => {
    const ctx = await makeServer();
    const res = await post(ctx, "pause");
    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ error: "blocked", block: "join-voice" });
    expect(ctx.music.pause).not.toHaveBeenCalled();
  });

  it("blocks a member who is in a different channel than the bot", async () => {
    const ctx = await makeServer();
    ctx.directory.userChannels.set(`${GUILD}:${USER}`, VC_OTHER);
    ctx.directory.botChannels.set(GUILD, VC_BOT);
    const res = await post(ctx, "skip");
    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ block: "other-channel" });
    expect(ctx.music.skip).not.toHaveBeenCalled();
  });

  it("never lets a non-member control anything", async () => {
    const ctx = await makeServer();
    ctx.directory.userChannels.set(`${GUILD}:${STRANGER}`, VC_BOT);
    ctx.directory.botChannels.set(GUILD, VC_BOT);
    const res = await post(ctx, "stop", undefined, POST_HEADERS(sessionCookie({ uid: STRANGER })));
    expect(res.statusCode).toBe(404);
    expect(ctx.music.stop).not.toHaveBeenCalled();
  });

  it.each([
    ["pause", undefined, "pause"],
    ["resume", undefined, "resume"],
    ["skip", undefined, "skip"],
    ["stop", undefined, "stop"],
    ["shuffle", undefined, "shuffle"],
  ] as const)("%s from the same channel reaches the music server", async (path, payload, method) => {
    const ctx = await makeServer();
    controller(ctx);
    const res = await post(ctx, path, payload);
    expect(res.statusCode).toBe(204);
    expect(ctx.music[method]).toHaveBeenCalledWith(GUILD);
  });

  it("passes loop, seek and remove through with validated values", async () => {
    const ctx = await makeServer();
    controller(ctx);
    expect((await post(ctx, "loop", { mode: "LOOP_QUEUE" })).statusCode).toBe(204);
    expect((await post(ctx, "seek", { positionMs: 61_000 })).statusCode).toBe(204);
    expect((await post(ctx, "remove", { position: 3 })).statusCode).toBe(204);
    expect(ctx.music.setLoop).toHaveBeenCalledWith(GUILD, "LOOP_QUEUE");
    expect(ctx.music.seek).toHaveBeenCalledWith(GUILD, 61_000);
    expect(ctx.music.removeTrack).toHaveBeenCalledWith(GUILD, 3);
  });

  it("play joins the requester's channel when the bot is idle, then enqueues", async () => {
    const ctx = await makeServer();
    ctx.directory.userChannels.set(`${GUILD}:${USER}`, VC_OTHER); // bot is in no channel
    const res = await post(ctx, "play", { query: "  lofi  " });
    expect(res.statusCode).toBe(200);
    expect(ctx.voice.join).toHaveBeenCalledWith(GUILD, VC_OTHER);
    expect(ctx.music.play).toHaveBeenCalledWith(GUILD, "lofi", USER, "PLACEMENT_END");
    expect(res.json()).toMatchObject({ track: { title: "Song" }, position: 0, added: 1 });
  });

  it("play refuses a member who is not in any voice channel", async () => {
    const ctx = await makeServer();
    const res = await post(ctx, "play", { query: "lofi" });
    expect(res.statusCode).toBe(403);
    expect(ctx.voice.join).not.toHaveBeenCalled();
    expect(ctx.music.play).not.toHaveBeenCalled();
  });

  it("play reports a failed voice join as 503 without exposing details", async () => {
    const ctx = await makeServer();
    ctx.directory.userChannels.set(`${GUILD}:${USER}`, VC_OTHER);
    ctx.voice.join.mockRejectedValueOnce(new Error("secret internal detail"));
    const res = await post(ctx, "play", { query: "lofi" });
    expect(res.statusCode).toBe(503);
    expect(res.body).not.toContain("secret internal detail");
  });
});

describe("input validation", () => {
  it.each([
    ["play", { query: "" }],
    ["play", { query: "x".repeat(301) }],
    ["play", { query: "ok", extra: true }],
    ["play", {}],
    ["loop", { mode: "LOOP_FOREVER" }],
    ["seek", { positionMs: -5 }],
    ["seek", { positionMs: 1e12 }],
    ["remove", { position: 0 }],
    ["remove", { position: "2" }],
    ["remove", { position: 1, trackId: 5 }],
    ["remove", { position: 1, trackId: "" }],
  ])("rejects %s %j with 400 before touching the music server", async (path, body) => {
    const ctx = await makeServer();
    controller(ctx);
    const res = await post(ctx, path, body);
    expect(res.statusCode).toBe(400);
    for (const fn of Object.values(ctx.music)) expect(fn).not.toHaveBeenCalled();
  });

  it("rejects malformed JSON and oversized bodies", async () => {
    const ctx = await makeServer();
    controller(ctx);
    const bad = await ctx.app.inject({ method: "POST", url: `/api/g/${GUILD}/seek`, headers: POST_HEADERS(), payload: "{not json" });
    expect(bad.statusCode).toBe(400);
    const big = await ctx.app.inject({ method: "POST", url: `/api/g/${GUILD}/play`, headers: POST_HEADERS(), payload: JSON.stringify({ query: "x".repeat(10_000) }) });
    expect(big.statusCode).toBe(413);
  });

  it("rejects a malformed guild id", async () => {
    const ctx = await makeServer();
    const res = await ctx.app.inject({ method: "GET", url: "/api/g/not-a-snowflake", headers: { cookie: sessionCookie() } });
    expect(res.statusCode).toBe(400);
  });

  it("accepts a bodiless POST even when it claims to be JSON (the UI's pause button)", async () => {
    const ctx = await makeServer();
    controller(ctx);
    const res = await ctx.app.inject({ method: "POST", url: `/api/g/${GUILD}/pause`, headers: POST_HEADERS() });
    expect(res.statusCode).toBe(204);
  });
});

describe("cross-site request protection", () => {
  it.each([
    ["no Origin header", {}],
    ["a foreign Origin", { origin: "https://evil.example" }],
    ["a lookalike Origin", { origin: `${PUBLIC_URL}.evil.example` }],
    ["a downgraded scheme", { origin: PUBLIC_URL.replace("https", "http") }],
    ["Origin: null (sandboxed iframe)", { origin: "null" }],
  ])("rejects state-changing requests with %s", async (_label, extra) => {
    const ctx = await makeServer();
    controller(ctx);
    const res = await ctx.app.inject({ method: "POST", url: `/api/g/${GUILD}/pause`, headers: { cookie: sessionCookie(), ...extra } });
    expect(res.statusCode).toBe(403);
    expect(ctx.music.pause).not.toHaveBeenCalled();
  });

  it("accepts the exact configured origin", async () => {
    const ctx = await makeServer();
    controller(ctx);
    expect((await post(ctx, "pause")).statusCode).toBe(204);
  });
});

describe("rate limits", () => {
  it("allows 30 searches a minute per user, then answers 429 with a Retry-After", async () => {
    const ctx = await makeServer();
    const search = () => ctx.app.inject({ method: "GET", url: `/api/g/${GUILD}/search?q=lofi`, headers: { cookie: sessionCookie() } });
    for (let i = 0; i < 30; i++) expect((await search()).statusCode, `request ${i + 1}`).toBe(200);
    const limited = await search();
    expect(limited.statusCode).toBe(429);
    expect(limited.json()).toMatchObject({ error: "rate_limited" });
    // The web client counts this down for the user.
    const wait = Number(limited.headers["retry-after"]);
    expect(wait).toBeGreaterThan(0);
    expect(wait).toBeLessThanOrEqual(60);
    expect(ctx.music.search).toHaveBeenCalledTimes(30);
  });

  it("limits per user, not globally", async () => {
    const ctx = await makeServer();
    ctx.directory.members.get(GUILD)!.add(STRANGER);
    const as = (uid: string) => ctx.app.inject({ method: "GET", url: `/api/g/${GUILD}/search?q=x`, headers: { cookie: sessionCookie({ uid }) } });
    for (let i = 0; i < 30; i++) await as(USER);
    expect((await as(USER)).statusCode).toBe(429);
    expect((await as(STRANGER)).statusCode).toBe(200);
  });

  it("allows 60 control calls a minute", async () => {
    const ctx = await makeServer();
    controller(ctx);
    for (let i = 0; i < 60; i++) expect((await post(ctx, "pause")).statusCode, `call ${i + 1}`).toBe(204);
    expect((await post(ctx, "pause")).statusCode).toBe(429);
  });
});

describe("search", () => {
  it("lets any member search and maps the results to the UI shape", async () => {
    const ctx = await makeServer();
    const res = await ctx.app.inject({ method: "GET", url: `/api/g/${GUILD}/search?q=${encodeURIComponent(" 祈りの唄 ")}`, headers: { cookie: sessionCookie() } });
    expect(res.statusCode).toBe(200);
    expect(ctx.music.search).toHaveBeenCalledWith("祈りの唄", 10);
    expect(res.json()).toEqual([{ id: "s1", title: "Result", url: "https://y/2", durationMs: 2000, channel: "Ch" }]);
  });

  it("requires a query", async () => {
    const ctx = await makeServer();
    expect((await ctx.app.inject({ method: "GET", url: `/api/g/${GUILD}/search`, headers: { cookie: sessionCookie() } })).statusCode).toBe(400);
  });

  it("does not let non-members use the search endpoint", async () => {
    const ctx = await makeServer();
    const res = await ctx.app.inject({ method: "GET", url: `/api/g/${GUILD}/search?q=x`, headers: { cookie: sessionCookie({ uid: STRANGER }) } });
    expect(res.statusCode).toBe(404);
    expect(ctx.music.search).not.toHaveBeenCalled();
  });
});

describe("errors from the music server", () => {
  it("maps them to HTTP statuses with a friendly localized message and no internals", async () => {
    const ctx = await makeServer();
    controller(ctx);

    ctx.music.skip.mockRejectedValueOnce(grpcError(grpc.UNAVAILABLE, "connect ECONNREFUSED 127.0.0.1:50051"));
    const down = await post(ctx, "skip", undefined, { ...POST_HEADERS(), "accept-language": "zh-TW" } as ReturnType<typeof POST_HEADERS>);
    expect(down.statusCode).toBe(503);
    expect(down.body).not.toContain("ECONNREFUSED");
    expect(down.json().message).toContain("音樂服務");

    ctx.music.removeTrack.mockRejectedValueOnce(grpcError(grpc.NOT_FOUND, "no results found"));
    expect((await post(ctx, "remove", { position: 1 })).statusCode).toBe(404);
  });
});

describe("removing a queued track", () => {
  const t = (id: string) => ({ id, title: `Song ${id}`, url: `https://y/${id}`, durationMs: 1000, requestedBy: USER, thumbnailUrl: "" });
  const queued = (ctx: Ctx, ...ids: string[]) =>
    ctx.music.getQueue.mockResolvedValue({ upcoming: ids.map(t), paused: false, positionMs: 0, loopMode: "LOOP_OFF", volume: 100 });

  it("without a trackId removes the given position and does not look at the queue (older clients)", async () => {
    const ctx = await makeServer();
    controller(ctx);
    expect((await post(ctx, "remove", { position: 2 })).statusCode).toBe(204);
    expect(ctx.music.removeTrack).toHaveBeenCalledWith(GUILD, 2);
    expect(ctx.music.getQueue).not.toHaveBeenCalled();
  });

  it("removes the position as asked when it still holds that track", async () => {
    const ctx = await makeServer();
    controller(ctx);
    queued(ctx, "a", "b", "c");
    expect((await post(ctx, "remove", { position: 2, trackId: "b" })).statusCode).toBe(204);
    expect(ctx.music.removeTrack.mock.calls).toEqual([[GUILD, 2]]);
  });

  it("follows the track when it moved: a stale position does not remove the neighbour", async () => {
    const ctx = await makeServer();
    controller(ctx);
    queued(ctx, "b", "c"); // "a" was removed by someone else; the client still thinks b is at 2
    expect((await post(ctx, "remove", { position: 2, trackId: "b" })).statusCode).toBe(204);
    expect(ctx.music.removeTrack.mock.calls).toEqual([[GUILD, 1]]);
  });

  it("with duplicates takes the occurrence nearest the position, the earlier one on a tie", async () => {
    const ctx = await makeServer();
    controller(ctx);
    queued(ctx, "x", "a", "b", "a", "y");
    await post(ctx, "remove", { position: 3, trackId: "a" }); // 2 and 4 tie
    await post(ctx, "remove", { position: 5, trackId: "a" }); // 4 is nearer
    await post(ctx, "remove", { position: 1, trackId: "a" }); // 2 is nearer
    expect(ctx.music.removeTrack.mock.calls.map((c) => (c as unknown as [string, number])[1])).toEqual([2, 4, 2]);
  });

  it("answers 409 queue_changed, without removing anything, when the track is gone", async () => {
    const ctx = await makeServer();
    controller(ctx);
    queued(ctx, "a", "c");
    const res = await post(ctx, "remove", { position: 2, trackId: "b" });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: "queue_changed", message: msg.web.queueChanged });
    expect(ctx.music.removeTrack).not.toHaveBeenCalled();
  });
});

describe("error message language", () => {
  const staleRemove = async (acceptLanguage?: string) => {
    const ctx = await makeServer();
    controller(ctx);
    const t = (id: string) => ({ id, title: `Song ${id}`, url: `https://y/${id}`, durationMs: 1000, requestedBy: USER, thumbnailUrl: "" });
    ctx.music.getQueue.mockResolvedValue({ upcoming: ["a", "c"].map(t), paused: false, positionMs: 0, loopMode: "LOOP_OFF", volume: 100 });
    const headers = { ...POST_HEADERS(), ...(acceptLanguage ? { "accept-language": acceptLanguage } : {}) };
    return post(ctx, "remove", { position: 2, trackId: "b" }, headers);
  };

  it("follows Accept-Language and keeps the error code", async () => {
    const zh = await staleRemove("zh-TW");
    expect(zh.json()).toEqual({ error: "queue_changed", message: messages("zh-TW").web.queueChanged });
    const zhList = await staleRemove("zh-CN,zh;q=0.9,en;q=0.8");
    expect(zhList.json().message).toBe(messages("zh-TW").web.queueChanged);
    expect((await staleRemove("en")).json()).toEqual({ error: "queue_changed", message: messages("en").web.queueChanged });
  });

  it("falls back to English for other languages and a missing header", async () => {
    expect((await staleRemove("fr-FR")).json().message).toBe(messages("en").web.queueChanged);
    expect((await staleRemove()).json().message).toBe(messages("en").web.queueChanged);
  });

  it("localizes the 401 for an anonymous request", async () => {
    const ctx = await makeServer();
    const res = await ctx.app.inject({ method: "GET", url: "/api/guilds", headers: { "accept-language": "zh-TW" } });
    expect(res.statusCode).toBe(401);
    expect(res.json()).toEqual({ error: "unauthenticated", message: messages("zh-TW").web.sessionExpired });
  });
});

describe("moving a queued track", () => {
  const t = (id: string) => ({ id, title: `Song ${id}`, url: `https://y/${id}`, durationMs: 1000, requestedBy: USER, thumbnailUrl: "" });
  const queued = (ctx: Ctx, ...ids: string[]) =>
    ctx.music.getQueue.mockResolvedValue({ upcoming: ids.map(t), paused: false, positionMs: 0, loopMode: "LOOP_OFF", volume: 100 });

  it("moves from one position to another", async () => {
    const ctx = await makeServer();
    controller(ctx);
    queued(ctx, "a", "b", "c");
    expect((await post(ctx, "move", { from: 3, to: 1 })).statusCode).toBe(204);
    expect(ctx.music.moveTrack.mock.calls).toEqual([[GUILD, 3, 1]]);
  });

  it("clamps a target past the end to the last position", async () => {
    const ctx = await makeServer();
    controller(ctx);
    queued(ctx, "a", "b", "c");
    expect((await post(ctx, "move", { from: 1, to: 50 })).statusCode).toBe(204);
    expect(ctx.music.moveTrack.mock.calls).toEqual([[GUILD, 1, 3]]);
  });

  it("follows the track when its position is stale", async () => {
    const ctx = await makeServer();
    controller(ctx);
    queued(ctx, "b", "c", "d"); // "a" was removed; the client still thinks b is at 2
    expect((await post(ctx, "move", { from: 2, to: 3, trackId: "b" })).statusCode).toBe(204);
    expect(ctx.music.moveTrack.mock.calls).toEqual([[GUILD, 1, 3]]);
  });

  it("answers 409 queue_changed, without moving anything, when the track is gone", async () => {
    const ctx = await makeServer();
    controller(ctx);
    queued(ctx, "a", "c");
    const res = await post(ctx, "move", { from: 2, to: 1, trackId: "b" });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: "queue_changed", message: msg.web.queueChanged });
    expect(ctx.music.moveTrack).not.toHaveBeenCalled();
  });

  it("is refused with 403 for a viewer who may not control", async () => {
    const ctx = await makeServer(); // not in a voice channel
    const res = await post(ctx, "move", { from: 1, to: 2 });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ error: "blocked", block: "join-voice" });
    expect(ctx.music.moveTrack).not.toHaveBeenCalled();
  });

  it("rejects malformed bodies", async () => {
    const ctx = await makeServer();
    controller(ctx);
    const bad = [{}, { from: 1 }, { to: 1 }, { from: 0, to: 1 }, { from: 1, to: 10_001 }, { from: 1.5, to: 2 }, { from: "1", to: 2 }, { from: 1, to: 2, trackId: "" }, { from: 1, to: 2, extra: 1 }];
    for (const body of bad) expect((await post(ctx, "move", body)).statusCode, JSON.stringify(body)).toBe(400);
    expect(ctx.music.moveTrack).not.toHaveBeenCalled();
  });
});

describe("browser security headers", () => {
  it("sends a strict content security policy", async () => {
    const ctx = await makeServer();
    const res = await ctx.app.inject({ method: "GET", url: "/api/me" });
    const csp = String(res.headers["content-security-policy"]);
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("script-src 'self'");
    // Styles: same-origin plus exact hashes for known runtime-injected styles; never blanket 'unsafe-inline'.
    expect(csp).toMatch(/style-src 'self' 'sha256-[A-Za-z0-9+/=]+'/);
    expect(csp).not.toMatch(/style-src(?!-attr)[^;]*'unsafe-inline'/);
    expect(csp).toContain("style-src-attr 'unsafe-inline'");
    expect(csp).toContain("font-src 'self'");
    expect(csp).not.toMatch(/font-src[^;]*data:/);
    expect(csp).not.toMatch(/script-src[^;]*'unsafe-inline'/);
    expect(csp).not.toMatch(/script-src[^;]*'unsafe-eval'/);
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    // Artwork is served by our own /api/cover, so the browser never contacts the image CDNs.
    expect(csp).toMatch(/img-src 'self' https:\/\/cdn\.discordapp\.com(;|$)/);
    expect(csp).not.toContain("ytimg");
    expect(csp).not.toContain("sndcdn");
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["referrer-policy"]).toBe("same-origin");
    expect(res.headers["strict-transport-security"]).toBeTruthy();
  });

  it("omits HSTS on a plain-http development URL", async () => {
    const ctx = await makeServer({ publicUrl: "http://localhost:5173" });
    const res = await ctx.app.inject({ method: "GET", url: "/api/me" });
    expect(res.headers["strict-transport-security"]).toBeUndefined();
  });
});

describe("artwork proxy (/api/cover)", () => {
  const cover = (u: string) => `/api/cover?u=${encodeURIComponent(u)}`;
  const ART = "https://i.ytimg.com/vi/abc/mqdefault.jpg";
  const image = { body: Buffer.from([1, 2, 3]), type: "image/jpeg" };

  it("requires a session", async () => {
    const ctx = await makeServer({ fetchCover: async () => image });
    expect((await ctx.app.inject({ method: "GET", url: cover(ART) })).statusCode).toBe(401);
  });

  it("serves allowed artwork, cacheable and locked down", async () => {
    const seen: string[] = [];
    const ctx = await makeServer({ fetchCover: async (u) => (seen.push(u.href), image) });
    const res = await ctx.app.inject({ method: "GET", url: cover(ART), headers: { cookie: sessionCookie() } });
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toBe("image/jpeg");
    expect(res.headers["cache-control"]).toBe("private, max-age=86400, immutable");
    expect(res.headers["content-security-policy"]).toBe("default-src 'none'; sandbox");
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect([...res.rawPayload]).toEqual([1, 2, 3]);
    expect(seen).toEqual([ART]);
  });

  it("never fetches a URL outside the artwork allow-list", async () => {
    let calls = 0;
    const ctx = await makeServer({ fetchCover: async () => (calls++, image) });
    for (const bad of ["http://i.ytimg.com/x.jpg", "https://example.com/x.jpg", "https://127.0.0.1/x.jpg", "https://i.ytimg.com.evil.example/x.jpg", "file:///etc/passwd"]) {
      const res = await ctx.app.inject({ method: "GET", url: cover(bad), headers: { cookie: sessionCookie() } });
      expect(res.statusCode, bad).toBe(400);
    }
    expect((await ctx.app.inject({ method: "GET", url: "/api/cover", headers: { cookie: sessionCookie() } })).statusCode).toBe(400);
    expect(calls).toBe(0);
  });

  it("size=large asks for higher-resolution variants and falls back on 404", async () => {
    const seen: string[] = [];
    const ctx = await makeServer({ fetchCover: async (u) => (seen.push(u.pathname), u.pathname.endsWith("hq720.jpg") ? image : null) });
    const res = await ctx.app.inject({ method: "GET", url: `${cover(ART)}&size=large`, headers: { cookie: sessionCookie() } });
    expect(res.statusCode).toBe(200);
    expect(seen).toEqual(["/vi/abc/maxresdefault.jpg", "/vi/abc/hq720.jpg"]);
  });

  it("size=large leaves URLs without a known larger variant alone", async () => {
    const seen: string[] = [];
    const ctx = await makeServer({ fetchCover: async (u) => (seen.push(u.href), image) });
    const other = "https://i1.sndcdn.com/avatars-x-t200x200.jpg";
    expect((await ctx.app.inject({ method: "GET", url: `${cover(other)}&size=large`, headers: { cookie: sessionCookie() } })).statusCode).toBe(200);
    expect(seen).toEqual([other]);
  });

  it("only accepts size=large: anything else is a 400 and fetches nothing", async () => {
    let calls = 0;
    const ctx = await makeServer({ fetchCover: async () => (calls++, image) });
    for (const size of ["small", "Large", "", "1280"]) {
      const res = await ctx.app.inject({ method: "GET", url: `${cover(ART)}&size=${size}`, headers: { cookie: sessionCookie() } });
      expect(res.statusCode, size).toBe(400);
    }
    expect(calls).toBe(0);
  });

  it("answers 404 when the artwork cannot be fetched", async () => {
    const ctx = await makeServer({ fetchCover: async () => null });
    expect((await ctx.app.inject({ method: "GET", url: cover(ART), headers: { cookie: sessionCookie() } })).statusCode).toBe(404);
  });
});
