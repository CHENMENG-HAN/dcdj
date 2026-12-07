import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import Fastify from "fastify";
import { describe, expect, it } from "vitest";
import type { MusicEvent } from "../musicClient.js";
import { fakeCover, fakeSpotify, SimulatedMusic } from "./fakeBackend.js";
import { registerStatic } from "./static.js";

const G = "g1";

function sim() {
  let t = 1_000_000;
  const music = new SimulatedMusic(() => t);
  const events: MusicEvent[] = [];
  music.onEvent = (e) => events.push(e);
  return { music, events, advance: (ms: number) => void (t += ms), tick: () => (music as unknown as { checkEnds(): void }).checkEnds() };
}

describe("SimulatedMusic (the dev/smoke-test player)", () => {
  it("starts playing the first track and queues the rest", async () => {
    const { music } = sim();
    expect((await music.play(G, "祈りの唄", "u")).position).toBe(0);
    expect((await music.play(G, "Lofi Hip Hop Mix - Beats to Relax", "u")).position).toBe(1);
    const q = await music.getQueue(G);
    expect(q.current?.title).toBe("祈りの唄");
    expect(q.upcoming.map((t) => t.title)).toEqual(["Lofi Hip Hop Mix - Beats to Relax"]);
  });

  it("advances the position with the clock, and freezes it while paused", async () => {
    const { music, advance } = sim();
    await music.play(G, "祈りの唄", "u");
    advance(5_000);
    expect((await music.getQueue(G)).positionMs).toBe(5_000);
    await music.pause(G);
    advance(60_000);
    expect((await music.getQueue(G)).positionMs).toBe(5_000);
    await music.resume(G);
    advance(1_000);
    expect((await music.getQueue(G)).positionMs).toBe(6_000);
  });

  it("moves on when a track ends, honouring the loop mode", async () => {
    const { music, advance, tick } = sim();
    await music.play(G, "Short test clip (20s)", "u");
    await music.play(G, "祈りの唄", "u");
    advance(20_000);
    tick();
    expect((await music.getQueue(G)).current?.title).toBe("祈りの唄");

    await music.setLoop(G, "LOOP_TRACK");
    advance(264_000);
    tick();
    expect((await music.getQueue(G)).current?.title).toBe("祈りの唄"); // replayed
  });

  it("skip and stop emit the right events and go idle", async () => {
    const { music, events } = sim();
    await music.play(G, "祈りの唄", "u");
    await music.skip(G);
    expect(events.some((e) => e.trackEnded?.reason === "SKIPPED")).toBe(true);
    expect(events.at(-1)?.queueEmpty).toBeDefined();

    await music.play(G, "祈りの唄", "u");
    await music.play(G, "Short test clip (20s)", "u");
    await music.stop(G);
    expect((await music.getQueue(G)).upcoming).toHaveLength(0);
    expect((await music.getQueue(G)).current).toBeUndefined();
  });

  it("validates seek and remove like the real server", async () => {
    const { music } = sim();
    await expect(music.seek(G, 1000)).rejects.toMatchObject({ details: "nothing is playing" });
    await music.play(G, "Short test clip (20s)", "u");
    await expect(music.seek(G, 20_000)).rejects.toMatchObject({ details: expect.stringContaining("past the end") });
    await music.seek(G, 10_000);
    expect((await music.getQueue(G)).positionMs).toBe(10_000);
    await expect(music.removeTrack(G, 1)).rejects.toMatchObject({ details: "no track at that position" });
  });

  it("moves queued tracks like the real server", async () => {
    const { music, events } = sim();
    await music.play(G, "lofi", "u");
    await music.play(G, "Short test clip (20s)", "u");
    await music.play(G, "祈りの唄", "u");
    const ids = async () => (await music.getQueue(G)).upcoming.map((t) => t.id);
    const [a, b] = await ids();
    const before = events.filter((e) => e.queueChanged).length;
    await music.moveTrack(G, 2, 1);
    expect(await ids()).toEqual([b, a]);
    expect(events.filter((e) => e.queueChanged)).toHaveLength(before + 1);
    await music.moveTrack(G, 1, 1); // no-op: no event
    expect(events.filter((e) => e.queueChanged)).toHaveLength(before + 1);
    await expect(music.moveTrack(G, 1, 3)).rejects.toMatchObject({ details: "no track at that position" });
    await expect(music.moveTrack(G, 0, 1)).rejects.toMatchObject({ details: "no track at that position" });
  });

  it("search supports the failure and empty cases the UI must handle", async () => {
    const { music } = sim();
    await expect(music.search("error")).rejects.toBeTruthy();
    expect(await music.search("none")).toEqual([]);
    const lofi = await music.search("lofi");
    expect(lofi.length).toBeGreaterThan(5);
    expect(lofi.length).toBeLessThanOrEqual(10);
    expect(await music.search("lofi", 3)).toHaveLength(3);
  });
});

describe("serving the built frontend", () => {
  function buildDir() {
    const dir = mkdtempSync(path.join(tmpdir(), "dcdj-static-"));
    mkdirSync(path.join(dir, "assets"));
    writeFileSync(path.join(dir, "index.html"), "<!doctype html><title>app</title>");
    writeFileSync(path.join(dir, "assets", "app-abc123.js"), "console.log(1)");
    writeFileSync(path.join(dir, "theme-init.js"), "// theme");
    writeFileSync(path.join(dir, "favicon.svg"), "<svg/>");
    return dir;
  }

  it("does nothing when there is no build, so the API can run on its own", async () => {
    const app = Fastify();
    expect(await registerStatic(app, path.join(tmpdir(), "definitely-missing-dir"))).toBe(false);
  });

  it("serves the app shell for client routes but never rewrites API, auth or file requests", async () => {
    const app = Fastify();
    expect(await registerStatic(app, buildDir())).toBe(true);

    const home = await app.inject({ method: "GET", url: "/" });
    expect(home.statusCode).toBe(200);
    expect(home.headers["cache-control"]).toBe("no-cache");

    const deepLink = await app.inject({ method: "GET", url: "/g/111111111111111111" });
    expect(deepLink.statusCode).toBe(200);
    expect(deepLink.body).toContain("<title>app</title>");

    const asset = await app.inject({ method: "GET", url: "/assets/app-abc123.js" });
    expect(asset.headers["cache-control"]).toContain("immutable");

    // Files that live at the root (not just under /assets) must be served as files, not as the shell.
    for (const [url, body] of [["/theme-init.js", "// theme"], ["/favicon.svg", "<svg/>"]] as const) {
      const file = await app.inject({ method: "GET", url });
      expect(file.statusCode, url).toBe(200);
      expect(file.body, url).toBe(body);
      expect(file.headers["cache-control"], url).toBe("no-cache");
    }

    for (const url of ["/api/nope", "/auth/nope", "/missing.js"]) {
      const res = await app.inject({ method: "GET", url });
      expect(res.statusCode, url).toBe(404);
      expect(res.body, url).not.toContain("<title>");
    }
    expect((await app.inject({ method: "POST", url: "/g/1" })).statusCode).toBe(404);
  });
});

describe("SimulatedMusic: placement, clear, jump", () => {
  const titles = async (music: SimulatedMusic) => (await music.getQueue(G)).upcoming.map((t) => t.title);

  async function playing() {
    const s = sim();
    await s.music.play(G, "Short test clip (20s)", "u");
    await s.music.play(G, "Lofi Hip Hop Mix - Beats to Relax", "u");
    await s.music.play(G, "祈りの唄", "u");
    return s;
  }

  it("places a track at the end, next, or now", async () => {
    const { music, events } = await playing();
    expect((await music.play(G, "first", "u", "PLACEMENT_NEXT")).position).toBe(1);
    expect(await titles(music)).toEqual(["first", "Lofi Hip Hop Mix - Beats to Relax", "祈りの唄"]);
    expect((await music.play(G, "last", "u", "PLACEMENT_END")).position).toBe(4);

    events.length = 0;
    expect((await music.play(G, "now", "u", "PLACEMENT_NOW")).position).toBe(0);
    const q = await music.getQueue(G);
    expect(q.current?.title).toBe("now");
    expect(events.some((e) => e.trackEnded?.reason === "SKIPPED")).toBe(true);
    expect(q.upcoming[0]?.title).toBe("first");
  });

  it("clears the upcoming tracks and returns them, leaving the current one playing", async () => {
    const { music } = await playing();
    const { cleared } = await music.clearQueue(G);
    expect(cleared.map((t) => t.title)).toEqual(["Lofi Hip Hop Mix - Beats to Relax", "祈りの唄"]);
    const q = await music.getQueue(G);
    expect(q.upcoming).toEqual([]);
    expect(q.current?.title).toBe("Short test clip (20s)");
    expect((await music.clearQueue(G)).cleared).toEqual([]);
  });

  it("enqueues described tracks (restore after a clear) keeping requester and search query, with fresh ids", async () => {
    const { music } = await playing();
    const { cleared } = await music.clearQueue(G);
    const r = await music.enqueueTracks(G, cleared, "PLACEMENT_END", "");
    expect(r).toMatchObject({ added: 2, position: 1 });
    const q = await music.getQueue(G);
    expect(q.upcoming.map((t) => t.title)).toEqual(cleared.map((t) => t.title));
    expect(q.upcoming.map((t) => t.id)).not.toEqual(cleared.map((t) => t.id));
    const spotify = await fakeSpotify.resolve({ kind: "track", id: "abcdefghij1234567890ab" }, "u");
    await music.enqueueTracks(G, spotify.tracks, "PLACEMENT_NEXT", "");
    expect((await music.getQueue(G)).upcoming[0]).toMatchObject({ requestedBy: "u", searchQuery: "Fake Artist Fake Spotify Song" });
  });

  it("jumps to a queued track: it starts, the old one ends as SKIPPED, the rest keeps its order", async () => {
    const { music, events } = await playing();
    events.length = 0;
    const { track } = await music.playQueued(G, 2);
    expect(track.title).toBe("祈りの唄");
    const q = await music.getQueue(G);
    expect(q.current?.title).toBe("祈りの唄");
    expect(q.upcoming.map((t) => t.title)).toEqual(["Lofi Hip Hop Mix - Beats to Relax"]);
    expect(events.find((e) => e.trackEnded)?.trackEnded?.reason).toBe("SKIPPED");
    await expect(music.playQueued(G, 5)).rejects.toMatchObject({ details: "no track at that position" });
  });
});

describe("fake Spotify and covers", () => {
  it("returns made-up tracks with i.scdn.co artwork and a skipped entry for playlists", async () => {
    const track = await fakeSpotify.resolve({ kind: "track", id: "abcdefghij1234567890ab" }, "u");
    expect(track.tracks).toHaveLength(1);
    const album = await fakeSpotify.resolve({ kind: "album", id: "abcdefghij1234567890ab" }, "u");
    expect(album).toMatchObject({ title: "Fake Album", skipped: 0 });
    expect(album.tracks.length).toBeGreaterThan(1);
    const playlist = await fakeSpotify.resolve({ kind: "playlist", id: "abcdefghij1234567890ab" }, "u");
    expect(playlist.skipped).toBe(1);
    for (const t of playlist.tracks) expect(new URL(t.thumbnailUrl).hostname).toBe("i.scdn.co");
  });

  it("draws a cover for i.scdn.co URLs", async () => {
    const a = await fakeCover(new URL("https://i.scdn.co/image/fakeone"));
    const b = await fakeCover(new URL("https://i.scdn.co/image/faketwo"));
    expect(a?.type).toBe("image/svg+xml");
    expect(a?.body.toString()).not.toBe(b?.body.toString()); // different hue per cover
  });
});

describe("SimulatedMusic: M8 additions", () => {
  it("starts an enqueued track at the requested position", async () => {
    const { music, advance } = sim();
    await music.enqueueTracks(G, [{ id: "", title: "X", url: "https://example.test/x", durationMs: 100_000, requestedBy: "u", thumbnailUrl: "" }], "PLACEMENT_END", "", 30_000);
    advance(1_000);
    expect((await music.getQueue(G)).positionMs).toBe(31_000);
  });

  it("previous restarts after 3 s or with no earlier track, otherwise goes back", async () => {
    const { music, advance } = sim();
    await music.play(G, "祈りの唄", "u");
    await music.play(G, "Short test clip (20s)", "u");
    expect(await music.previous(G)).toMatchObject({ restarted: true }); // no earlier track
    await music.skip(G);
    expect((await music.getQueue(G)).current?.title).toBe("Short test clip (20s)");
    advance(1_000);
    const back = await music.previous(G);
    expect(back).toMatchObject({ restarted: false, track: { title: "祈りの唄" } });
    const q = await music.getQueue(G);
    expect(q.current?.title).toBe("祈りの唄");
    expect(q.upcoming.map((t) => t.title)).toEqual(["Short test clip (20s)"]);
    advance(4_000);
    expect((await music.previous(G)).restarted).toBe(true);
  });

  it("previous with nothing playing is a precondition error", async () => {
    const { music } = sim();
    await expect(music.previous(G)).rejects.toMatchObject({ details: "nothing is playing" });
  });
});
