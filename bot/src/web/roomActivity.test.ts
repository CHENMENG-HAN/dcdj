import type { AddressInfo } from "node:net";
import { pino } from "pino";
import { afterEach, describe, expect, it } from "vitest";
import { DEV_GUILD, DEV_USER, FAKE_AIKO, startFakeBackend } from "./fakeBackend.js";
import { MAX_ROOM_ACTIVITIES, RoomActivityStore, trackKey } from "./roomActivity.js";
import { signToken } from "./session.js";
import { GUILD, makeServer, POST_HEADERS, ROLE_DJ, sessionCookie, STRANGER, USER, VC_BOT, VC_OTHER } from "./testkit.js";

const log = pino({ level: "silent" });
type Ctx = Awaited<ReturnType<typeof makeServer>>;

const send = (ctx: Ctx, method: "POST" | "PUT", url: string, payload?: unknown, cookie = sessionCookie()) =>
  ctx.app.inject({
    method,
    url,
    headers: POST_HEADERS(cookie),
    payload: payload === undefined ? undefined : JSON.stringify(payload),
  });

function controller(ctx: Ctx, uid = USER) {
  ctx.directory.members.get(GUILD)!.add(uid);
  ctx.directory.userChannels.set(`${GUILD}:${uid}`, VC_BOT);
  ctx.directory.botChannels.set(GUILD, VC_BOT);
}

describe("trackKey", () => {
  it("normalizes all YouTube host and path variants to yt:<id>", () => {
    const id = "dQw4w9WgXcQ";
    const variants = [
      `https://www.youtube.com/watch?v=${id}&t=42s`,
      `https://youtube.com/watch?v=${id}`,
      `https://m.youtube.com/watch?v=${id}`,
      `https://music.youtube.com/watch?v=${id}&feature=share`,
      `https://youtube-nocookie.com/embed/${id}?autoplay=1`,
      `https://www.youtube-nocookie.com/embed/${id}`,
      `https://youtu.be/${id}?si=abc`,
      `https://www.youtube.com/shorts/${id}`,
      `https://www.youtube.com/live/${id}`,
      `https://www.youtube.com/v/${id}`,
    ];
    for (const u of variants) expect(trackKey(u), u).toBe(`yt:${id}`);
  });

  it("normalizes non-YouTube URLs without www, fragment, or trailing slash, and falls back to raw", () => {
    expect(trackKey("https://www.soundcloud.com/artist/track/#frag")).toBe("url:soundcloud.com/artist/track");
    expect(trackKey("https://soundcloud.com/artist/track?a=1")).toBe("url:soundcloud.com/artist/track?a=1");
    expect(trackKey("https://youtu.be/bad")).toBe("url:youtu.be/bad");
    expect(trackKey("  not a url  ")).toBe("raw:not a url");
  });
});

describe("RoomActivityStore", () => {
  it("keeps up to 20 newest-first items per guild and returns shallow copies", () => {
    let t = 1_000;
    const store = new RoomActivityStore(() => t++);
    const actor = { id: "u1", name: "Mei" };
    for (let i = 1; i <= MAX_ROOM_ACTIVITIES + 5; i++) {
      store.push("g1", { kind: "play", actor, title: `Song ${i}`, placement: "end" });
    }
    store.push("g2", { kind: "join", actor });

    const list = store.list("g1");
    expect(list).toHaveLength(MAX_ROOM_ACTIVITIES);
    expect(list[0]).toMatchObject({ title: `Song ${MAX_ROOM_ACTIVITIES + 5}` });
    expect(list[MAX_ROOM_ACTIVITIES - 1]).toMatchObject({ title: "Song 6" });
    expect(new Set(list.map((a) => a.id)).size).toBe(MAX_ROOM_ACTIVITIES);

    list.pop();
    expect(store.list("g1")).toHaveLength(MAX_ROOM_ACTIVITIES);
    expect(store.list("g2")).toHaveLength(1);
  });

  it("deduplicates claimLike per user & playing track, matches YouTube variants, and resets on track change or clear", () => {
    const store = new RoomActivityStore();
    expect(store.claimLike("g1", "u1", "https://youtu.be/dQw4w9WgXcQ")).toBeNull();

    store.setCurrentTrack("g1", { id: "1", url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ", title: "Never Gonna" });
    expect(store.claimLike("g1", "u1", "https://example.com/other")).toBeNull();
    expect(store.claimLike("g1", "u1", "https://music.youtube.com/watch?v=dQw4w9WgXcQ")).toEqual({ title: "Never Gonna" });
    // Second claim by same user on same playing track (even via another URL variant) is rejected.
    expect(store.claimLike("g1", "u1", "https://youtu.be/dQw4w9WgXcQ")).toBeNull();
    // Another user can still claim on the same playing track.
    expect(store.claimLike("g1", "u2", "https://youtu.be/dQw4w9WgXcQ")).toEqual({ title: "Never Gonna" });

    // Replaying the same URL with a new track id (e.g. loop/replay TrackStarted) resets claim tracking.
    store.setCurrentTrack("g1", { id: "2", url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ", title: "Never Gonna" });
    expect(store.claimLike("g1", "u1", "https://youtu.be/dQw4w9WgXcQ")).toEqual({ title: "Never Gonna" });

    // Switching to null clears current track.
    store.setCurrentTrack("g1", null);
    expect(store.claimLike("g1", "u1", "https://youtu.be/dQw4w9WgXcQ")).toBeNull();

    // clear() wipes both activities and current track.
    store.push("g1", { kind: "join", actor: { id: "u1", name: "Mei" } });
    store.setCurrentTrack("g1", { id: "3", url: "https://y/3", title: "Three" });
    store.clear("g1");
    expect(store.list("g1")).toEqual([]);
    expect(store.claimLike("g1", "u1", "https://y/3")).toBeNull();
  });
});

describe("web server room activity hooks", () => {
  it("emits play, history play, charts play, playlists play, favorites play, jump, skip, and previous", async () => {
    const ctx = await makeServer();
    controller(ctx);
    ctx.directory.manage.add(`${GUILD}:${USER}`);

    // /play
    await send(ctx, "POST", `/api/g/${GUILD}/play`, { query: "hello", placement: "next" });
    expect(ctx.hub.activities(GUILD)[0]).toMatchObject({ kind: "play", placement: "next", title: "Song", actor: { id: USER } });

    // /history/:id/play
    const hid = ctx.db.addHistory({ guildId: GUILD, title: "Hist Song", url: "https://y/h1", durationMs: 1000, thumbnailUrl: "", requestedBy: USER, playedAt: 100 });
    await send(ctx, "POST", `/api/g/${GUILD}/history/${hid}/play`, {});
    expect(ctx.hub.activities(GUILD)[0]).toMatchObject({ kind: "play", placement: "end", title: "Hist Song" });

    // /charts/play
    ctx.db.addPlay({ guildId: GUILD, url: "https://y/c1", title: "Chart Song", thumbnailUrl: "", durationMs: 1000, requestedBy: USER, playedAt: Date.now(), listenedMs: 1000 });
    await send(ctx, "POST", `/api/g/${GUILD}/charts/play`, { url: "https://y/c1", placement: "now" });
    expect(ctx.hub.activities(GUILD)[0]).toMatchObject({ kind: "play", placement: "now", title: "Chart Song" });

    // /playlists/:id/play (multi-track + single trackId)
    const pl = ctx.db.playlists.create(USER, "Road Trip", "", 100, {
      tracks: [
        { title: "P1", url: "https://y/p1", durationMs: 1000, thumbnailUrl: "", searchQuery: "" },
        { title: "P2", url: "https://y/p2", durationMs: 1000, thumbnailUrl: "", searchQuery: "" },
      ],
      maxSize: 100,
    })!;
    await send(ctx, "POST", `/api/g/${GUILD}/playlists/${pl.playlist.id}/play`, {});
    expect(ctx.hub.activities(GUILD)[0]).toMatchObject({ kind: "play", placement: "end", title: "Road Trip", count: 2 });

    const plTracks = ctx.db.playlists.tracks(USER, pl.playlist.id);
    await send(ctx, "POST", `/api/g/${GUILD}/playlists/${pl.playlist.id}/play`, { trackId: String(plTracks[0]!.id), placement: "next" });
    expect(ctx.hub.activities(GUILD)[0]).toMatchObject({ kind: "play", placement: "next", title: "P1" });
    expect(ctx.hub.activities(GUILD)[0]!.count).toBeUndefined();

    // /favorites/play
    ctx.db.favorites.add(USER, { title: "Fav 1", url: "https://y/f1", durationMs: 1000, thumbnailUrl: "", searchQuery: "" }, 100);
    ctx.db.favorites.add(USER, { title: "Fav 2", url: "https://y/f2", durationMs: 1000, thumbnailUrl: "", searchQuery: "" }, 100);
    await send(ctx, "POST", `/api/g/${GUILD}/favorites/play`, {});
    expect(ctx.hub.activities(GUILD)[0]).toMatchObject({ kind: "play", placement: "end", count: 2 });

    // /jump
    ctx.music.getQueue.mockResolvedValue({
      current: { id: "cur", title: "Current Song", url: "https://y/cur", durationMs: 1000, requestedBy: USER, thumbnailUrl: "" },
      upcoming: [{ id: "q1", title: "Jumped Song", url: "https://y/j1", durationMs: 1000, requestedBy: USER, thumbnailUrl: "" }],
      paused: false,
      positionMs: 0,
      loopMode: "LOOP_OFF",
      volume: 100,
    });
    await send(ctx, "POST", `/api/g/${GUILD}/jump`, { position: 1, trackId: "q1" });
    expect(ctx.hub.activities(GUILD)[0]).toMatchObject({ kind: "play", placement: "now", title: "Jumped Song" });

    // /skip (reads title from music.skip's { skipped } without calling getQueue when DJ)
    ctx.music.getQueue.mockClear();
    ctx.music.skip.mockResolvedValueOnce({ skipped: { id: "cur", title: "Current Song", url: "https://y/cur", durationMs: 1000, requestedBy: USER, thumbnailUrl: "" } });
    await send(ctx, "POST", `/api/g/${GUILD}/skip`);
    expect(ctx.music.getQueue).not.toHaveBeenCalled();
    expect(ctx.hub.activities(GUILD)[0]).toMatchObject({ kind: "skip", title: "Current Song" });

    // /previous
    ctx.music.previous.mockResolvedValueOnce({ track: { id: "cur", title: "Current Song", url: "https://y/cur", durationMs: 1000, requestedBy: USER, thumbnailUrl: "" }, restarted: true });
    await send(ctx, "POST", `/api/g/${GUILD}/previous`);
    expect(ctx.hub.activities(GUILD)[0]).toMatchObject({ kind: "previous", restarted: true });
  });

  it("does NOT emit room activity on excluded control endpoints", async () => {
    const ctx = await makeServer();
    controller(ctx);
    ctx.directory.manage.add(`${GUILD}:${USER}`);
    ctx.music.getQueue.mockResolvedValue({
      current: { id: "cur", title: "Current", url: "https://y/cur", durationMs: 60_000, requestedBy: USER, thumbnailUrl: "" },
      upcoming: [
        { id: "1", title: "A", url: "https://y/1", durationMs: 1000, requestedBy: USER, thumbnailUrl: "" },
        { id: "2", title: "B", url: "https://y/2", durationMs: 1000, requestedBy: USER, thumbnailUrl: "" },
      ],
      paused: false,
      positionMs: 0,
      loopMode: "LOOP_OFF",
      volume: 100,
    });
    ctx.music.clearQueue.mockResolvedValueOnce({ cleared: [{ id: "1", title: "A", url: "https://y/1", durationMs: 1000, requestedBy: USER, thumbnailUrl: "" }] });

    await send(ctx, "POST", `/api/g/${GUILD}/seek`, { positionMs: 5000 });
    await send(ctx, "POST", `/api/g/${GUILD}/pause`);
    await send(ctx, "POST", `/api/g/${GUILD}/resume`);
    const cleared = await send(ctx, "POST", `/api/g/${GUILD}/clear`);
    await send(ctx, "POST", `/api/g/${GUILD}/clear/undo`, { undoToken: cleared.json().undoToken });
    await send(ctx, "POST", `/api/g/${GUILD}/shuffle`);
    await send(ctx, "POST", `/api/g/${GUILD}/loop`, { mode: "LOOP_TRACK" });
    await send(ctx, "POST", `/api/g/${GUILD}/autoplay`, { enabled: true });
    await send(ctx, "POST", `/api/g/${GUILD}/remove`, { position: 1 });
    await send(ctx, "POST", `/api/g/${GUILD}/move`, { from: 1, to: 2 });
    await send(ctx, "POST", `/api/g/${GUILD}/stop`);

    expect(ctx.hub.activities(GUILD)).toEqual([]);
  });

  it("non-DJ owner skip captures current title without extra getQueue and falls back when skip omits track", async () => {
    const ctx = await makeServer();
    controller(ctx);
    ctx.directory.botHumans.set(GUILD, [USER, STRANGER]);
    ctx.settings.setGuild(GUILD, { djEnabled: true, djRoleId: ROLE_DJ });
    ctx.music.getQueue.mockResolvedValue({
      current: { id: "cur", title: "My Own Song", url: "https://y/mine", durationMs: 1000, requestedBy: USER, thumbnailUrl: "" },
      upcoming: [],
      paused: false,
      positionMs: 0,
      loopMode: "LOOP_OFF",
      volume: 100,
    });
    ctx.music.skip.mockResolvedValueOnce({ skipped: undefined as never });
    const res = await send(ctx, "POST", `/api/g/${GUILD}/skip`);
    expect(res.statusCode).toBe(204);
    expect(ctx.music.getQueue).toHaveBeenCalledTimes(1);
    expect(ctx.hub.activities(GUILD)[0]).toMatchObject({ kind: "skip", title: "My Own Song" });
  });
});

describe("POST /api/favorites room activity & privacy", () => {
  const fav = (url: string, title = "Liked Title") => ({ title, url, durationMs: 1000, thumbnailUrl: "" });

  it("respects shareLikeActivity, same-voice check, current-track matching, dedup, and fallback getQueue", async () => {
    const ctx = await makeServer();
    // 1. User not in voice -> no emit
    ctx.hub.onMusicEvent({ seq: 1, guildId: GUILD, trackStarted: { track: { id: "t1", title: "Now Playing", url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ", durationMs: 1000, requestedBy: USER, thumbnailUrl: "" } } });
    expect((await send(ctx, "POST", "/api/favorites", fav("https://youtu.be/dQw4w9WgXcQ"))).statusCode).toBe(201);
    expect(ctx.hub.activities(GUILD)).toEqual([]);

    // 2. User in different channel -> no emit
    ctx.directory.botChannels.set(GUILD, VC_BOT);
    ctx.directory.userChannels.set(`${GUILD}:${USER}`, VC_OTHER);
    expect((await send(ctx, "POST", "/api/favorites", fav("https://www.youtube.com/watch?v=AAAAAAAAAAA"))).statusCode).toBe(201);
    expect(ctx.hub.activities(GUILD)).toEqual([]);

    // 3. Same channel + shareLikeActivity: false -> no emit
    ctx.directory.userChannels.set(`${GUILD}:${USER}`, VC_BOT);
    ctx.settings.setUserPrefs(USER, { shareLikeActivity: false });
    expect((await send(ctx, "POST", "/api/favorites", fav("https://www.youtube.com/shorts/dQw4w9WgXcQ"))).statusCode).toBe(201);
    expect(ctx.hub.activities(GUILD)).toEqual([]);

    // 4. Re-enable shareLikeActivity, non-current track -> no emit
    ctx.settings.setUserPrefs(USER, { shareLikeActivity: true });
    expect((await send(ctx, "POST", "/api/favorites", fav("https://www.youtube.com/watch?v=BBBBBBBBBBB"))).statusCode).toBe(201);
    expect(ctx.hub.activities(GUILD)).toEqual([]);

    // 5. Same channel + current track + shareLikeActivity: true -> emits once using current track's title
    expect((await send(ctx, "POST", "/api/favorites", fav("https://music.youtube.com/watch?v=dQw4w9WgXcQ", "Client Title"))).statusCode).toBe(201);
    expect(ctx.hub.activities(GUILD)).toHaveLength(1);
    expect(ctx.hub.activities(GUILD)[0]).toMatchObject({ kind: "like", title: "Now Playing", actor: { id: USER } });

    // 6. Duplicate add returns 200 added: false -> no emit
    const dup = await send(ctx, "POST", "/api/favorites", fav("https://music.youtube.com/watch?v=dQw4w9WgXcQ"));
    expect(dup.statusCode).toBe(200);
    expect(dup.json().added).toBe(false);
    expect(ctx.hub.activities(GUILD)).toHaveLength(1);

    // 7. Even after removing & re-adding during the SAME playing track, claimLike dedups
    await send(ctx, "POST", "/api/favorites/remove", { url: "https://music.youtube.com/watch?v=dQw4w9WgXcQ" });
    expect((await send(ctx, "POST", "/api/favorites", fav("https://music.youtube.com/watch?v=dQw4w9WgXcQ"))).statusCode).toBe(201);
    expect(ctx.hub.activities(GUILD)).toHaveLength(1);
  });

  it("falls back once to getQueue when hub has no cached track, and never fails /api/favorites if getQueue throws", async () => {
    const ctx = await makeServer();
    controller(ctx);
    ctx.music.getQueue.mockResolvedValueOnce({
      current: { id: "x1", title: "Synced Title", url: "https://www.youtube.com/watch?v=CCCCCCCCCCC", durationMs: 1000, requestedBy: USER, thumbnailUrl: "" },
      upcoming: [],
      paused: false,
      positionMs: 0,
      loopMode: "LOOP_OFF",
      volume: 100,
    });
    const ok = await send(ctx, "POST", "/api/favorites", fav("https://youtu.be/CCCCCCCCCCC"));
    expect(ok.statusCode).toBe(201);
    expect(ctx.hub.activities(GUILD)).toHaveLength(1);
    expect(ctx.hub.activities(GUILD)[0]).toMatchObject({ kind: "like", title: "Synced Title" });

    // If hub is cleared and getQueue throws, /api/favorites still succeeds with 201
    ctx.hub.clearActivities(GUILD);
    ctx.music.getQueue.mockRejectedValueOnce(new Error("music server down"));
    const resilient = await send(ctx, "POST", "/api/favorites", fav("https://youtu.be/DDDDDDDDDDD"));
    expect(resilient.statusCode).toBe(201);
    expect(ctx.hub.activities(GUILD)).toEqual([]);
  });
});

describe("fakeBackend /dev/activity and clearing", () => {
  const cleanups: (() => Promise<void>)[] = [];
  afterEach(async () => {
    for (const fn of cleanups.splice(0).reverse()) await fn();
  });

  it("emits activity via /dev/activity over SSE and clears on /dev/alone & /dev/server-restart", async () => {
    const b = await startFakeBackend({ port: 0, publicUrl: "http://localhost:5173", log, voice: "same" });
    cleanups.push(() => b.close());
    const base = `http://127.0.0.1:${(b.app.server.address() as AddressInfo).port}`;
    const cookie = `dcdj_session=${signToken({ uid: DEV_USER.id, name: DEV_USER.name, exp: Math.floor(Date.now() / 1000) + 3600 }, "fake-backend-session-secret-0123456789abcdef")}`;

    const abort = new AbortController();
    cleanups.push(async () => abort.abort());
    const sse = await fetch(`${base}/api/g/${DEV_GUILD}/events`, { headers: { cookie }, signal: abort.signal });
    const reader = sse.body!.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    const nextEvent = async (): Promise<{ event: string; data: unknown }> => {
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
        if (done) throw new Error("ended");
        buffer += decoder.decode(value, { stream: true });
      }
    };

    const initial = await nextEvent();
    expect(initial.event).toBe("state");
    expect((initial.data as { state: { voiceChannelName: string; roomActivities: unknown[] } }).state).toMatchObject({
      voiceChannelName: "音樂廳",
      roomActivities: [],
    });

    const emitRes = await b.app.inject({ method: "GET", url: "/dev/activity?kind=like&actor=aiko&title=Blue%20Bird" });
    expect(emitRes.statusCode).toBe(200);
    expect(emitRes.json().activity).toMatchObject({ kind: "like", actor: FAKE_AIKO, title: "Blue Bird" });

    const ev = await nextEvent();
    expect(ev.event).toBe("activity");
    expect((ev.data as { activity: unknown }).activity).toMatchObject({ kind: "like", actor: FAKE_AIKO, title: "Blue Bird" });

    // /dev/alone clears roomActivities
    await b.app.inject({ method: "GET", url: "/dev/alone" });
    const snapAfterAlone = await b.app.inject({ method: "GET", url: `/api/g/${DEV_GUILD}`, headers: { cookie } });
    expect(snapAfterAlone.json().state.roomActivities).toEqual([]);

    await b.app.inject({ method: "GET", url: "/dev/activity?kind=play&actor=dev&title=Track&placement=next&count=3" });
    const beforeRestart = await b.app.inject({ method: "GET", url: `/api/g/${DEV_GUILD}`, headers: { cookie } });
    expect(beforeRestart.json().state.roomActivities[0]).toMatchObject({
      kind: "play",
      actor: { id: DEV_USER.id, name: DEV_USER.name },
      title: "Track",
      placement: "next",
      count: 3,
    });

    await b.app.inject({ method: "GET", url: "/dev/server-restart" });
    const afterRestart = await b.app.inject({ method: "GET", url: `/api/g/${DEV_GUILD}`, headers: { cookie } });
    expect(afterRestart.json().state.roomActivities).toEqual([]);
  });
});
