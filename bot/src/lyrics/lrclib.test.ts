import { describe, expect, it, vi } from "vitest";
import { createLrclibClient, parseRetryAfter, toRecord } from "./lrclib.js";

const UA = "dcdj/1.2.3 (+https://example.test/dcdj)";
const raw = (over: Record<string, unknown> = {}) => ({
  id: 7,
  trackName: "Song",
  artistName: "Artist",
  albumName: "Album",
  duration: 200.4,
  instrumental: false,
  plainLyrics: "la",
  syncedLyrics: "[00:01.00]la",
  ...over,
});
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", ...headers } });

function setup(handler: (url: URL, init: RequestInit) => Response | Promise<Response>, extra: Parameters<typeof createLrclibClient>[0] extends infer O ? Partial<O> : never = {}) {
  const calls: { url: URL; init: RequestInit }[] = [];
  const fetchImpl = vi.fn(async (input: URL | string | Request, init?: RequestInit) => {
    const url = input as URL;
    calls.push({ url, init: init ?? {} });
    return handler(url, init ?? {});
  }) as unknown as typeof fetch;
  const client = createLrclibClient({ userAgent: UA, fetchImpl, ...extra });
  return { client, calls, fetchImpl };
}

describe("lrclib client: requests", () => {
  it("gets /api/get with the metadata, rounding nothing itself, and identifies itself", async () => {
    const { client, calls } = setup(() => json(raw()));
    const res = await client.get({ trackName: "Song", artistName: "Artist", albumName: "Album", durationSec: 200 });
    expect(res).toMatchObject({ kind: "ok", value: { id: 7, trackName: "Song", duration: 200.4, syncedLyrics: "[00:01.00]la" } });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url.origin + calls[0]!.url.pathname).toBe("https://lrclib.net/api/get");
    expect(Object.fromEntries(calls[0]!.url.searchParams)).toEqual({ track_name: "Song", artist_name: "Artist", album_name: "Album", duration: "200" });
    expect(calls[0]!.init.headers).toMatchObject({ "user-agent": UA });
    expect(calls[0]!.init.signal).toBeInstanceOf(AbortSignal);
  });

  it("leaves out album and duration when they are not given", async () => {
    const { client, calls } = setup(() => json(raw()));
    await client.get({ trackName: "Song", artistName: "Artist" });
    expect(Object.fromEntries(calls[0]!.url.searchParams)).toEqual({ track_name: "Song", artist_name: "Artist" });
  });

  it("encodes CJK and special characters", async () => {
    const { client, calls } = setup(() => json([]));
    await client.search({ q: "夜に駆ける & more" });
    expect(calls[0]!.url.searchParams.get("q")).toBe("夜に駆ける & more");
  });

  it("searches with track_name and artist_name, or with q", async () => {
    const { client, calls } = setup(() => json([raw(), raw({ id: 8 })]));
    const a = await client.search({ trackName: "Song", artistName: "Artist" });
    expect(a).toMatchObject({ kind: "ok", value: [{ id: 7 }, { id: 8 }] });
    expect(Object.fromEntries(calls[0]!.url.searchParams)).toEqual({ track_name: "Song", artist_name: "Artist" });
    await client.search({ q: "Song" });
    expect(Object.fromEntries(calls[1]!.url.searchParams)).toEqual({ q: "Song" });
    expect(calls[1]!.url.pathname).toBe("/api/search");
  });

  it("honors a custom base URL", async () => {
    const { client, calls } = setup(() => json([]), { baseUrl: "https://lyrics.test" });
    await client.search({ q: "x" });
    expect(calls[0]!.url.origin).toBe("https://lyrics.test");
  });
});

describe("lrclib client: results", () => {
  it("get: a JSON 404 is notFound", async () => {
    const { client } = setup(() => json({ code: 404, name: "TrackNotFound", message: "Failed to find specified track" }, 404));
    expect(await client.get({ trackName: "x", artistName: "y" })).toEqual({ kind: "notFound" });
  });

  it("get: a 404 that is not LRCLIB's JSON (a gateway page) is an error, not 'not found'", async () => {
    const { client } = setup(() => new Response("<html>404</html>", { status: 404, headers: { "content-type": "text/html" } }));
    expect(await client.get({ trackName: "x", artistName: "y" })).toMatchObject({ kind: "error" });
  });

  it("search: an empty list is ok and a 404 is an error", async () => {
    const empty = setup(() => json([]));
    expect(await empty.client.search({ q: "x" })).toEqual({ kind: "ok", value: [] });
    const missing = setup(() => json({ name: "x" }, 404));
    expect(await missing.client.search({ q: "x" })).toMatchObject({ kind: "error" });
  });

  it("treats 5xx and other statuses as errors", async () => {
    for (const status of [400, 500, 502]) {
      const { client } = setup(() => json({ message: "no" }, status));
      expect(await client.get({ trackName: "x", artistName: "y" }), String(status)).toEqual({ kind: "error", reason: `HTTP ${status}` });
    }
  });

  it("treats a 200 with a non-JSON body or the wrong shape as an error", async () => {
    const html = setup(() => new Response("<html>hi</html>", { status: 200, headers: { "content-type": "text/html" } }));
    expect(await html.client.get({ trackName: "x", artistName: "y" })).toMatchObject({ kind: "error", reason: "response is not JSON" });
    const lying = setup(() => new Response("{oops", { status: 200, headers: { "content-type": "application/json" } }));
    expect(await lying.client.get({ trackName: "x", artistName: "y" })).toMatchObject({ kind: "error" });
    const shape = setup(() => json({ nope: true }));
    expect(await shape.client.get({ trackName: "x", artistName: "y" })).toMatchObject({ kind: "error", reason: "unexpected response shape" });
    const notList = setup(() => json({ nope: true }));
    expect(await notList.client.search({ q: "x" })).toMatchObject({ kind: "error" });
  });

  it("search drops malformed items and keeps the rest", async () => {
    const { client } = setup(() => json([raw(), { id: "x" }, null, raw({ id: 9 })]));
    expect(await client.search({ q: "x" })).toMatchObject({ kind: "ok", value: [{ id: 7 }, { id: 9 }] });
  });

  it("turns network failures into errors", async () => {
    const { client } = setup(() => {
      throw new TypeError("fetch failed");
    });
    expect(await client.get({ trackName: "x", artistName: "y" })).toEqual({ kind: "error", reason: "request failed: fetch failed" });
  });

  it("gives up after the timeout", async () => {
    const { client } = setup(
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal!.addEventListener("abort", () => reject(init.signal!.reason));
        }),
      { timeoutMs: 20 },
    );
    expect(await client.get({ trackName: "x", artistName: "y" })).toEqual({ kind: "error", reason: "timeout" });
  });
});

describe("lrclib client: queue and pause", () => {
  it("sends one request at a time, in order", async () => {
    let inFlight = 0;
    let peak = 0;
    const order: string[] = [];
    const { client } = setup(async (url) => {
      inFlight++;
      peak = Math.max(peak, inFlight);
      order.push(url.searchParams.get("q")!);
      await new Promise((r) => setTimeout(r, 5));
      inFlight--;
      return json([]);
    });
    await Promise.all(["a", "b", "c", "d"].map((q) => client.search({ q })));
    expect(peak).toBe(1);
    expect(order).toEqual(["a", "b", "c", "d"]);
  });

  it("keeps working after a request failed", async () => {
    let n = 0;
    const { client } = setup(() => {
      if (n++ === 0) throw new Error("boom");
      return json([]);
    });
    const [a, b] = await Promise.all([client.search({ q: "a" }), client.search({ q: "b" })]);
    expect(a.kind).toBe("error");
    expect(b.kind).toBe("ok");
  });

  it.each([429, 503])("a %i pauses the client for Retry-After plus jitter: requests meanwhile fail at once", async (status) => {
    let clock = 1_000_000;
    let first = true;
    const { client, calls } = setup(
      () => {
        if (first) {
          first = false;
          return json({ message: "slow down" }, status, { "retry-after": "10" });
        }
        return json([]);
      },
      { now: () => clock, random: () => 0.5 }, // +15%
    );
    expect(await client.search({ q: "a" })).toEqual({ kind: "error", reason: `HTTP ${status}` });
    expect(await client.get({ trackName: "x", artistName: "y" })).toMatchObject({ kind: "error", reason: expect.stringContaining("paused") });
    expect(await client.search({ q: "b" }, "background")).toMatchObject({ kind: "error" });
    expect(calls).toHaveLength(1); // nothing was sent while paused
    clock += 11_499;
    expect(await client.search({ q: "c" })).toMatchObject({ kind: "error" });
    expect(calls).toHaveLength(1);
    clock += 1;
    expect(await client.search({ q: "d" })).toEqual({ kind: "ok", value: [] });
    expect(calls).toHaveLength(2);
  });

  it("requests already waiting when a 429 comes in fail without being sent", async () => {
    const { client, calls } = setup(() => json({}, 429, { "retry-after": "10" }), { now: () => 0, random: () => 0 });
    const results = await Promise.all([client.search({ q: "a" }), client.search({ q: "b" }), client.search({ q: "c" })]);
    expect(results.map((r) => r.kind)).toEqual(["error", "error", "error"]);
    expect(calls).toHaveLength(1);
  });

  it("falls back to 30 s without a usable Retry-After and caps absurd ones", async () => {
    let clock = 0;
    const answers = [() => json({}, 429), () => json({}, 429, { "retry-after": "86400" }), () => json([])];
    const { client, calls } = setup(() => answers.shift()!(), { now: () => clock, random: () => 0 });
    await client.search({ q: "a" });
    clock = 29_999;
    expect((await client.search({ q: "b" })).kind).toBe("error");
    expect(calls).toHaveLength(1);
    clock = 30_000;
    await client.search({ q: "b" }); // 86400 s is capped at 5 minutes
    clock = 30_000 + 299_999;
    expect((await client.search({ q: "c" })).kind).toBe("error");
    expect(calls).toHaveLength(2);
    clock = 30_000 + 300_000;
    expect(await client.search({ q: "c" })).toEqual({ kind: "ok", value: [] });
  });

  it("fails at once beyond the waiting limit (16 by default)", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const { client, calls } = setup(async () => {
      await gate;
      return json([]);
    });
    const all = Array.from({ length: 18 }, (_, i) => client.search({ q: String(i) })); // 1 in flight, 16 waiting, 1 over
    const overflow = await all[17]!;
    expect(overflow).toEqual({ kind: "error", reason: "queue full" });
    release();
    const rest = await Promise.all(all.slice(0, 17));
    expect(rest.every((r) => r.kind === "ok")).toBe(true);
    expect(calls).toHaveLength(17);
  });

  it("honors a custom waiting limit", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const { client } = setup(async () => {
      await gate;
      return json([]);
    }, { maxWaiting: 1 });
    const a = client.search({ q: "a" });
    const b = client.search({ q: "b" });
    expect((await client.search({ q: "c" })).kind).toBe("error");
    release();
    expect((await Promise.all([a, b])).map((r) => r.kind)).toEqual(["ok", "ok"]);
  });

  it("sends waiting user requests before background ones", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const order: string[] = [];
    const { client } = setup(async (url) => {
      order.push(url.searchParams.get("q")!);
      if (order.length === 1) await gate;
      return json([]);
    });
    const all = [
      client.search({ q: "first" }, "background"), // already in flight
      client.search({ q: "bg1" }, "background"),
      client.search({ q: "bg2" }, "background"),
      client.search({ q: "user1" }, "user"),
      client.search({ q: "user2" }),
    ];
    release();
    await Promise.all(all);
    expect(order).toEqual(["first", "user1", "user2", "bg1", "bg2"]);
  });
});

describe("parseRetryAfter", () => {
  it("reads seconds and HTTP dates", () => {
    expect(parseRetryAfter("12", 0)).toBe(12_000);
    expect(parseRetryAfter(" 0 ", 0)).toBe(0);
    const now = Date.parse("Wed, 21 Oct 2015 07:28:00 GMT");
    expect(parseRetryAfter("Wed, 21 Oct 2015 07:28:30 GMT", now)).toBe(30_000);
    expect(parseRetryAfter("Wed, 21 Oct 2015 07:00:00 GMT", now)).toBe(0);
  });

  it("returns null when absent or unreadable", () => {
    expect(parseRetryAfter(null, 0)).toBeNull();
    expect(parseRetryAfter("", 0)).toBeNull();
    expect(parseRetryAfter("soon", 0)).toBeNull();
  });
});

describe("toRecord", () => {
  it("accepts a full record and fills gaps", () => {
    expect(toRecord(raw())).toEqual({ id: 7, trackName: "Song", artistName: "Artist", albumName: "Album", duration: 200.4, instrumental: false, plainLyrics: "la", syncedLyrics: "[00:01.00]la" });
    expect(toRecord(raw({ albumName: null, duration: null, plainLyrics: null, syncedLyrics: null, instrumental: true }))).toMatchObject({ albumName: "", duration: null, plainLyrics: null, syncedLyrics: null, instrumental: true });
  });

  it("rejects what is not a record", () => {
    for (const bad of [null, "x", 3, {}, { id: 1 }, raw({ id: "1" }), raw({ trackName: 5 })]) expect(toRecord(bad)).toBeNull();
  });
});
