import { describe, expect, it, vi } from "vitest";
import { createSpotifyClient, parseSpotifyLink, pickImage, SpotifyError, toTrackInfo } from "./spotify.js";

const ID = "37i9dQZF1DXcBWIGoYBM5M";

describe("parseSpotifyLink", () => {
  it("recognises track, album and playlist links", () => {
    expect(parseSpotifyLink(`https://open.spotify.com/track/${ID}`)).toEqual({ kind: "track", id: ID });
    expect(parseSpotifyLink(`https://open.spotify.com/album/${ID}`)).toEqual({ kind: "album", id: ID });
    expect(parseSpotifyLink(`https://open.spotify.com/playlist/${ID}`)).toEqual({ kind: "playlist", id: ID });
  });

  it("ignores the query string, a trailing slash and surrounding spaces", () => {
    expect(parseSpotifyLink(`  https://open.spotify.com/track/${ID}?si=abc123&utm_source=copy-link  `)).toEqual({ kind: "track", id: ID });
    expect(parseSpotifyLink(`https://open.spotify.com/track/${ID}/`)).toEqual({ kind: "track", id: ID });
  });

  it("accepts the intl-xx locale prefix", () => {
    expect(parseSpotifyLink(`https://open.spotify.com/intl-de/track/${ID}`)).toEqual({ kind: "track", id: ID });
    expect(parseSpotifyLink(`https://open.spotify.com/intl-pt-br/album/${ID}`)).toEqual({ kind: "album", id: ID });
  });

  it("recognises spotify: URIs", () => {
    expect(parseSpotifyLink(`spotify:track:${ID}`)).toEqual({ kind: "track", id: ID });
    expect(parseSpotifyLink(`spotify:playlist:${ID}`)).toEqual({ kind: "playlist", id: ID });
  });

  it("rejects everything else", () => {
    for (const q of [
      "lofi beats",
      `https://open.spotify.com/artist/${ID}`,
      `https://open.spotify.com/episode/${ID}`,
      `https://open.spotify.com/user/x/playlist/${ID}`,
      `https://open.spotify.com.evil.example/track/${ID}`,
      `https://evil.example/open.spotify.com/track/${ID}`,
      `https://spotify.com/track/${ID}`,
      "https://open.spotify.com/track/",
      "https://open.spotify.com/track/not-an-id!",
      `https://open.spotify.com/track/${ID}/extra`,
      `ftp://open.spotify.com/track/${ID}`,
      "spotify:artist:abc",
      "spotify:track:",
      `spotify:track:${ID}:more`,
    ]) {
      expect(parseSpotifyLink(q), q).toBeNull();
    }
  });
});

describe("toTrackInfo", () => {
  const raw = {
    id: "abc123abc123abc123abcd",
    name: "Song",
    type: "track",
    duration_ms: 200_000,
    artists: [{ name: "First" }, { name: "Second" }],
    album: { name: "Album", images: [{ url: "https://i.scdn.co/image/big", width: 640 }, { url: "https://i.scdn.co/image/mid", width: 300 }, { url: "https://i.scdn.co/image/small", width: 64 }] },
  };

  it("builds the title, link, duration, artwork and search query", () => {
    expect(toTrackInfo(raw, "42")).toEqual({
      id: "",
      title: "First, Second - Song",
      url: "https://open.spotify.com/track/abc123abc123abc123abcd",
      durationMs: 200_000,
      requestedBy: "42",
      thumbnailUrl: "https://i.scdn.co/image/mid",
      searchQuery: "First Song",
      artist: "First, Second",
      trackName: "Song",
      album: "Album",
      channel: "",
    });
  });

  it("copes with missing artists and images", () => {
    const t = toTrackInfo({ id: "x".repeat(22), name: "Solo" }, "1")!;
    expect(t.title).toBe("Solo");
    expect(t.searchQuery).toBe("Solo");
    expect(t.thumbnailUrl).toBe("");
    expect(t.durationMs).toBe(0);
    expect([t.artist, t.trackName, t.album, t.channel]).toEqual(["", "Solo", "", ""]);
  });

  it("clips artist, song and album to 200 characters (by characters, not UTF-16 units)", () => {
    const long = "歌".repeat(300);
    const emoji = "😀".repeat(300);
    const t = toTrackInfo({ ...raw, name: long, artists: [{ name: emoji }], album: { name: long } }, "1")!;
    expect([...t.trackName!]).toHaveLength(200);
    expect([...t.artist!]).toHaveLength(200);
    expect([...t.album!]).toHaveLength(200);
    expect(t.artist).toBe("😀".repeat(200));
    expect(toTrackInfo({ ...raw, name: "x".repeat(200) }, "1")!.trackName).toBe("x".repeat(200));
  });

  it("falls back to the album's name for album tracks", () => {
    expect(toTrackInfo({ ...raw, album: undefined }, "1", undefined, "Parent")?.album).toBe("Parent");
    expect(toTrackInfo(raw, "1", undefined, "Parent")?.album).toBe("Album");
  });

  it("uses the fallback images (album tracks carry none of their own)", () => {
    expect(toTrackInfo({ ...raw, album: undefined }, "1", [{ url: "https://i.scdn.co/image/alb", width: 300 }])?.thumbnailUrl).toBe("https://i.scdn.co/image/alb");
  });

  it("drops null, local, episode, unplayable and id-less entries", () => {
    expect(toTrackInfo(null, "1")).toBeNull();
    expect(toTrackInfo({ ...raw, is_local: true }, "1")).toBeNull();
    expect(toTrackInfo({ ...raw, type: "episode" }, "1")).toBeNull();
    expect(toTrackInfo({ ...raw, is_playable: false }, "1")).toBeNull();
    expect(toTrackInfo({ ...raw, id: null }, "1")).toBeNull();
  });

  it("only ever returns i.scdn.co artwork", () => {
    expect(pickImage([{ url: "https://evil.example/a.jpg", width: 300 }, { url: "not a url" }])).toBe("");
    expect(pickImage([{ url: "https://evil.example/a.jpg", width: 300 }, { url: "https://i.scdn.co/image/ok", width: 640 }])).toBe("https://i.scdn.co/image/ok");
    expect(pickImage(undefined)).toBe("");
  });
});

// ---- the client, against a scripted fetch ----

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const rawTrack = (n: number, over: Record<string, unknown> = {}) => ({
  id: `track${String(n).padStart(17, "0")}`,
  name: `Song ${n}`,
  type: "track",
  duration_ms: 1000 * n,
  artists: [{ name: "Artist" }],
  album: { images: [{ url: "https://i.scdn.co/image/a", width: 300 }] },
  ...over,
});

const trackId = (n: number) => `track${String(n).padStart(17, "0")}`;
const embedTrack = (n: number, over: Record<string, unknown> = {}) => ({
  uri: `spotify:track:${trackId(n)}`,
  title: `Song ${n}`,
  subtitle: "Artist",
  duration: 1000 * n,
  isPlayable: true,
  entityType: "track",
  ...over,
});
const embedPage = (name: string, trackList: unknown[]) =>
  new Response(`<html><script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps: { state: { data: { entity: { type: "playlist", name, trackList } } } } } })}</script></html>`, {
    headers: { "content-type": "text/html" },
  });

function setup(routes: (url: URL, init: RequestInit) => Response | undefined, opts: { now?: () => number; maxTracks?: number } = {}) {
  const calls: { url: URL; init: RequestInit }[] = [];
  const fetchImpl = vi.fn(async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(String(input));
    calls.push({ url, init });
    if (url.hostname === "accounts.spotify.com") return json({ access_token: "tok-secret", expires_in: 3600 });
    return routes(url, init) ?? json({}, 404);
  }) as unknown as typeof fetch;
  const client = createSpotifyClient({ clientId: "the-id", clientSecret: "the-secret", fetchImpl, ...opts });
  return { client, calls, fetchImpl };
}

describe("createSpotifyClient", () => {
  it("resolves a single track", async () => {
    const { client } = setup((url) => (url.pathname === `/v1/tracks/${ID}` ? json(rawTrack(1)) : undefined));
    const r = await client.resolve({ kind: "track", id: ID }, "7");
    expect(r).toMatchObject({ kind: "track", title: "Artist - Song 1", skipped: 0 });
    expect(r.tracks).toHaveLength(1);
    expect(r.tracks[0]).toMatchObject({ requestedBy: "7", searchQuery: "Artist Song 1" });
  });

  it("asks for a token with the client credentials flow, and never sends the secret anywhere else", async () => {
    const { client, calls } = setup((url) => (url.pathname.startsWith("/v1/tracks/") ? json(rawTrack(1)) : undefined));
    await client.resolve({ kind: "track", id: ID }, "7");
    const tokenCall = calls.find((c) => c.url.hostname === "accounts.spotify.com")!;
    expect(tokenCall.init.method).toBe("POST");
    expect(tokenCall.init.body).toBe("grant_type=client_credentials");
    expect((tokenCall.init.headers as Record<string, string>).authorization).toBe(`Basic ${Buffer.from("the-id:the-secret").toString("base64")}`);
    const api = calls.find((c) => c.url.hostname === "api.spotify.com")!;
    expect((api.init.headers as Record<string, string>).authorization).toBe("Bearer tok-secret");
    expect(JSON.stringify(api.init)).not.toContain("the-secret");
  });

  it("caches the token until shortly before it expires", async () => {
    let now = 1_000_000;
    const { client, calls } = setup((url) => (url.pathname.startsWith("/v1/tracks/") ? json(rawTrack(1)) : undefined), { now: () => now });
    const tokenCalls = () => calls.filter((c) => c.url.hostname === "accounts.spotify.com").length;
    await client.resolve({ kind: "track", id: ID }, "7");
    await client.resolve({ kind: "track", id: ID }, "7");
    expect(tokenCalls()).toBe(1);
    now += 3600_000 - 61_000; // still more than a minute left
    await client.resolve({ kind: "track", id: ID }, "7");
    expect(tokenCalls()).toBe(1);
    now += 2_000; // inside the safety margin
    await client.resolve({ kind: "track", id: ID }, "7");
    expect(tokenCalls()).toBe(2);
  });

  it("looks up a track's cover once and remembers it", async () => {
    const { client, calls } = setup((url) => (url.pathname === `/v1/tracks/${ID}` ? json(rawTrack(1)) : undefined));
    expect(await client.trackCover(ID)).toBe("https://i.scdn.co/image/a");
    expect(await client.trackCover(ID)).toBe("https://i.scdn.co/image/a");
    expect(calls.filter((c) => c.url.hostname === "api.spotify.com")).toHaveLength(1);
    await expect(client.trackCover("missing00000000000000")).rejects.toMatchObject({ kind: "not_found" });
  });

  it("shares one token request between concurrent calls", async () => {
    const { client, calls } = setup((url) => (url.pathname.startsWith("/v1/tracks/") ? json(rawTrack(1)) : undefined));
    await Promise.all([client.resolve({ kind: "track", id: ID }, "7"), client.resolve({ kind: "track", id: ID }, "7")]);
    expect(calls.filter((c) => c.url.hostname === "accounts.spotify.com")).toHaveLength(1);
  });

  it("resolves an album, using its name and cover for every track", async () => {
    const { client } = setup((url) => {
      if (url.pathname === `/v1/albums/${ID}`) {
        return json({ name: "The Album", images: [{ url: "https://i.scdn.co/image/alb", width: 300 }], tracks: { items: [rawTrack(1, { album: undefined }), rawTrack(2, { album: undefined })], next: null, total: 2 } });
      }
      return undefined;
    });
    const r = await client.resolve({ kind: "album", id: ID }, "7");
    expect(r.title).toBe("The Album");
    expect(r.tracks.map((t) => t.thumbnailUrl)).toEqual(["https://i.scdn.co/image/alb", "https://i.scdn.co/image/alb"]);
    expect(r.tracks.map((t) => t.album)).toEqual(["The Album", "The Album"]);
  });

  it("follows album pagination", async () => {
    const { client, calls } = setup((url) => {
      if (url.pathname === `/v1/albums/${ID}`) return json({ name: "Big", tracks: { items: [rawTrack(1), rawTrack(2)], next: "more", total: 3 } });
      if (url.pathname === `/v1/albums/${ID}/tracks`) {
        expect(url.searchParams.get("offset")).toBe("2");
        return json({ items: [rawTrack(3)], next: null, total: 3 });
      }
      return undefined;
    });
    const r = await client.resolve({ kind: "album", id: ID }, "7");
    expect(r.tracks).toHaveLength(3);
    expect(calls.filter((c) => c.url.pathname.endsWith("/tracks"))).toHaveLength(1);
  });

  it("reads a playlist from the public embed page, without a token, and skips local files, episodes and unplayable entries", async () => {
    const { client, calls } = setup((url) =>
      url.pathname === `/embed/playlist/${ID}`
        ? embedPage("My Mix", [
            embedTrack(1, { subtitle: "Tyler, The Creator" }),
            embedTrack(2, { uri: "spotify:local:a:b:c:1" }),
            embedTrack(3, { entityType: "episode", uri: `spotify:episode:${ID}` }),
            embedTrack(4, { isPlayable: false }),
            embedTrack(5, { subtitle: "KAROL G,\xa0Judeline" }),
          ])
        : undefined,
    );
    const r = await client.resolve({ kind: "playlist", id: ID }, "7");
    expect(r.title).toBe("My Mix");
    expect(r.tracks.map((t) => t.title)).toEqual(["Tyler, The Creator - Song 1", "KAROL G, Judeline - Song 5"]);
    expect(r.tracks[1]).toMatchObject({ url: `https://open.spotify.com/track/${trackId(5)}`, durationMs: 5000, searchQuery: "KAROL G Song 5", artist: "KAROL G, Judeline", requestedBy: "7" });
    expect(r.skipped).toBe(3);
    expect(calls.some((c) => c.url.hostname !== "open.spotify.com")).toBe(false);
  });

  it("maps an embed page without a playlist to not_found and a broken one to failed", async () => {
    const missing = setup(() => new Response('<script id="__NEXT_DATA__" type="application/json">{"props":{"pageProps":{"status":500}}}</script>'));
    await expect(missing.client.resolve({ kind: "playlist", id: ID }, "7")).rejects.toMatchObject({ kind: "not_found" });
    const broken = setup(() => new Response('<script id="__NEXT_DATA__" type="application/json">{oops</script>'));
    await expect(broken.client.resolve({ kind: "playlist", id: ID }, "7")).rejects.toMatchObject({ kind: "failed" });
    const down = setup(() => new Response("", { status: 503 }));
    await expect(down.client.resolve({ kind: "playlist", id: ID }, "7")).rejects.toMatchObject({ kind: "failed" });
  });

  it("stops at the track limit and counts the rest as skipped", async () => {
    const { client } = setup(() => embedPage("Huge", Array.from({ length: 100 }, (_, i) => embedTrack(i + 1))), { maxTracks: 40 });
    const r = await client.resolve({ kind: "playlist", id: ID }, "7");
    expect(r.tracks).toHaveLength(40);
    expect(r.skipped).toBe(60);
  });

  it("honours a smaller configured limit", async () => {
    const { client } = setup(() => embedPage("P", [1, 2, 3, 4].map((n) => embedTrack(n))), { maxTracks: 2 });
    const r = await client.resolve({ kind: "playlist", id: ID }, "7");
    expect(r.tracks).toHaveLength(2);
    expect(r.skipped).toBe(2);
  });

  it("lets one lookup override the configured limit (playlist imports use the room in the playlist)", async () => {
    const { client } = setup(() => embedPage("P", [1, 2, 3, 4].map((n) => embedTrack(n))), { maxTracks: 2 });
    expect((await client.resolve({ kind: "playlist", id: ID }, "7", 4)).tracks).toHaveLength(4);
    expect((await client.resolve({ kind: "playlist", id: ID }, "7", 3)).tracks).toHaveLength(3);
    expect((await client.resolve({ kind: "playlist", id: ID }, "7")).tracks).toHaveLength(2);
  });

  it("maps 404 to not_found and other failures to failed, without leaking credentials", async () => {
    const notFound = setup(() => json({ error: { status: 404 } }, 404));
    await expect(notFound.client.resolve({ kind: "album", id: ID }, "7")).rejects.toMatchObject({ kind: "not_found" });

    const down = setup(() => json({}, 503));
    const err = await down.client.resolve({ kind: "album", id: ID }, "7").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SpotifyError);
    expect((err as SpotifyError).kind).toBe("failed");
    expect(String((err as Error).message)).not.toMatch(/the-secret|tok-secret/);
  });

  it("fails when the token request is rejected, naming only the status", async () => {
    const fetchImpl = vi.fn(async () => json({ error: "invalid_client" }, 400)) as unknown as typeof fetch;
    const client = createSpotifyClient({ clientId: "the-id", clientSecret: "the-secret", fetchImpl });
    const err = (await client.resolve({ kind: "track", id: ID }, "7").catch((e: unknown) => e)) as SpotifyError;
    expect(err.kind).toBe("failed");
    expect(err.message).toBe("Spotify token request failed: HTTP 400");
  });

  it("turns network errors and timeouts into failed, and sends an abort signal", async () => {
    const calls: RequestInit[] = [];
    const fetchImpl = vi.fn(async (_u: string | URL | Request, init: RequestInit = {}) => {
      calls.push(init);
      throw Object.assign(new Error("connect ETIMEDOUT secret-host"), { name: "TimeoutError" });
    }) as unknown as typeof fetch;
    const client = createSpotifyClient({ clientId: "the-id", clientSecret: "the-secret", fetchImpl });
    await expect(client.resolve({ kind: "track", id: ID }, "7")).rejects.toMatchObject({ kind: "failed", message: "Spotify request failed: TimeoutError" });
    expect(calls[0]?.signal).toBeInstanceOf(AbortSignal);
  });

  it("treats an unplayable single track as not found", async () => {
    const { client } = setup((url) => (url.pathname.startsWith("/v1/tracks/") ? json(rawTrack(1, { is_local: true })) : undefined));
    await expect(client.resolve({ kind: "track", id: ID }, "7")).rejects.toMatchObject({ kind: "not_found" });
  });
});
