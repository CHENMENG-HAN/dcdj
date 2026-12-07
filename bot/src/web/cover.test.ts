import { describe, expect, it, vi } from "vitest";
import { createCoverFetcher, createLargeCoverFetcher, largeCoverCandidates, parseCoverUrl, type CoverFetcher, type CoverImage } from "./cover.js";

const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);

function respond(body: Uint8Array | null, init: { status?: number; type?: string; length?: number } = {}) {
  const headers: Record<string, string> = { "content-type": init.type ?? "image/png" };
  if (init.length !== undefined) headers["content-length"] = String(init.length);
  return new Response(body as BodyInit | null, { status: init.status ?? 200, headers });
}

const URL_OK = new URL("https://i.ytimg.com/vi/abc/mqdefault.jpg");

describe("parseCoverUrl: only artwork hosts over https", () => {
  it("accepts YouTube and SoundCloud artwork", () => {
    expect(parseCoverUrl("https://i.ytimg.com/vi/abc/mqdefault.jpg")?.hostname).toBe("i.ytimg.com");
    expect(parseCoverUrl("https://i1.sndcdn.com/artworks-x-large.jpg")?.hostname).toBe("i1.sndcdn.com");
    expect(parseCoverUrl("https://sndcdn.com/x.jpg")).not.toBeNull();
    expect(parseCoverUrl("https://i.scdn.co/image/ab67616d00001e02abc")?.hostname).toBe("i.scdn.co");
  });

  it.each([
    ["plain http", "http://i.ytimg.com/vi/abc/mqdefault.jpg"],
    ["another host", "https://example.com/x.jpg"],
    ["look-alike suffix", "https://i.ytimg.com.evil.example/x.jpg"],
    ["look-alike path", "https://evil.example/i.ytimg.com/x.jpg"],
    ["not a sndcdn subdomain", "https://notsndcdn.com/x.jpg"],
    ["scdn look-alike suffix", "https://i.scdn.co.evil.example/image/x"],
    ["other scdn host", "https://mosaic.scdn.co/image/x"],
    ["bare scdn domain", "https://scdn.co/image/x"],
    ["plain http scdn", "http://i.scdn.co/image/x"],
    ["scdn credentials trick", "https://i.scdn.co@evil.example/image/x"],
    ["credentials trick", "https://i.ytimg.com@evil.example/x.jpg"],
    ["userinfo on a good host", "https://user:pw@i.ytimg.com/x.jpg"],
    ["odd port", "https://i.ytimg.com:8443/x.jpg"],
    ["internal address", "https://127.0.0.1/x.jpg"],
    ["file scheme", "file:///etc/passwd"],
    ["not a URL", "nope"],
    ["empty", ""],
    ["too long", "https://i.ytimg.com/" + "a".repeat(600)],
  ])("rejects %s", (_name, raw) => {
    expect(parseCoverUrl(raw)).toBeNull();
  });
});

describe("createCoverFetcher", () => {
  it("returns the image and its type", async () => {
    const fetchImpl = vi.fn(async () => respond(png));
    const get = createCoverFetcher({ fetchImpl: fetchImpl as unknown as typeof fetch });
    const img = await get(URL_OK);
    expect(img?.type).toBe("image/png");
    expect([...img!.body]).toEqual([...png]);
  });

  it("does not follow redirects (a redirect could leave the allow-list)", async () => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 302, headers: { location: "https://evil.example/x" } }));
    const get = createCoverFetcher({ fetchImpl: fetchImpl as unknown as typeof fetch });
    expect(await get(URL_OK)).toBeNull();
    expect(fetchImpl).toHaveBeenCalledWith(URL_OK, expect.objectContaining({ redirect: "manual" }));
  });

  it.each([
    ["svg (could carry script)", "image/svg+xml"],
    ["html", "text/html"],
    ["no type", ""],
  ])("refuses %s", async (_n, type) => {
    const get = createCoverFetcher({ fetchImpl: (async () => respond(png, { type })) as unknown as typeof fetch });
    expect(await get(URL_OK)).toBeNull();
  });

  it("refuses a non-200 answer and an empty body", async () => {
    expect(await createCoverFetcher({ fetchImpl: (async () => respond(png, { status: 404 })) as unknown as typeof fetch })(URL_OK)).toBeNull();
    expect(await createCoverFetcher({ fetchImpl: (async () => respond(new Uint8Array())) as unknown as typeof fetch })(URL_OK)).toBeNull();
  });

  it("refuses an image over the size cap, whether declared or streamed", async () => {
    const big = new Uint8Array(2000);
    const declared = createCoverFetcher({ maxBytes: 1000, fetchImpl: (async () => respond(big, { length: 2000 })) as unknown as typeof fetch });
    expect(await declared(URL_OK)).toBeNull();
    // A lying Content-Length must not get past the streaming check.
    const lying = createCoverFetcher({ maxBytes: 1000, fetchImpl: (async () => respond(big, { length: 10 })) as unknown as typeof fetch });
    expect(await lying(URL_OK)).toBeNull();
  });

  it("treats a network error or timeout as unavailable", async () => {
    const get = createCoverFetcher({ fetchImpl: (async () => Promise.reject(new Error("boom"))) as unknown as typeof fetch });
    expect(await get(URL_OK)).toBeNull();
  });

  it("caches successes and shares one request between concurrent callers", async () => {
    const fetchImpl = vi.fn(async () => respond(png));
    const get = createCoverFetcher({ fetchImpl: fetchImpl as unknown as typeof fetch });
    await Promise.all([get(URL_OK), get(URL_OK), get(URL_OK)]);
    await get(URL_OK);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("remembers a failure briefly, then tries again", async () => {
    let t = 0;
    const fetchImpl = vi.fn(async () => respond(png, { status: 500 }));
    const get = createCoverFetcher({ fetchImpl: fetchImpl as unknown as typeof fetch, now: () => t });
    await get(URL_OK);
    await get(URL_OK);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    t += 61_000;
    await get(URL_OK);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("evicts the least recently used image when the cache is full", async () => {
    const fetchImpl = vi.fn(async () => respond(new Uint8Array(400)));
    const get = createCoverFetcher({ fetchImpl: fetchImpl as unknown as typeof fetch, cacheBytes: 1000 });
    const a = new URL("https://i.ytimg.com/vi/a/1.jpg");
    const b = new URL("https://i.ytimg.com/vi/b/1.jpg");
    const c = new URL("https://i.ytimg.com/vi/c/1.jpg");
    await get(a);
    await get(b);
    await get(a); // a is now more recent than b
    await get(c); // 1200 bytes > 1000: b is evicted
    fetchImpl.mockClear();
    await get(a);
    await get(c);
    expect(fetchImpl).not.toHaveBeenCalled();
    await get(b);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});

describe("largeCoverCandidates", () => {
  const hrefs = (raw: string) => largeCoverCandidates(new URL(raw)).urls.map((u) => u.href);

  it("tries maxresdefault, then hq720, then the original for YouTube", () => {
    expect(hrefs("https://i.ytimg.com/vi/abc_-1/mqdefault.jpg")).toEqual([
      "https://i.ytimg.com/vi/abc_-1/maxresdefault.jpg",
      "https://i.ytimg.com/vi/abc_-1/hq720.jpg",
      "https://i.ytimg.com/vi/abc_-1/mqdefault.jpg",
    ]);
  });

  it("keeps the webp directory and extension, and drops signing query strings on variants", () => {
    expect(hrefs("https://i.ytimg.com/vi_webp/abc/mqdefault.webp?sqp=x")).toEqual([
      "https://i.ytimg.com/vi_webp/abc/maxresdefault.webp",
      "https://i.ytimg.com/vi_webp/abc/hq720.webp",
      "https://i.ytimg.com/vi_webp/abc/mqdefault.webp?sqp=x",
    ]);
  });

  it("never offers the 4:3 variants (black bars under a square crop)", () => {
    const all = hrefs("https://i.ytimg.com/vi/abc/mqdefault.jpg").join(" ");
    expect(all).not.toMatch(/hqdefault|sddefault/);
  });

  it("does not repeat the original when it already is the best variant", () => {
    expect(hrefs("https://i.ytimg.com/vi/abc/maxresdefault.jpg")).toEqual([
      "https://i.ytimg.com/vi/abc/maxresdefault.jpg",
      "https://i.ytimg.com/vi/abc/hq720.jpg",
    ]);
  });

  it("upgrades SoundCloud -large to -t500x500, original as fallback", () => {
    expect(hrefs("https://i1.sndcdn.com/artworks-abc-def-large.jpg")).toEqual([
      "https://i1.sndcdn.com/artworks-abc-def-t500x500.jpg",
      "https://i1.sndcdn.com/artworks-abc-def-large.jpg",
    ]);
  });

  it.each([
    ["https://i.ytimg.com/vi/abc/maxresdefault_live.jpg/extra"],
    ["https://i.ytimg.com/an_hash.jpg"],
    ["https://i1.sndcdn.com/avatars-abc-t200x200.jpg"],
    ["https://sndcdn.com/x.png"],
  ])("passes %s through unchanged", (raw) => {
    expect(largeCoverCandidates(new URL(raw))).toEqual({ key: null, urls: [new URL(raw)] });
  });

  it("only ever produces URLs that are themselves fetchable artwork URLs", () => {
    for (const raw of ["https://i.ytimg.com/vi/abc/mqdefault.jpg", "https://i1.sndcdn.com/a-large.jpg"]) {
      for (const u of largeCoverCandidates(new URL(raw)).urls) expect(parseCoverUrl(u.href)).not.toBeNull();
    }
  });
});

describe("createLargeCoverFetcher", () => {
  const img = (n: number): CoverImage => ({ body: Buffer.from([n]), type: "image/jpeg" });
  /** An upstream that only has the given paths; the rest answer null (404). */
  function upstream(have: Record<string, number>) {
    const calls: string[] = [];
    const fetcher: CoverFetcher = async (u) => {
      calls.push(u.pathname);
      const n = have[u.pathname];
      return n === undefined ? null : img(n);
    };
    return { fetcher, calls };
  }
  const MQ = new URL("https://i.ytimg.com/vi/abc/mqdefault.jpg");

  it("serves maxresdefault when it exists", async () => {
    const { fetcher, calls } = upstream({ "/vi/abc/maxresdefault.jpg": 1, "/vi/abc/hq720.jpg": 2, "/vi/abc/mqdefault.jpg": 3 });
    expect((await createLargeCoverFetcher(fetcher)(MQ))?.body[0]).toBe(1);
    expect(calls).toEqual(["/vi/abc/maxresdefault.jpg"]);
  });

  it("falls back on 404: maxresdefault, hq720, original, in that order", async () => {
    const a = upstream({ "/vi/abc/hq720.jpg": 2, "/vi/abc/mqdefault.jpg": 3 });
    expect((await createLargeCoverFetcher(a.fetcher)(MQ))?.body[0]).toBe(2);
    expect(a.calls).toEqual(["/vi/abc/maxresdefault.jpg", "/vi/abc/hq720.jpg"]);

    const b = upstream({ "/vi/abc/mqdefault.jpg": 3 });
    expect((await createLargeCoverFetcher(b.fetcher)(MQ))?.body[0]).toBe(3);
    expect(b.calls).toEqual(["/vi/abc/maxresdefault.jpg", "/vi/abc/hq720.jpg", "/vi/abc/mqdefault.jpg"]);

    expect(await createLargeCoverFetcher(upstream({}).fetcher)(MQ)).toBeNull();
  });

  it("remembers which variant worked so the 404 chain is not repeated", async () => {
    const { fetcher, calls } = upstream({ "/vi/abc/mqdefault.jpg": 3 });
    const large = createLargeCoverFetcher(fetcher);
    await large(MQ);
    calls.length = 0;
    expect((await large(MQ))?.body[0]).toBe(3);
    expect(calls).toEqual(["/vi/abc/mqdefault.jpg"]);
  });

  it("forgets after the memo expires", async () => {
    let t = 0;
    const { fetcher, calls } = upstream({ "/vi/abc/mqdefault.jpg": 3 });
    const large = createLargeCoverFetcher(fetcher, { memoTtlMs: 1000, now: () => t });
    await large(MQ);
    t = 2000;
    calls.length = 0;
    await large(MQ);
    expect(calls[0]).toBe("/vi/abc/maxresdefault.jpg");
  });

  it("falls back for SoundCloud, and passes unknown URLs straight through", async () => {
    const { fetcher, calls } = upstream({ "/a-large.jpg": 7 });
    const large = createLargeCoverFetcher(fetcher);
    expect((await large(new URL("https://i1.sndcdn.com/a-large.jpg")))?.body[0]).toBe(7);
    expect(calls).toEqual(["/a-t500x500.jpg", "/a-large.jpg"]);
    calls.length = 0;
    await large(new URL("https://i1.sndcdn.com/other.png"));
    expect(calls).toEqual(["/other.png"]);
  });

  it("goes through the SSRF-safe fetcher: a 1280x720-sized JPEG fits the cap, a huge one does not", async () => {
    const jpeg = new Uint8Array(400_000).fill(1);
    const fetchImpl = vi.fn(async (u: URL | string | Request) =>
      String(u).endsWith("maxresdefault.jpg") ? respond(jpeg, { type: "image/jpeg" }) : respond(null, { status: 404 }),
    ) as unknown as typeof fetch;
    const large = createLargeCoverFetcher(createCoverFetcher({ fetchImpl }));
    expect((await large(MQ))?.body.length).toBe(400_000);
    expect(fetchImpl).toHaveBeenCalledWith(expect.any(URL), expect.objectContaining({ redirect: "manual" }));

    const tooBig = vi.fn(async () => respond(new Uint8Array(2_000_000), { type: "image/jpeg" })) as unknown as typeof fetch;
    expect(await createLargeCoverFetcher(createCoverFetcher({ fetchImpl: tooBig }))(MQ)).toBeNull();
  });
});
