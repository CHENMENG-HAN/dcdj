import { describe, expect, it } from "vitest";
import { messages } from "../messages.js";
import type { QueueSnapshot } from "../musicClient.js";
import { toWebState } from "./adapter.js";
import { GUILD, makeServer, OTHER_GUILD, POST_HEADERS, PUBLIC_URL, sessionCookie, STRANGER, USER, VC_BOT, VC_OTHER } from "./testkit.js";

const msg = messages("en");
type Ctx = Awaited<ReturnType<typeof makeServer>>;

function controller(ctx: Ctx) {
  ctx.directory.userChannels.set(`${GUILD}:${USER}`, VC_BOT);
  ctx.directory.botChannels.set(GUILD, VC_BOT);
}

const post = (ctx: Ctx, path: string, payload?: unknown, headers = POST_HEADERS()) =>
  ctx.app.inject({ method: "POST", url: `/api/g/${GUILD}/${path}`, headers, payload: payload === undefined ? undefined : JSON.stringify(payload) });
const get = (ctx: Ctx, query = "", guild = GUILD, cookie = sessionCookie()) => ctx.app.inject({ method: "GET", url: `/api/g/${guild}/history${query}`, headers: { cookie } });

const track = (id: string) => ({ id, title: `Song ${id}`, url: `https://y/${id}`, durationMs: 200_000, requestedBy: USER, thumbnailUrl: "https://i.ytimg.com/vi/x/mqdefault.jpg", searchQuery: id === "b" ? "q" : "" });

function seedSaved(ctx: Ctx, over: { resumable?: boolean; updatedAt?: number } = {}) {
  ctx.db.saveSnapshot({ guildId: GUILD, voiceChannelId: VC_BOT, current: track("a"), positionMs: 5000, upcoming: [track("b")], loopMode: "LOOP_TRACK", volume: 90, resumable: over.resumable ?? true, updatedAt: over.updatedAt ?? Date.now() });
}

function seedHistory(ctx: Ctx, n: number, over: { guildId?: string; requestedBy?: string } = {}) {
  const ids: number[] = [];
  for (let i = 1; i <= n; i++) {
    ids.push(ctx.db.addHistory({ guildId: over.guildId ?? GUILD, title: `Song ${i}`, url: `https://y/${i}`, durationMs: 1000, thumbnailUrl: i % 2 ? "https://i.ytimg.com/vi/x/mqdefault.jpg" : "", requestedBy: over.requestedBy ?? USER, playedAt: 1_700_000_000_000 + i * 1000 }));
  }
  return ids;
}

describe("POST /previous", () => {
  it("needs a session, an origin and control rights", async () => {
    const ctx = await makeServer();
    expect((await post(ctx, "previous", undefined, { cookie: "", origin: PUBLIC_URL, "content-type": "application/json" })).statusCode).toBe(401);
    expect((await post(ctx, "previous")).statusCode).toBe(403); // not in voice
    ctx.directory.userChannels.set(`${GUILD}:${USER}`, VC_OTHER);
    ctx.directory.botChannels.set(GUILD, VC_BOT);
    const res = await post(ctx, "previous");
    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ error: "blocked", block: "other-channel" });
    expect(ctx.music.previous).not.toHaveBeenCalled();
  });

  it("returns whether the current track was restarted", async () => {
    const ctx = await makeServer();
    controller(ctx);
    expect((await post(ctx, "previous")).json()).toEqual({ restarted: false });
    ctx.music.previous.mockResolvedValueOnce({ track: undefined, restarted: true });
    expect((await post(ctx, "previous")).json()).toEqual({ restarted: true });
    expect(ctx.music.previous).toHaveBeenCalledWith(GUILD);
  });
});

describe("stop", () => {
  it("discards the saved queue", async () => {
    const ctx = await makeServer();
    controller(ctx);
    seedSaved(ctx, { resumable: false });
    expect((await post(ctx, "stop")).statusCode).toBe(204);
    expect(ctx.db.getSnapshot(GUILD)).toBeNull();
  });
});

describe("POST /saved/resume and /saved/discard", () => {
  it("409 nothing_saved when there is nothing, or it expired", async () => {
    const ctx = await makeServer();
    ctx.directory.userChannels.set(`${GUILD}:${USER}`, VC_BOT);
    const none = await post(ctx, "saved/resume", {});
    expect(none.statusCode).toBe(409);
    expect(none.json()).toEqual({ error: "nothing_saved", message: msg.web.nothingSaved });
    seedSaved(ctx, { updatedAt: Date.now() - 25 * 3600_000 });
    expect((await post(ctx, "saved/resume", {})).statusCode).toBe(409);
  });

  it("joins the user channel, restores with the saved position and loop at the guild volume, and deletes the snapshot", async () => {
    const ctx = await makeServer();
    ctx.settings.setGuild(GUILD, { defaultVolume: 60 });
    ctx.directory.userChannels.set(`${GUILD}:${USER}`, VC_BOT); // the bot is idle
    seedSaved(ctx);
    const res = await post(ctx, "saved/resume", {});
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ restored: 2 });
    expect(ctx.voice.join).toHaveBeenCalledWith(GUILD, VC_BOT);
    const call = ctx.music.enqueueTracks.mock.calls[0]!;
    expect(call[1].map((t: { id: string }) => t.id)).toEqual(["a", "b"]);
    expect(call.slice(2)).toEqual(["PLACEMENT_END", "", 5000]);
    expect(ctx.music.setLoop).toHaveBeenCalledWith(GUILD, "LOOP_TRACK");
    expect(ctx.music.setVolume).toHaveBeenCalledWith(GUILD, 60); // not the 90 in the snapshot
    expect(ctx.db.getSnapshot(GUILD)).toBeNull();
  });

  it("answers 403 blocked like /play when the user is not in voice or in another channel", async () => {
    const ctx = await makeServer();
    seedSaved(ctx);
    const none = await post(ctx, "saved/resume", {});
    expect(none.statusCode).toBe(403);
    expect(none.json()).toMatchObject({ error: "blocked", block: "join-voice" });
    ctx.directory.userChannels.set(`${GUILD}:${USER}`, VC_OTHER);
    ctx.directory.botChannels.set(GUILD, VC_BOT);
    expect((await post(ctx, "saved/resume", {})).json()).toMatchObject({ block: "other-channel" });
    expect(ctx.db.getSnapshot(GUILD)?.resumable).toBe(true);
  });

  it("503 join_failed keeps the snapshot", async () => {
    const ctx = await makeServer();
    ctx.directory.userChannels.set(`${GUILD}:${USER}`, VC_BOT);
    ctx.voice.join.mockRejectedValueOnce(new Error("timeout"));
    seedSaved(ctx);
    const res = await post(ctx, "saved/resume", {});
    expect(res.statusCode).toBe(503);
    expect(res.json().error).toBe("join_failed");
    expect(ctx.db.getSnapshot(GUILD)?.resumable).toBe(true);
  });

  it("discard returns 204 and removes a resumable snapshot only", async () => {
    const ctx = await makeServer();
    controller(ctx);
    seedSaved(ctx);
    expect((await post(ctx, "saved/discard", {})).statusCode).toBe(204);
    expect(ctx.db.getSnapshot(GUILD)).toBeNull();
    seedSaved(ctx, { resumable: false });
    expect((await post(ctx, "saved/discard", {})).statusCode).toBe(204);
    expect(ctx.db.getSnapshot(GUILD)).not.toBeNull();
    ctx.directory.userChannels.clear();
    expect((await post(ctx, "saved/discard", {})).statusCode).toBe(403);
  });

  it("playing something new discards a resumable snapshot", async () => {
    const ctx = await makeServer();
    controller(ctx);
    seedSaved(ctx);
    expect((await post(ctx, "play", { query: "lofi" })).statusCode).toBe(200);
    expect(ctx.db.getSnapshot(GUILD)).toBeNull();
  });
});

describe("GET /history", () => {
  it("requires a session and answers non-members like unknown guilds", async () => {
    const ctx = await makeServer();
    expect((await ctx.app.inject({ method: "GET", url: `/api/g/${GUILD}/history` })).statusCode).toBe(401);
    expect((await get(ctx, "", GUILD, sessionCookie({ uid: STRANGER }))).statusCode).toBe(404);
    expect((await get(ctx, "", OTHER_GUILD)).statusCode).toBe(404);
  });

  it("lists newest first and any viewer can read it, even outside voice", async () => {
    const ctx = await makeServer();
    seedHistory(ctx, 3);
    const res = await get(ctx);
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.nextBefore).toBeNull();
    expect(body.items.map((i: { title: string }) => i.title)).toEqual(["Song 3", "Song 2", "Song 1"]);
    expect(body.items[0]).toEqual({
      id: expect.stringMatching(/^\d+$/),
      title: "Song 3",
      url: "https://y/3",
      durationMs: 1000,
      thumbnailUrl: "https://i.ytimg.com/vi/x/mqdefault.jpg",
      requestedBy: { id: USER, name: "user-01" },
      playedAt: new Date(1_700_000_003_000).toISOString(),
    });
    expect(body.items[1].thumbnailUrl).toBeUndefined();
  });

  it("pages with the before cursor and nextBefore", async () => {
    const ctx = await makeServer();
    seedHistory(ctx, 5);
    const page1 = (await get(ctx, "?limit=2")).json();
    expect(page1.items.map((i: { title: string }) => i.title)).toEqual(["Song 5", "Song 4"]);
    expect(page1.nextBefore).toBe(page1.items[1].id);
    const page2 = (await get(ctx, `?limit=2&before=${page1.nextBefore}`)).json();
    expect(page2.items.map((i: { title: string }) => i.title)).toEqual(["Song 3", "Song 2"]);
    const page3 = (await get(ctx, `?limit=2&before=${page2.nextBefore}`)).json();
    expect(page3.items.map((i: { title: string }) => i.title)).toEqual(["Song 1"]);
    expect(page3.nextBefore).toBeNull();
  });

  it("defaults to 50 per page", async () => {
    const ctx = await makeServer();
    seedHistory(ctx, 55);
    const body = (await get(ctx)).json();
    expect(body.items).toHaveLength(50);
    expect(body.nextBefore).not.toBeNull();
  });

  it("scope=mine shows only the viewer's plays; other guilds never leak in", async () => {
    const ctx = await makeServer();
    seedHistory(ctx, 2);
    seedHistory(ctx, 2, { requestedBy: "100000000000000009" });
    seedHistory(ctx, 3, { guildId: OTHER_GUILD });
    expect((await get(ctx, "?scope=mine")).json().items).toHaveLength(2);
    expect((await get(ctx, "?scope=all")).json().items).toHaveLength(4);
  });

  it("uses the localized unknown-user name for people who left", async () => {
    const ctx = await makeServer();
    seedHistory(ctx, 1, { requestedBy: "100000000000000009" });
    const zh = await ctx.app.inject({ method: "GET", url: `/api/g/${GUILD}/history`, headers: { cookie: sessionCookie(), "accept-language": "zh-TW" } });
    expect(zh.json().items[0].requestedBy).toEqual({ id: "100000000000000009", name: messages("zh-TW").unknownUser });
  });

  it("is strict about parameters", async () => {
    const ctx = await makeServer();
    for (const q of ["?limit=0", "?limit=101", "?limit=abc", "?limit=-1", "?before=x", "?scope=everyone", "?foo=1"]) {
      expect((await get(ctx, q)).statusCode, q).toBe(400);
    }
    expect((await get(ctx, "?limit=100")).statusCode).toBe(200);
  });
});

describe("POST /history/:entryId/play", () => {
  const play = (ctx: Ctx, id: number | string, payload: unknown = {}, guild = GUILD) =>
    ctx.app.inject({ method: "POST", url: `/api/g/${guild}/history/${id}/play`, headers: POST_HEADERS(), payload: JSON.stringify(payload) });

  it("enqueues the stored track without resolving, as the current user", async () => {
    const ctx = await makeServer();
    controller(ctx);
    const [id] = seedHistory(ctx, 1, { requestedBy: "100000000000000009" });
    const res = await play(ctx, id!);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ position: 1, added: 1, skipped: 0 });
    expect(ctx.music.play).not.toHaveBeenCalled();
    const [guild, tracks, placement] = ctx.music.enqueueTracks.mock.calls[0]!;
    expect(guild).toBe(GUILD);
    expect(placement).toBe("PLACEMENT_END");
    expect(tracks).toEqual([{ id: "", title: "Song 1", url: "https://y/1", durationMs: 1000, requestedBy: USER, thumbnailUrl: "https://i.ytimg.com/vi/x/mqdefault.jpg", searchQuery: "" }]);
  });

  it("honours the placement and rejects unknown ones", async () => {
    const ctx = await makeServer();
    controller(ctx);
    const [id] = seedHistory(ctx, 1);
    await play(ctx, id!, { placement: "now" });
    expect(ctx.music.enqueueTracks.mock.calls[0]![2]).toBe("PLACEMENT_NOW");
    expect((await play(ctx, id!, { placement: "later" })).statusCode).toBe(400);
    expect((await play(ctx, id!, { extra: 1 })).statusCode).toBe(400);
  });

  it("joins the user's channel when the bot is idle", async () => {
    const ctx = await makeServer();
    ctx.directory.userChannels.set(`${GUILD}:${USER}`, VC_BOT);
    const [id] = seedHistory(ctx, 1);
    expect((await play(ctx, id!)).statusCode).toBe(200);
    expect(ctx.voice.join).toHaveBeenCalledWith(GUILD, VC_BOT);
  });

  it("404 not_found for unknown entries and entries of another guild", async () => {
    const ctx = await makeServer();
    controller(ctx);
    const [other] = seedHistory(ctx, 1, { guildId: OTHER_GUILD });
    const [mine] = seedHistory(ctx, 1);
    for (const id of [other!, mine! + 1000, "999999"]) {
      const res = await play(ctx, id);
      expect(res.statusCode, String(id)).toBe(404);
      expect(res.json().error).toBe("not_found");
    }
    expect(ctx.music.enqueueTracks).not.toHaveBeenCalled();
  });

  it("403 blocked without voice, and non-members get 404", async () => {
    const ctx = await makeServer();
    const [id] = seedHistory(ctx, 1);
    expect((await play(ctx, id!)).json()).toMatchObject({ error: "blocked", block: "join-voice" });
    const stranger = await ctx.app.inject({ method: "POST", url: `/api/g/${GUILD}/history/${id}/play`, headers: POST_HEADERS(sessionCookie({ uid: STRANGER })), payload: "{}" });
    expect(stranger.statusCode).toBe(404);
  });

  it("discards a resumable snapshot like any new playback", async () => {
    const ctx = await makeServer();
    controller(ctx);
    seedSaved(ctx);
    const [id] = seedHistory(ctx, 1);
    await play(ctx, id!);
    expect(ctx.db.getSnapshot(GUILD)).toBeNull();
  });
});

describe("resumable in the player state", () => {
  const idle: QueueSnapshot = { upcoming: [], paused: false, positionMs: 0, loopMode: "LOOP_OFF", volume: 100 };
  const dir = { member: async (_g: string, id: string) => ({ id, name: id }) };
  const info = { count: 3, title: "Song a", thumbnailUrl: null, savedAt: "2026-01-01T00:00:00.000Z" };

  it("is present only while the player is idle", async () => {
    expect((await toWebState(GUILD, idle, dir, "en", info)).resumable).toEqual(info);
    expect((await toWebState(GUILD, idle, dir, "en")).resumable).toBeNull();
    const playing: QueueSnapshot = { ...idle, current: { id: "1", title: "t", url: "u", durationMs: 0, requestedBy: USER, thumbnailUrl: "" } };
    expect((await toWebState(GUILD, playing, dir, "en", info)).resumable).toBeNull();
  });

  it("reflects the saved queue (count, title) and expiry", async () => {
    const ctx = await makeServer();
    seedSaved(ctx);
    expect(ctx.saved.resumableInfo(GUILD)).toMatchObject({ count: 2, title: "Song a", thumbnailUrl: "https://i.ytimg.com/vi/x/mqdefault.jpg" });
    seedSaved(ctx, { resumable: false });
    expect(ctx.saved.resumableInfo(GUILD)).toBeNull();
    seedSaved(ctx, { updatedAt: Date.now() - 25 * 3600_000 });
    expect(ctx.saved.resumableInfo(GUILD)).toBeNull();
  });
});
