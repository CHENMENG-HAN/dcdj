import { pino } from "pino";
import { describe, expect, it, vi } from "vitest";
import { Database } from "../database.js";
import type { SubtitleTrack } from "../musicClient.js";
import { LYRICS_CACHE_LIMIT, LyricsCache } from "./cache.js";
import type { GetQuery, LrclibClient, LrclibResult, Priority, SearchQuery } from "./lrclib.js";
import { LyricsService, LyricsTimeoutError, LyricsUnavailableError, NONE_RECHECK_MS, TITLE_ONLY_RECHECK_MS, type LyricsTrack } from "./service.js";
import type { LrclibRecord } from "./types.js";
import type { FetchSubtitleResult } from "./youtube.js";

let nextId = 1;
const rec = (over: Partial<LrclibRecord> = {}): LrclibRecord => ({
  id: nextId++,
  trackName: "Song",
  artistName: "Artist",
  albumName: "Album",
  duration: 200,
  instrumental: false,
  plainLyrics: "plain words",
  syncedLyrics: "[00:01.00]first\n[00:05.00]second",
  ...over,
});
const ok = <T>(value: T): LrclibResult<T> => ({ kind: "ok", value });
const notFound: LrclibResult<never> = { kind: "notFound" };
const failed: LrclibResult<never> = { kind: "error", reason: "HTTP 500" };

const track = (over: Partial<LyricsTrack> = {}): LyricsTrack => ({
  url: "https://y/1",
  title: "Artist - Song (Official Video)",
  durationMs: 200_000,
  artist: "",
  trackName: "",
  album: "",
  channel: "Some Channel",
  ...over,
});

function setup(over: { get?: (q: GetQuery) => Promise<LrclibResult<LrclibRecord>> | LrclibResult<LrclibRecord>; search?: (q: SearchQuery) => Promise<LrclibResult<LrclibRecord[]>> | LrclibResult<LrclibRecord[]> } = {}, limit?: number) {
  const client = {
    get: vi.fn(async (q: GetQuery, _priority?: Priority) => (over.get ? over.get(q) : notFound)),
    search: vi.fn(async (q: SearchQuery, _priority?: Priority) => (over.search ? over.search(q) : ok([] as LrclibRecord[]))),
  } satisfies LrclibClient;
  const db = new Database(":memory:");
  const cache = limit === undefined ? db.lyrics : new LyricsCache((db as unknown as { db: ConstructorParameters<typeof LyricsCache>[0] }).db, limit);
  const clock = { now: 1_000_000 };
  const service = new LyricsService({ client, cache, log: pino({ level: "silent" }), now: () => clock.now });
  return { client, cache, service, clock, db };
}
const wait = { waitMs: 1000 };

describe("lookup order", () => {
  it("step 1: asks /get with the metadata (rounded seconds, album) and stops when it finds", async () => {
    const found = rec();
    const { client, service } = setup({ get: () => ok(found) });
    const res = await service.get(track({ artist: "Artist", trackName: "Song", album: "Album", durationMs: 200_600 }), wait);
    expect(client.get).toHaveBeenCalledTimes(1);
    expect(client.get).toHaveBeenCalledWith({ trackName: "Song", artistName: "Artist", albumName: "Album", durationSec: 201 }, "user");
    expect(client.search).not.toHaveBeenCalled();
    expect(res).toEqual({ status: "synced", lines: [{ timeMs: 1000, text: "first" }, { timeMs: 5000, text: "second" }], match: { trackName: "Song", artistName: "Artist" } });
  });

  it("leaves the duration out when it is unknown", async () => {
    const { client, service } = setup({ get: () => ok(rec()) });
    await service.get(track({ artist: "Artist", trackName: "Song", durationMs: 0 }), wait);
    expect(client.get).toHaveBeenCalledWith({ trackName: "Song", artistName: "Artist", albumName: undefined, durationSec: undefined }, "user");
  });

  it("step 2: falls back to the cleaned title when the metadata finds nothing", async () => {
    const found = rec();
    const { client, service } = setup({ get: (q) => (q.trackName === "Song" && q.artistName === "Artist" && q.albumName === undefined ? ok(found) : notFound) });
    const res = await service.get(track({ artist: "Some Label", trackName: "Song (Single Version)", album: "Hits" }), wait);
    expect(client.get).toHaveBeenCalledTimes(2);
    expect(client.get).toHaveBeenNthCalledWith(1, { trackName: "Song (Single Version)", artistName: "Some Label", albumName: "Hits", durationSec: 200 }, "user");
    expect(client.get).toHaveBeenNthCalledWith(2, { trackName: "Song", artistName: "Artist", albumName: undefined, durationSec: 200 }, "user");
    expect(res.status).toBe("synced");
    expect(client.search).not.toHaveBeenCalled();
  });

  it("step 2 alone when there is no metadata", async () => {
    const { client, service } = setup({ get: () => ok(rec()) });
    await service.get(track(), wait);
    expect(client.get).toHaveBeenCalledTimes(1);
    expect(client.get).toHaveBeenCalledWith({ trackName: "Song", artistName: "Artist", albumName: undefined, durationSec: 200 }, "user");
  });

  it("skips step 2 when the cleaned title says what step 1 asked", async () => {
    const { client, service } = setup();
    await service.get(track({ artist: "artist", trackName: "SONG" }), wait);
    expect(client.get).toHaveBeenCalledTimes(1);
  });

  it("skips step 2 when the title gives no artist and the channel none either", async () => {
    const { client, service } = setup();
    await service.get(track({ title: "Imagine", channel: "" }), wait);
    expect(client.get).not.toHaveBeenCalled();
    expect(client.search).toHaveBeenCalledWith({ q: "Imagine" }, "user");
  });

  it("uses the channel as the artist for step 2", async () => {
    const { client, service } = setup();
    await service.get(track({ title: "Levitating (Official Audio)", channel: "Dua Lipa - Topic" }), wait);
    expect(client.get).toHaveBeenCalledWith({ trackName: "Levitating", artistName: "Dua Lipa", albumName: undefined, durationSec: 200 }, "user");
  });

  it("step 3: searches with track and artist and picks within the duration window", async () => {
    const wrong = rec({ duration: 260 });
    const right = rec({ id: 99, duration: 201 });
    const { client, service } = setup({ search: () => ok([wrong, right]) });
    const res = await service.get(track(), wait);
    expect(client.get).toHaveBeenCalledTimes(1);
    expect(client.search).toHaveBeenCalledWith({ trackName: "Song", artistName: "Artist" }, "user");
    expect(res.status).toBe("synced");
    expect(service["opts"].cache.get("https://y/1")?.lrclibId).toBe(99);
  });

  it("step 3 searches with the metadata when there is some", async () => {
    const { client, service } = setup();
    await service.get(track({ artist: "Meta Artist", trackName: "Meta Song" }), wait);
    expect(client.search).toHaveBeenCalledWith({ trackName: "Meta Song", artistName: "Meta Artist" }, "user");
  });

  it("step 3 with only a title uses q", async () => {
    const { client, service } = setup({ search: () => ok([rec({ trackName: "Imagine", duration: 199 })]) });
    const res = await service.get(track({ title: "Imagine [Lyrics]", channel: "" }), wait);
    expect(client.search).toHaveBeenCalledWith({ q: "Imagine" }, "user");
    expect(res.status).toBe("synced");
  });

  it("step 3 searches by song name only when the artist is just the channel's name", async () => {
    const { client, service } = setup({ search: () => ok([rec({ trackName: "Dynamite", artistName: "BTS", duration: 199 })]) });
    const res = await service.get(track({ title: "Dynamite", channel: "HYBE LABELS", durationMs: 199_000 }), wait);
    expect(client.search).toHaveBeenCalledWith({ q: "Dynamite" }, "user");
    expect(res.status).toBe("synced");
  });

  describe("titles without a plain 'Artist - Song'", () => {
    const hit = (trackName: string, artistName: string, duration: number) => rec({ trackName, artistName, duration });
    const cases: { title: string; channel: string; durationMs: number; found: LrclibRecord; searches: SearchQuery[] }[] = [
      // artist from a quoted title, not the channel
      { title: "BTS (방탄소년단) 'Dynamite' Official MV", channel: "HYBE LABELS", durationMs: 199_000, found: hit("Dynamite", "BTS", 199), searches: [] },
      { title: "【MV】周杰倫 Jay Chou【晴天 Sunny Day】歌詞", channel: "JVR Music", durationMs: 269_000, found: hit("晴天", "周杰倫", 269), searches: [] },
      { title: "【鬼滅の刃】OP 紅蓮華 / LiSA 【歌詞付き】Demon Slayer Opening Full", channel: "アニメ歌詞チャンネル", durationMs: 237_000, found: hit("紅蓮華", "LiSA", 237), searches: [] },
      { title: "鄧紫棋 G.E.M.【光年之外 Light Years Away】Official Music Video", channel: "G.E.M.鄧紫棋", durationMs: 235_000, found: hit("光年之外", "G.E.M.鄧紫棋", 235), searches: [] },
    ];
    it.each(cases)("$title", async ({ title, channel, durationMs, found }) => {
      // LRCLIB knows the song only under the plain name: every exact lookup misses, the search finds it.
      const { client, service } = setup({ search: () => ok([found]) });
      const res = await service.get(track({ title, channel, durationMs }), wait);
      expect(res.status).toBe("synced");
      expect(res.match).toEqual({ trackName: found.trackName, artistName: found.artistName });
      expect(client.get.mock.calls.length + client.search.mock.calls.length).toBeLessThanOrEqual(4);
    });

    it("tries the CJK and the Latin half of a bilingual title, each lookup once", async () => {
      const { client, service } = setup({ get: (q) => (q.trackName === "Sunny Day" && q.artistName === "Jay Chou" ? ok(rec({ trackName: "Sunny Day", artistName: "Jay Chou" })) : notFound) });
      const res = await service.get(track({ title: "周杰倫 Jay Chou【晴天 Sunny Day】", channel: "JVR Music" }), wait);
      expect(client.get.mock.calls.map(([q]) => `${q.artistName}|${q.trackName}`)).toEqual(["周杰倫 Jay Chou|晴天 Sunny Day", "周杰倫|晴天", "Jay Chou|Sunny Day"]);
      expect(client.search).not.toHaveBeenCalled();
      expect(res.status).toBe("synced");
    });

    it("anime 'Song / Artist Show': tries the artist's first word, then searches by song name and accepts the artist by it", async () => {
      const { client, service } = setup({ search: () => ok([rec({ trackName: "紅蓮華", artistName: "LiSA", duration: 237 })]) });
      const res = await service.get(track({ title: "【鬼滅の刃】OP 紅蓮華 / LiSA Demon Slayer Opening Full", channel: "ch", durationMs: 237_000 }), wait);
      expect(client.get.mock.calls.map(([q]) => `${q.artistName}|${q.trackName}`)).toEqual(["LiSA Demon Slayer|紅蓮華", "LiSA|紅蓮華", "OP 紅蓮華|LiSA Demon Slayer"]);
      expect(client.search).toHaveBeenCalledWith({ q: "紅蓮華" }, "user");
      expect(res.match).toEqual({ trackName: "紅蓮華", artistName: "LiSA" });
    });

    it("never needs more than 4 requests, even with metadata and a bilingual title", async () => {
      const { client, service } = setup();
      await service.get(track({ title: "周杰倫 Jay Chou【晴天 Sunny Day】", artist: "Jay Chou", trackName: "Sunny Day" }), wait);
      expect(client.get.mock.calls.length + client.search.mock.calls.length).toBeLessThanOrEqual(4);
      expect(new Set(client.get.mock.calls.map(([q]) => `${q.artistName}|${q.trackName}`)).size).toBe(client.get.mock.calls.length);
    });

    it("checks a /get hit for the swapped \"Song / Artist\" reading like a search hit", async () => {
      const wrong = rec({ trackName: "Completely Unrelated", artistName: "Whoever", duration: 237 });
      const swappedOnly = (q: GetQuery) => (q.trackName === "LiSA Demon Slayer" ? ok(wrong) : notFound);
      const { client, service } = setup({ get: swappedOnly, search: () => ok([]) });
      expect(await service.get(track({ title: "【鬼滅の刃】OP 紅蓮華 / LiSA Demon Slayer Opening Full", channel: "ch", durationMs: 237_000 }), wait)).toEqual({ status: "none" });
      expect(client.search).toHaveBeenCalled(); // the wrong /get hit did not end the lookup
    });

    it("checks the length of a /get hit for a guessed reading too, when it is known", async () => {
      const title = "【鬼滅の刃】OP 紅蓮華 / LiSA Demon Slayer Opening Full";
      const longer = rec({ trackName: "LiSA Demon Slayer", artistName: "OP 紅蓮華", duration: 300 });
      const { service } = setup({ get: (q) => (q.trackName === "LiSA Demon Slayer" ? ok(longer) : notFound) });
      expect(await service.get(track({ title, channel: "ch", durationMs: 237_000 }), wait)).toEqual({ status: "none" });
      // Fitting title and length: accepted.
      const fits = rec({ trackName: "LiSA Demon Slayer", artistName: "OP 紅蓮華", duration: 237 });
      const again = setup({ get: (q) => (q.trackName === "LiSA Demon Slayer" ? ok(fits) : notFound) });
      expect((await again.service.get(track({ title, channel: "ch", durationMs: 237_000 }), wait)).status).toBe("synced");
    });

    it("checks a /get hit for an artist taken from the channel", async () => {
      const other = rec({ trackName: "Another Song Altogether", artistName: "Dua Lipa", duration: 200 });
      const { client, service } = setup({ get: () => ok(other), search: () => ok([]) });
      expect(await service.get(track({ title: "Levitating (Official Audio)", channel: "Dua Lipa - Topic" }), wait)).toEqual({ status: "none" });
      expect(client.search).toHaveBeenCalled();
      const good = setup({ get: () => ok(rec({ trackName: "Levitating", artistName: "Dua Lipa" })) });
      expect((await good.service.get(track({ title: "Levitating (Official Audio)", channel: "Dua Lipa - Topic" }), wait)).status).toBe("synced");
      expect(good.client.search).not.toHaveBeenCalled();
    });

    it("still trusts /get for the metadata and for an artist read from the title", async () => {
      // LRCLIB filed it under another name; /get matched it anyway and nobody second-guesses that.
      const filed = rec({ trackName: "Totally Different Name", duration: 200 });
      const meta = setup({ get: () => ok(filed) });
      expect((await meta.service.get(track({ artist: "Artist", trackName: "Song" }), wait)).status).toBe("synced");
      const fromTitle = setup({ get: () => ok(filed) });
      expect((await fromTitle.service.get(track(), wait)).status).toBe("synced");
    });

    it("does not take a wrong song found by the song-name search", async () => {
      const { service } = setup({ search: () => ok([rec({ trackName: "Something Else Entirely", artistName: "Other", duration: 199 })]) });
      expect(await service.get(track({ title: "Dynamite", channel: "HYBE LABELS", durationMs: 199_000 }), wait)).toEqual({ status: "none" });
    });
  });

  it("is 'none' when search finds nothing that fits (wrong length)", async () => {
    const { service } = setup({ search: () => ok([rec({ duration: 300 })]) });
    expect(await service.get(track(), wait)).toEqual({ status: "none" });
  });

  it("ignores a /get record that has no lyrics at all and moves on", async () => {
    const empty = rec({ plainLyrics: null, syncedLyrics: null });
    const { client, service } = setup({ get: () => ok(empty) });
    expect(await service.get(track({ artist: "Artist", trackName: "Other" }), wait)).toEqual({ status: "none" });
    expect(client.search).toHaveBeenCalled();
  });
});

describe("results", () => {
  it("plain lyrics", async () => {
    const { service } = setup({ get: () => ok(rec({ syncedLyrics: null })) });
    expect(await service.get(track(), wait)).toEqual({ status: "plain", plain: "plain words", match: { trackName: "Song", artistName: "Artist" } });
  });

  it("instrumental", async () => {
    const { service } = setup({ get: () => ok(rec({ instrumental: true, plainLyrics: null, syncedLyrics: null })) });
    expect(await service.get(track(), wait)).toEqual({ status: "instrumental", match: { trackName: "Song", artistName: "Artist" } });
  });

  it("LRC with no usable lines degrades to plain", async () => {
    const { service, cache } = setup({ get: () => ok(rec({ syncedLyrics: "[ar:Someone]\njust words" })) });
    expect((await service.get(track(), wait)).status).toBe("plain");
    expect(cache.get("https://y/1")?.status).toBe("plain");
  });

  it("LRC with no usable lines and no plain text is 'none'", async () => {
    const { service } = setup({ get: () => ok(rec({ plainLyrics: null, syncedLyrics: "[ar:Someone]" })), search: () => ok([]) });
    expect(await service.get(track(), wait)).toEqual({ status: "none" });
  });

  it("not found anywhere is 'none'", async () => {
    const { service } = setup();
    expect(await service.get(track(), wait)).toEqual({ status: "none" });
  });
});

describe("caching", () => {
  it("serves found lyrics from the cache without asking again, forever", async () => {
    const { client, service, clock } = setup({ get: () => ok(rec()) });
    await service.get(track(), wait);
    clock.now += 400 * 24 * 60 * 60 * 1000;
    expect((await service.get(track(), wait)).status).toBe("synced");
    expect(client.get).toHaveBeenCalledTimes(1);
  });

  it("serves lyrics found earlier by another process from the database", async () => {
    const { client, service, cache } = setup();
    cache.put({ url: "https://y/1", status: "plain", lrclibId: 5, trackName: "S", artistName: "A", synced: null, plain: "hello", fetchedAt: 1, recheckAfterMs: null });
    expect(await service.get(track(), wait)).toEqual({ status: "plain", plain: "hello", match: { trackName: "S", artistName: "A" } });
    expect(client.get).not.toHaveBeenCalled();
  });

  it("remembers 'none' for 7 days, then asks again", async () => {
    const { client, service, clock } = setup();
    await service.get(track(), wait);
    const calls = client.get.mock.calls.length + client.search.mock.calls.length;
    clock.now += NONE_RECHECK_MS - 1;
    await service.get(track(), wait);
    expect(client.get.mock.calls.length + client.search.mock.calls.length).toBe(calls);
    clock.now += 1;
    await service.get(track(), wait);
    expect(client.get.mock.calls.length + client.search.mock.calls.length).toBe(calls * 2);
  });

  it("a title-only lookup's 'none' is asked again after an hour, one with an artist, song or channel is not", async () => {
    const titleOnly = { artist: "", trackName: "", channel: "" };
    const count = (c: ReturnType<typeof setup>) => c.client.get.mock.calls.length + c.client.search.mock.calls.length;
    const a = setup();
    await a.service.get(track({ ...titleOnly }), wait);
    const calls = count(a);
    a.clock.now += TITLE_ONLY_RECHECK_MS - 1;
    await a.service.get(track({ ...titleOnly }), wait);
    expect(count(a)).toBe(calls);
    a.clock.now += 1;
    await a.service.get(track({ ...titleOnly }), wait);
    expect(count(a)).toBeGreaterThan(calls);

    for (const extra of [{ channel: "Some Channel" }, { artist: "A" }, { trackName: "T" }]) {
      const b = setup();
      await b.service.get(track({ ...titleOnly, ...extra }), wait);
      expect(b.cache.get("https://y/1")?.recheckAfterMs).toBeNull();
      b.clock.now += TITLE_ONLY_RECHECK_MS;
      const before = count(b);
      await b.service.get(track({ ...titleOnly, ...extra }), wait);
      expect(count(b)).toBe(before);
    }
  });

  it("a title-only lookup that finds lyrics keeps them for good", async () => {
    const { service, cache, clock } = setup({ get: () => ok(rec()) });
    await service.get(track({ artist: "", trackName: "", channel: "" }), wait);
    expect(cache.get("https://y/1")).toMatchObject({ status: "synced", recheckAfterMs: null });
    clock.now += NONE_RECHECK_MS * 10;
    expect((await service.get(track(), wait)).status).toBe("synced");
  });

  it("a recheck that now finds lyrics replaces the 'none'", async () => {
    let have = false;
    const { service, clock } = setup({ get: () => (have ? ok(rec()) : notFound) });
    expect((await service.get(track(), wait)).status).toBe("none");
    have = true;
    clock.now += NONE_RECHECK_MS;
    expect((await service.get(track(), wait)).status).toBe("synced");
  });

  it("never caches errors: not 5xx, not 429, not network failures", async () => {
    let n = 0;
    const { client, service, cache } = setup({ get: () => (n++ === 0 ? failed : ok(rec())) });
    await expect(service.get(track(), wait)).rejects.toBeInstanceOf(LyricsUnavailableError);
    expect(cache.get("https://y/1")).toBeNull();
    expect((await service.get(track(), wait)).status).toBe("synced");
    expect(client.get).toHaveBeenCalledTimes(2);
  });

  it("an error in the search step is not cached either, even though /get said not found", async () => {
    const { service, cache } = setup({ search: () => failed });
    await expect(service.get(track(), wait)).rejects.toThrow(/HTTP 500/);
    expect(cache.get("https://y/1")).toBeNull();
  });

  it("stops at the first error instead of trying further steps", async () => {
    const { client, service } = setup({ get: () => failed });
    await expect(service.get(track({ artist: "A", trackName: "B" }), wait)).rejects.toBeInstanceOf(LyricsUnavailableError);
    expect(client.get).toHaveBeenCalledTimes(1);
    expect(client.search).not.toHaveBeenCalled();
  });

  it("never evicts reported rows and does not count them against the cap", () => {
    const { cache } = setup({}, 2);
    const row = (url: string, status: "none" | "reported", fetchedAt: number) => ({ url, status, lrclibId: null, trackName: "", artistName: "", synced: null, plain: null, fetchedAt, recheckAfterMs: null });
    cache.put(row("r", "reported", 1));
    for (let i = 1; i <= 4; i++) cache.put(row(`u${i}`, "none", 10 + i));
    expect(["r", "u1", "u2", "u3", "u4"].map((u) => cache.get(u) !== null)).toEqual([true, false, false, true, true]);
  });

  it("keeps at most 20 000 rows, dropping the oldest", () => {
    expect(LYRICS_CACHE_LIMIT).toBe(20_000);
    const { cache } = setup({}, 3);
    for (let i = 1; i <= 5; i++) cache.put({ url: `u${i}`, status: "none", lrclibId: null, trackName: "", artistName: "", synced: null, plain: null, fetchedAt: i * 10, recheckAfterMs: null });
    expect(cache.count()).toBe(3);
    expect([1, 2, 3, 4, 5].map((i) => cache.get(`u${i}`) !== null)).toEqual([false, false, true, true, true]);
    // Re-fetching an old song makes it new again.
    cache.put({ url: "u3", status: "none", lrclibId: null, trackName: "", artistName: "", synced: null, plain: null, fetchedAt: 100, recheckAfterMs: null });
    cache.put({ url: "u6", status: "none", lrclibId: null, trackName: "", artistName: "", synced: null, plain: null, fetchedAt: 110, recheckAfterMs: null });
    expect([3, 4, 5, 6].map((i) => cache.get(`u${i}`) !== null)).toEqual([true, false, true, true]);
  });
});

describe("report", () => {
  it("replaces found lyrics with 'reported' (shown as none) and never asks again", async () => {
    const { client, service, cache, clock } = setup({ get: () => ok(rec()) });
    await service.get(track(), wait);
    service.report("https://y/1");
    expect(cache.get("https://y/1")).toMatchObject({ status: "reported", synced: null, plain: null });
    expect(await service.get(track(), wait)).toEqual({ status: "none" });
    clock.now += 400 * 24 * 60 * 60 * 1000;
    expect(await service.get(track(), wait)).toEqual({ status: "none" });
    expect(client.get).toHaveBeenCalledTimes(1);
  });

  it("works for a song that was never looked up", async () => {
    const { client, service } = setup({ get: () => ok(rec()) });
    service.report("https://y/9");
    expect(await service.get(track({ url: "https://y/9" }), wait)).toEqual({ status: "none" });
    expect(client.get).not.toHaveBeenCalled();
  });

  it("wins over a lookup that finishes afterwards", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const { service, cache } = setup({ get: async () => (await gate, ok(rec())) });
    const pending = service.get(track(), wait);
    service.report("https://y/1");
    release();
    expect(await pending).toEqual({ status: "none" });
    expect(cache.get("https://y/1")?.status).toBe("reported");
  });
});

describe("prefetch that outlives its track, and priorities", () => {
  /** A client whose /get answers "not found" only when released, one request at a time. */
  function gated(over: Parameters<typeof setup>[0] = {}) {
    const releases: (() => void)[] = [];
    const ctx = setup({ get: () => new Promise<LrclibResult<LrclibRecord>>((resolve) => releases.push(() => resolve(notFound))), ...over });
    const next = async () => {
      await vi.waitFor(() => expect(releases.length).toBeGreaterThan(0));
      releases.shift()!();
    };
    return { ...ctx, next };
  }

  it("stops before its next request and caches nothing once the track is no longer current", async () => {
    let current = true;
    const { client, service, cache, next } = gated();
    service.prefetch(track(), () => current);
    await vi.waitFor(() => expect(client.get).toHaveBeenCalledTimes(1));
    current = false;
    await next(); // the first request is answered "not found", the second never goes out
    await new Promise((r) => setTimeout(r, 5));
    expect(client.get).toHaveBeenCalledTimes(1);
    expect(client.search).not.toHaveBeenCalled();
    expect(cache.get("https://y/1")).toBeNull();
  });

  it("a track that is still current is looked up to the end", async () => {
    const { client, service, cache } = setup({ get: () => notFound, search: () => ok([]) });
    service.prefetch(track(), () => true);
    await vi.waitFor(() => expect(cache.get("https://y/1")?.status).toBe("none"));
    expect(client.search).toHaveBeenCalled();
  });

  it("a viewer asking for the same url keeps the lookup alive", async () => {
    let current = true;
    const { client, service, cache, next } = gated({ search: () => ok([]) });
    service.prefetch(track(), () => current);
    await vi.waitFor(() => expect(client.get).toHaveBeenCalledTimes(1));
    current = false;
    const viewer = service.get(track(), wait);
    await next();
    expect((await viewer).status).toBe("none");
    expect(cache.get("https://y/1")?.status).toBe("none");
  });

  it("a viewer asking after the lookup was abandoned starts a new one", async () => {
    let current = true;
    const { client, service, next } = gated({ search: () => ok([]) });
    service.prefetch(track(), () => current);
    await vi.waitFor(() => expect(client.get).toHaveBeenCalledTimes(1));
    current = false;
    await next(); // the abandoned prefetch drops out here
    await new Promise((r) => setTimeout(r, 5));
    const viewer = service.get(track(), wait);
    await vi.waitFor(() => expect(client.get).toHaveBeenCalledTimes(2));
    await next();
    expect((await viewer).status).toBe("none");
  });

  it("prefetch requests go out as background, viewer ones as user, and a viewer joining promotes the rest", async () => {
    const { client, service, next } = gated({ search: () => ok([]) });
    service.prefetch(track());
    await vi.waitFor(() => expect(client.get).toHaveBeenCalledTimes(1));
    expect(client.get.mock.calls[0]![1]).toBe("background");
    const viewer = service.get(track(), wait);
    await next();
    await viewer;
    expect(client.search.mock.calls[0]![1]).toBe("user");

    const alone = gated();
    void alone.service.get(track({ url: "https://y/2" }), { waitMs: 5 }).catch(() => undefined);
    await vi.waitFor(() => expect(alone.client.get).toHaveBeenCalledTimes(1));
    expect(alone.client.get.mock.calls[0]![1]).toBe("user");
  });
});

describe("in-flight sharing, prefetch and waiting", () => {
  it("one lookup per url at a time, shared by everybody asking", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const { client, service } = setup({ get: async () => (await gate, ok(rec())) });
    const a = service.get(track(), wait);
    const b = service.get(track(), wait);
    service.prefetch(track());
    release();
    expect((await a).status).toBe("synced");
    expect((await b).status).toBe("synced");
    expect(client.get).toHaveBeenCalledTimes(1);
  });

  it("different urls are looked up separately", async () => {
    const { client, service } = setup({ get: () => ok(rec()) });
    await Promise.all([service.get(track({ url: "a" }), wait), service.get(track({ url: "b" }), wait)]);
    expect(client.get).toHaveBeenCalledTimes(2);
  });

  it("prefetch fills the cache in the background and never throws", async () => {
    const { client, service, cache } = setup({ get: () => ok(rec()) });
    service.prefetch(track());
    await vi.waitFor(() => expect(cache.get("https://y/1")?.status).toBe("synced"));
    expect(client.get).toHaveBeenCalledTimes(1);

    const broken = setup({ get: () => failed });
    expect(() => broken.service.prefetch(track())).not.toThrow();
    await vi.waitFor(() => expect(broken.client.get).toHaveBeenCalled());
  });

  it("get times out with LyricsTimeoutError, but the lookup finishes and is cached", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const { service, cache } = setup({ get: async () => (await gate, ok(rec())) });
    await expect(service.get(track(), { waitMs: 10 })).rejects.toBeInstanceOf(LyricsTimeoutError);
    expect(cache.get("https://y/1")).toBeNull();
    release();
    await vi.waitFor(() => expect(cache.get("https://y/1")?.status).toBe("synced"));
    expect((await service.get(track(), { waitMs: 10 })).status).toBe("synced");
  });

  it("allows a new lookup after one failed", async () => {
    let n = 0;
    const { client, service } = setup({ get: () => (n++ === 0 ? failed : notFound) });
    await expect(service.get(track(), wait)).rejects.toBeInstanceOf(LyricsUnavailableError);
    expect((await service.get(track(), wait)).status).toBe("none");
    expect(client.get).toHaveBeenCalledTimes(2);
  });
});

describe("multi-source YouTube CC + LRCLIB", () => {
  const ytTracks = [
    { lang: "en", name: "English", url: "https://www.youtube.com/api/timedtext?v=1&lang=en", ext: "json3" },
    { lang: "zh-Hant", name: "繁體中文", url: "https://www.youtube.com/api/timedtext?v=1&lang=zh-Hant", ext: "json3" },
  ];

  function setupMulti(over: {
    get?: (q: GetQuery) => LrclibResult<LrclibRecord>;
    search?: (q: SearchQuery) => LrclibResult<LrclibRecord[]>;
    list?: (url: string) => Promise<SubtitleTrack[]>;
    fetch?: (t: SubtitleTrack) => Promise<FetchSubtitleResult>;
  } = {}) {
    const client = {
      get: vi.fn(async (q: GetQuery) => (over.get ? over.get(q) : notFound)),
      search: vi.fn(async (q: SearchQuery) => (over.search ? over.search(q) : ok([] as LrclibRecord[]))),
    } satisfies LrclibClient;
    const db = new Database(":memory:");
    const clock = { now: 1_000_000 };
    const list = vi.fn(over.list ?? (async () => ytTracks));
    const fetch = vi.fn(over.fetch ?? (async (t): Promise<FetchSubtitleResult> => ({
      kind: "ok",
      lines: [{ timeMs: 1000, text: `${t.lang} 1` }, { timeMs: 5000, text: `${t.lang} 2` }],
    })));
    const service = new LyricsService({
      client,
      cache: db.lyrics,
      log: pino({ level: "silent" }),
      now: () => clock.now,
      subtitles: { list, fetch },
    });
    return { client, cache: db.lyrics, service, list, fetch, clock };
  }

  it("prefers LRCLIB synced over YouTube CC by default, listing all in available", async () => {
    const { service, fetch } = setupMulti({ get: () => ok(rec()) });
    const res = await service.get(track(), { ...wait, locale: "zh-TW" });
    expect(res.status).toBe("synced");
    expect(res.source).toBe("lrclib");
    expect(res.available).toEqual([
      { source: "lrclib", label: "LRCLIB" },
      { source: "youtube", lang: "en", label: "English" },
      { source: "youtube", lang: "zh-Hant", label: "繁體中文" },
    ]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("falls back to YouTube CC in viewer locale when LRCLIB is none or plain", async () => {
    const noneCase = setupMulti({ get: () => notFound });
    const res1 = await noneCase.service.get(track(), { ...wait, locale: "zh-TW" });
    expect(res1).toMatchObject({
      status: "synced",
      source: "youtube",
      lang: "zh-Hant",
      lines: [{ timeMs: 1000, text: "zh-Hant 1" }, { timeMs: 5000, text: "zh-Hant 2" }],
    });
    expect(res1.available).toEqual([
      { source: "youtube", lang: "en", label: "English" },
      { source: "youtube", lang: "zh-Hant", label: "繁體中文" },
    ]);

    const plainCase = setupMulti({ get: () => ok(rec({ syncedLyrics: null, plainLyrics: "plain" })) });
    const res2 = await plainCase.service.get(track(), { ...wait, locale: "en" });
    expect(res2).toMatchObject({ status: "synced", source: "youtube", lang: "en" });
    expect(res2.available?.map((a) => a.source)).toEqual(["lrclib", "youtube", "youtube"]);
  });

  it("caches 'none' when HTTP 200 has <2 usable lines and tries next available track once", async () => {
    const { service, cache } = setupMulti({
      fetch: async (t): Promise<FetchSubtitleResult> =>
        t.lang === "zh-Hant" ? { kind: "empty" } : { kind: "ok", lines: [{ timeMs: 1000, text: "en 1" }, { timeMs: 3000, text: "en 2" }] },
    });
    const res = await service.get(track(), { ...wait, locale: "zh-TW" });
    expect(res).toMatchObject({ status: "synced", source: "youtube", lang: "en" });
    expect(cache.getTrack("https://y/1", "zh-Hant")?.status).toBe("none");
  });

  it("does NOT cache 'none' on transient HTTP/network error", async () => {
    let fail = true;
    const { service, cache } = setupMulti({
      fetch: async (): Promise<FetchSubtitleResult> =>
        fail ? { kind: "error" } : { kind: "ok", lines: [{ timeMs: 1000, text: "ok 1" }, { timeMs: 3000, text: "ok 2" }] },
    });
    const failedRes = await service.get(track(), { ...wait, source: "youtube", lang: "zh-Hant" });
    expect(failedRes.status).toBe("none");
    expect(cache.getTrack("https://y/1", "zh-Hant")).toBeNull();

    fail = false;
    const recovered = await service.get(track(), { ...wait, source: "youtube", lang: "zh-Hant" });
    expect(recovered).toMatchObject({ status: "synced", source: "youtube", lang: "zh-Hant" });
  });

  it("refreshes cached meta once when a cached timedtext URL fails with an error, and succeeds with the fresh URL", async () => {
    const stale = { lang: "zh-Hant", name: "繁體中文", url: "https://www.youtube.com/api/timedtext?v=1&expire=old", ext: "json3" };
    const fresh = { lang: "zh-Hant", name: "繁體中文", url: "https://www.youtube.com/api/timedtext?v=1&expire=new", ext: "json3" };
    const { service, cache, list, fetch } = setupMulti({
      list: async () => [fresh],
      fetch: async (t): Promise<FetchSubtitleResult> =>
        t.url.includes("expire=old")
          ? { kind: "error" }
          : { kind: "ok", lines: [{ timeMs: 1000, text: "fresh 1" }, { timeMs: 3000, text: "fresh 2" }] },
    });
    cache.putMeta("https://y/1", [stale], 999_000);

    const res = await service.get(track(), { ...wait, source: "youtube", lang: "zh-Hant" });
    expect(res).toMatchObject({
      status: "synced",
      source: "youtube",
      lang: "zh-Hant",
      lines: [{ timeMs: 1000, text: "fresh 1" }, { timeMs: 3000, text: "fresh 2" }],
    });
    expect(list).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(cache.getMeta("https://y/1")?.tracks).toEqual([fresh]);
  });

  it("supports explicit source and lang switching", async () => {
    const { service } = setupMulti({ get: () => ok(rec({ syncedLyrics: null, plainLyrics: "plain text" })) });
    const yt = await service.get(track(), { ...wait, source: "youtube", lang: "zh-Hant" });
    expect(yt).toMatchObject({ status: "synced", source: "youtube", lang: "zh-Hant" });
    const lrclib = await service.get(track(), { ...wait, source: "lrclib" });
    expect(lrclib).toMatchObject({ status: "plain", source: "lrclib", plain: "plain text" });
  });

  it("tracks per-source reports and falls back to remaining sources", async () => {
    const { service } = setupMulti({ get: () => ok(rec()) });
    expect((await service.get(track(), { ...wait, locale: "zh-TW" })).source).toBe("lrclib");

    service.report("https://y/1", "lrclib");
    const afterLrclib = await service.get(track(), { ...wait, locale: "zh-TW" });
    expect(afterLrclib).toMatchObject({ status: "synced", source: "youtube", lang: "zh-Hant" });
    expect(afterLrclib.available).toEqual([
      { source: "youtube", lang: "en", label: "English" },
      { source: "youtube", lang: "zh-Hant", label: "繁體中文" },
    ]);

    service.report("https://y/1", "youtube", "zh-Hant");
    const afterZh = await service.get(track(), { ...wait, locale: "zh-TW" });
    expect(afterZh).toMatchObject({ status: "synced", source: "youtube", lang: "en" });

    service.report("https://y/1", "youtube", "en");
    const afterAll = await service.get(track(), { ...wait, locale: "zh-TW" });
    expect(afterAll).toEqual({ status: "none", available: [] });
  });

  it("prefetch discovers YouTube CC tracks when LRCLIB is not synced", async () => {
    const { service, list, cache } = setupMulti({ get: () => notFound });
    service.prefetch(track(), () => true);
    await vi.waitFor(() => expect(list).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(cache.getMeta("https://y/1")?.tracks).toHaveLength(2));
  });
});
