import { status } from "@grpc/grpc-js";
import { describe, expect, it, vi } from "vitest";
import { LyricsTimeoutError, LyricsUnavailableError, type LyricsGetOptions, type LyricsResult, type LyricsSource, type LyricsTrack } from "../lyrics/service.js";
import { messages } from "../messages.js";
import type { QueueSnapshot, TrackInfo } from "../musicClient.js";
import { GUILD, grpcError, makeServer, POST_HEADERS, PUBLIC_URL, ROLE_DJ, sessionCookie, STRANGER, USER } from "./testkit.js";
import { LYRICS_WAIT_MS } from "./server.js";

const en = messages("en");
const zh = messages("zh-TW");

const playing: TrackInfo = {
  id: "42",
  title: "Artist - Song (Official Video)",
  url: "https://y/42",
  durationMs: 200_000,
  requestedBy: USER,
  thumbnailUrl: "",
  artist: "Artist",
  trackName: "Song",
  album: "Album",
  channel: "Artist - Topic",
};
const snap = (current: TrackInfo | undefined): QueueSnapshot => ({ current, upcoming: [], paused: false, positionMs: 0, loopMode: "LOOP_OFF", volume: 100 });
const synced: LyricsResult = { status: "synced", lines: [{ timeMs: 1000, text: "hello" }, { timeMs: 5000, text: "" }], match: { trackName: "Song", artistName: "Artist" } };

async function setup(result: LyricsResult | Error = synced, current: TrackInfo | null = playing) {
  const lyrics = {
    get: vi.fn(async (_track: LyricsTrack, _opts: LyricsGetOptions) => {
      if (result instanceof Error) throw result;
      return result;
    }),
    report: vi.fn((_url: string, _source?: LyricsSource, _lang?: string) => undefined),
  };
  const ctx = await makeServer({ lyrics });
  ctx.music.getQueue.mockResolvedValue(snap(current ?? undefined));
  return { ...ctx, lyrics };
}
type Ctx = Awaited<ReturnType<typeof setup>>;

const get = (ctx: Ctx, trackId: string | null = "42", over: { cookie?: string; lang?: string; query?: string } = {}) =>
  ctx.app.inject({
    method: "GET",
    url: `/api/g/${GUILD}/lyrics${trackId === null ? "" : `?trackId=${encodeURIComponent(trackId)}${over.query ?? ""}`}`,
    headers: { cookie: over.cookie ?? sessionCookie(), ...(over.lang ? { "accept-language": over.lang } : {}) },
  });
const report = (ctx: Ctx, payload: unknown = { trackId: "42" }, over: { cookie?: string; lang?: string } = {}) =>
  ctx.app.inject({ method: "POST", url: `/api/g/${GUILD}/lyrics/report`, headers: { ...POST_HEADERS(over.cookie), ...(over.lang ? { "accept-language": over.lang } : {}) }, payload: JSON.stringify(payload) });

describe("GET /api/g/:id/lyrics", () => {
  it("returns the lyrics of the playing track and passes the full track info to the lookup", async () => {
    const ctx = await setup();
    const res = await get(ctx);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ trackId: "42", url: "https://y/42", status: "synced", lines: [{ timeMs: 1000, text: "hello" }, { timeMs: 5000, text: "" }], match: { trackName: "Song", artistName: "Artist" } });
    expect(ctx.lyrics.get).toHaveBeenCalledTimes(1);
    expect(ctx.lyrics.get).toHaveBeenCalledWith(playing, { waitMs: 8000, locale: "en" });
    expect(LYRICS_WAIT_MS).toBe(8000);
  });

  it("forwards source, lang, Accept-Language locale, and returns source/lang/available", async () => {
    const ytRes: LyricsResult = {
      status: "synced",
      source: "youtube",
      lang: "zh-Hant",
      lines: [{ timeMs: 1000, text: "hi" }],
      available: [{ source: "lrclib", label: "LRCLIB" }, { source: "youtube", lang: "zh-Hant", label: "繁體中文" }],
    };
    const ctx = await setup(ytRes);
    const res = await get(ctx, "42", { lang: "zh-TW,en;q=0.8", query: "&source=youtube&lang=zh-Hant" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ trackId: "42", url: "https://y/42", ...ytRes });
    expect(ctx.lyrics.get).toHaveBeenCalledWith(playing, { waitMs: 8000, locale: "zh-TW", source: "youtube", lang: "zh-Hant" });

    expect((await get(ctx, "42", { query: "&source=other" })).statusCode).toBe(400);
    expect((await get(ctx, "42", { query: "&lang=bad%20lang!" })).statusCode).toBe(400);
  });

  it("returns plain, instrumental and none without the fields that do not apply", async () => {
    const plain = await get(await setup({ status: "plain", plain: "la la\nla", match: { trackName: "S", artistName: "A" } }));
    expect(plain.json()).toEqual({ trackId: "42", url: "https://y/42", status: "plain", plain: "la la\nla", match: { trackName: "S", artistName: "A" } });
    const instrumental = await get(await setup({ status: "instrumental", match: { trackName: "S", artistName: "A" } }));
    expect(instrumental.json()).toEqual({ trackId: "42", url: "https://y/42", status: "instrumental", match: { trackName: "S", artistName: "A" } });
    const none = await get(await setup({ status: "none" }));
    expect(none.json()).toEqual({ trackId: "42", url: "https://y/42", status: "none" });
  });

  it("needs a session", async () => {
    const ctx = await setup();
    const res = await ctx.app.inject({ method: "GET", url: `/api/g/${GUILD}/lyrics?trackId=42` });
    expect(res.statusCode).toBe(401);
    expect(ctx.lyrics.get).not.toHaveBeenCalled();
  });

  it("answers 404 not_found to somebody who is not in the server, like every guild route", async () => {
    const ctx = await setup();
    const res = await get(ctx, "42", { cookie: sessionCookie({ uid: STRANGER }) });
    expect(res.statusCode).toBe(404);
    expect(res.json().error).toBe("not_found");
    expect(ctx.lyrics.get).not.toHaveBeenCalled();
  });

  it("does not need the right to control: not in voice, DJ mode on and not a DJ", async () => {
    const ctx = await setup();
    ctx.settings.setGuild(GUILD, { djEnabled: true, djRoleId: ROLE_DJ });
    expect((await get(ctx)).statusCode).toBe(200);
  });

  it("answers 404 nothing_playing when nothing plays, or the guild has no player yet", async () => {
    const idle = await setup(synced, null);
    const res = await get(idle);
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: "nothing_playing", message: en.notPlaying });
    expect(idle.lyrics.get).not.toHaveBeenCalled();

    const none = await setup();
    none.music.getQueue.mockRejectedValue(grpcError(status.FAILED_PRECONDITION, "bot is not connected to a voice channel"));
    expect((await get(none)).json().error).toBe("nothing_playing");
  });

  it("passes other music server failures on", async () => {
    const ctx = await setup();
    ctx.music.getQueue.mockRejectedValue(grpcError(status.UNAVAILABLE, "down"));
    expect((await get(ctx)).statusCode).toBe(503);
  });

  it("answers 409 track_changed when trackId is not the playing track", async () => {
    const ctx = await setup();
    const res = await get(ctx, "41");
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: "track_changed", message: en.web.lyricsTrackChanged });
    expect(ctx.lyrics.get).not.toHaveBeenCalled();
  });

  it("checks nothing_playing before track_changed", async () => {
    expect((await get(await setup(synced, null), "41")).json().error).toBe("nothing_playing");
  });

  it("answers 504 lyrics_timeout when the lookup takes too long", async () => {
    const res = await get(await setup(new LyricsTimeoutError()));
    expect(res.statusCode).toBe(504);
    expect(res.json()).toEqual({ error: "lyrics_timeout", message: en.web.lyricsTimeout });
  });

  it("answers 502 lyrics_failed when LRCLIB could not be reached", async () => {
    const res = await get(await setup(new LyricsUnavailableError("HTTP 500")));
    expect(res.statusCode).toBe(502);
    expect(res.json()).toEqual({ error: "lyrics_failed", message: en.web.lyricsFailed });
  });

  it("answers 500 for an unexpected failure", async () => {
    expect((await get(await setup(new Error("boom")))).statusCode).toBe(500);
  });

  it("answers 404 lyrics_disabled when lyrics are off, after the session check", async () => {
    const ctx = await makeServer();
    ctx.music.getQueue.mockResolvedValue(snap(playing));
    const res = await ctx.app.inject({ method: "GET", url: `/api/g/${GUILD}/lyrics?trackId=42`, headers: { cookie: sessionCookie() } });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: "lyrics_disabled", message: en.web.lyricsDisabled });
    const anon = await ctx.app.inject({ method: "GET", url: `/api/g/${GUILD}/lyrics?trackId=42` });
    expect(anon.statusCode).toBe(401);
  });

  it("rejects a missing, empty, oversized or extra query parameter", async () => {
    const ctx = await setup();
    expect((await get(ctx, null)).statusCode).toBe(400);
    expect((await get(ctx, "")).statusCode).toBe(400);
    expect((await get(ctx, "x".repeat(65))).statusCode).toBe(400);
    const extra = await ctx.app.inject({ method: "GET", url: `/api/g/${GUILD}/lyrics?trackId=42&q=x`, headers: { cookie: sessionCookie() } });
    expect(extra.statusCode).toBe(400);
  });

  it("localizes messages by Accept-Language", async () => {
    const ctx = await setup();
    expect((await get(ctx, "41", { lang: "zh-TW" })).json().message).toBe(zh.web.lyricsTrackChanged);
    const off = await makeServer();
    const res = await off.app.inject({ method: "GET", url: `/api/g/${GUILD}/lyrics?trackId=42`, headers: { cookie: sessionCookie(), "accept-language": "zh-TW" } });
    expect(res.json().message).toBe(zh.web.lyricsDisabled);
  });

  it("allows 30 requests a minute per user, then answers 429", async () => {
    const ctx = await setup();
    ctx.directory.members.get(GUILD)!.add(STRANGER);
    for (let i = 0; i < 30; i++) expect((await get(ctx)).statusCode, `request ${i + 1}`).toBe(200);
    const limited = await get(ctx);
    expect(limited.statusCode).toBe(429);
    expect(limited.json().error).toBe("rate_limited");
    expect((await get(ctx, "42", { cookie: sessionCookie({ uid: STRANGER }) })).statusCode).toBe(200);
  });
});

describe("POST /api/g/:id/lyrics/report", () => {
  it("records the playing track as reported and answers 204", async () => {
    const ctx = await setup();
    const res = await report(ctx);
    expect(res.statusCode).toBe(204);
    expect(ctx.lyrics.report).toHaveBeenCalledWith("https://y/42");
  });

  it("needs a session and an Origin header", async () => {
    const ctx = await setup();
    const anon = await ctx.app.inject({ method: "POST", url: `/api/g/${GUILD}/lyrics/report`, headers: { origin: PUBLIC_URL, "content-type": "application/json" }, payload: JSON.stringify({ trackId: "42" }) });
    expect(anon.statusCode).toBe(401);
    const noOrigin = await ctx.app.inject({ method: "POST", url: `/api/g/${GUILD}/lyrics/report`, headers: { cookie: sessionCookie(), "content-type": "application/json" }, payload: JSON.stringify({ trackId: "42" }) });
    expect(noOrigin.statusCode).toBe(403);
    expect(ctx.lyrics.report).not.toHaveBeenCalled();
  });

  it("is 404 for non-members and needs no control rights", async () => {
    const ctx = await setup();
    expect((await report(ctx, { trackId: "42" }, { cookie: sessionCookie({ uid: STRANGER }) })).statusCode).toBe(404);
    ctx.settings.setGuild(GUILD, { djEnabled: true, djRoleId: ROLE_DJ });
    expect((await report(ctx)).statusCode).toBe(204);
  });

  it("answers 409 track_changed and 404 nothing_playing without recording anything", async () => {
    const ctx = await setup();
    const changed = await report(ctx, { trackId: "41" });
    expect(changed.statusCode).toBe(409);
    expect(changed.json().error).toBe("track_changed");
    const idle = await setup(synced, null);
    const none = await report(idle);
    expect(none.statusCode).toBe(404);
    expect(none.json().error).toBe("nothing_playing");
    expect(ctx.lyrics.report).not.toHaveBeenCalled();
    expect(idle.lyrics.report).not.toHaveBeenCalled();
  });

  it("answers 404 lyrics_disabled when lyrics are off", async () => {
    const ctx = await makeServer();
    ctx.music.getQueue.mockResolvedValue(snap(playing));
    const res = await ctx.app.inject({ method: "POST", url: `/api/g/${GUILD}/lyrics/report`, headers: POST_HEADERS(), payload: JSON.stringify({ trackId: "42" }) });
    expect(res.statusCode).toBe(404);
    expect(res.json().error).toBe("lyrics_disabled");
  });

  it("forwards optional source and lang in report body and validates them", async () => {
    const ctx = await setup();
    const res = await report(ctx, { trackId: "42", source: "youtube", lang: "zh-Hant" });
    expect(res.statusCode).toBe(204);
    expect(ctx.lyrics.report).toHaveBeenCalledWith("https://y/42", "youtube", "zh-Hant");
    expect((await report(ctx, { trackId: "42", source: "bogus" })).statusCode).toBe(400);
    expect((await report(ctx, { trackId: "42", lang: "bad lang" })).statusCode).toBe(400);
  });

  it("rejects a bad body", async () => {
    const ctx = await setup();
    expect((await report(ctx, {})).statusCode).toBe(400);
    expect((await report(ctx, { trackId: 42 })).statusCode).toBe(400);
    expect((await report(ctx, { trackId: "42", extra: true })).statusCode).toBe(400);
  });

  it("allows 10 reports a minute per user, then answers 429", async () => {
    const ctx = await setup();
    for (let i = 0; i < 10; i++) expect((await report(ctx)).statusCode, `request ${i + 1}`).toBe(204);
    expect((await report(ctx)).statusCode).toBe(429);
  });
});

describe("GET /api/g/:id features", () => {
  it("says whether lyrics are on", async () => {
    const on = await setup();
    const withLyrics = await on.app.inject({ method: "GET", url: `/api/g/${GUILD}`, headers: { cookie: sessionCookie() } });
    expect(withLyrics.json().features).toEqual({ spotify: false, lyrics: true });
    const off = await makeServer();
    const without = await off.app.inject({ method: "GET", url: `/api/g/${GUILD}`, headers: { cookie: sessionCookie() } });
    expect(without.json().features).toEqual({ spotify: false, lyrics: false });
  });
});
