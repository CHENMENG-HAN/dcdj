/**
 * Same-origin proxy for track artwork.
 *
 * Why it exists: the page reads each cover's pixels to tint the UI with its dominant color, and a
 * browser refuses to read pixels of a cross-origin image unless the image host sends CORS headers
 * (YouTube's CDN does not promise to). Serving the artwork from our own origin makes that work,
 * and means visitors' browsers never contact YouTube/SoundCloud servers (so the Content-Security-Policy
 * `img-src` can be `'self'`).
 *
 * It is a fetch-on-behalf-of-the-user endpoint, so it is deliberately narrow (SSRF safety):
 * only https URLs on an allow-list of artwork hosts, no redirects followed, raster image types
 * only, a hard size cap and timeout, and a small in-memory cache.
 */

export interface CoverImage {
  body: Buffer;
  type: string;
}

/** Fetch an allowed artwork URL; null when it cannot be served. */
export type CoverFetcher = (url: URL) => Promise<CoverImage | null>;

const MAX_URL_LENGTH = 512;
/** Raster formats only: an SVG served from our origin could run script if opened directly. */
const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif", "image/avif"]);

/** Same hosts the music server accepts for thumbnails (music-server/src/thumbnail.rs). */
export function isAllowedCoverHost(host: string): boolean {
  return host === "i.ytimg.com" || host === "i.scdn.co" || host === "sndcdn.com" || host.endsWith(".sndcdn.com");
}

/** Parse and validate the `u` parameter; null when it is not an artwork URL we may fetch. */
export function parseCoverUrl(raw: string): URL | null {
  if (raw.length === 0 || raw.length > MAX_URL_LENGTH) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  if (url.username || url.password) return null;
  if (url.port && url.port !== "443") return null;
  if (!isAllowedCoverHost(url.hostname)) return null;
  return url;
}

export interface CoverFetcherOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  maxBytes?: number;
  /** Total bytes of images kept in memory. */
  cacheBytes?: number;
  /** How long an entry (including a remembered failure) stays valid. */
  ttlMs?: number;
  now?: () => number;
}

interface Entry {
  image: CoverImage | null;
  expires: number;
}

export function createCoverFetcher(options: CoverFetcherOptions = {}): CoverFetcher {
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 5_000;
  const maxBytes = options.maxBytes ?? 1_500_000;
  const cacheBytes = options.cacheBytes ?? 32 * 1024 * 1024;
  const ttlMs = options.ttlMs ?? 60 * 60 * 1000;
  const failureTtlMs = 60 * 1000;
  const now = options.now ?? Date.now;

  // Map keeps insertion order, so the first key is the least recently used one.
  const cache = new Map<string, Entry>();
  const inflight = new Map<string, Promise<CoverImage | null>>();
  let used = 0;

  const size = (e: Entry) => e.image?.body.length ?? 0;
  const drop = (key: string) => {
    const e = cache.get(key);
    if (e) used -= size(e);
    cache.delete(key);
  };
  const store = (key: string, image: CoverImage | null) => {
    drop(key);
    const entry: Entry = { image, expires: now() + (image ? ttlMs : failureTtlMs) };
    cache.set(key, entry);
    used += size(entry);
    for (const oldest of cache.keys()) {
      if (used <= cacheBytes) break;
      drop(oldest);
    }
  };

  async function download(url: URL): Promise<CoverImage | null> {
    const res = await fetchImpl(url, { redirect: "manual", signal: AbortSignal.timeout(timeoutMs), headers: { accept: "image/*" } });
    if (res.status !== 200 || !res.body) {
      await res.body?.cancel().catch(() => undefined);
      return null;
    }
    const type = (res.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
    if (!IMAGE_TYPES.has(type)) {
      await res.body.cancel().catch(() => undefined);
      return null;
    }
    const declared = Number(res.headers.get("content-length") ?? 0);
    if (declared > maxBytes) {
      await res.body.cancel().catch(() => undefined);
      return null;
    }
    // Do not trust Content-Length: stop reading once the cap is passed.
    const chunks: Buffer[] = [];
    let total = 0;
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return null;
      }
      chunks.push(Buffer.from(value));
    }
    return total === 0 ? null : { body: Buffer.concat(chunks, total), type };
  }

  return async (url) => {
    const key = url.href;
    const hit = cache.get(key);
    if (hit && hit.expires > now()) {
      // Refresh recency.
      cache.delete(key);
      cache.set(key, hit);
      return hit.image;
    }
    if (hit) drop(key);

    // Many viewers asking for the same new cover at once share one upstream request.
    const pending = inflight.get(key);
    if (pending) return pending;
    const request = download(url)
      .catch(() => null)
      .then((image) => {
        store(key, image);
        return image;
      })
      .finally(() => inflight.delete(key));
    inflight.set(key, request);
    return request;
  };
}

// ------------------------- higher-resolution variants (size=large) -------------------------

/** The `size` query values `/api/cover` accepts. Absent means the URL as given (small list thumbnails). */
export const COVER_SIZES = ["large"] as const;
export type CoverSize = (typeof COVER_SIZES)[number];

const YT_PATH = /^\/(vi|vi_webp)\/([\w-]+)\/[\w-]+\.(jpg|webp)$/;
const SC_LARGE = /-large\.jpg$/;

/**
 * Where to try fetching a larger version of an artwork URL, best first, always ending with the
 * URL itself. `key` identifies the track, so the variant that worked can be remembered; null when
 * the URL has no known larger variant (it then passes through unchanged).
 *
 * YouTube: `maxresdefault` (1280x720) then `hq720`; either answers 404 when the video has none.
 * `hqdefault`/`sddefault` are deliberately absent: they are 4:3 with black bars, which a square
 * crop would show. SoundCloud: the 100x100 `-large` becomes `-t500x500`.
 */
export function largeCoverCandidates(url: URL): { key: string | null; urls: URL[] } {
  const yt = url.hostname === "i.ytimg.com" ? YT_PATH.exec(url.pathname) : null;
  if (yt) {
    const [, dir, id, ext] = yt as unknown as [string, string, string, string];
    const variant = (name: string) => new URL(`https://i.ytimg.com/${dir}/${id}/${name}.${ext}`);
    return { key: `yt:${id}`, urls: dedupe([variant("maxresdefault"), variant("hq720"), url]) };
  }
  if ((url.hostname === "sndcdn.com" || url.hostname.endsWith(".sndcdn.com")) && SC_LARGE.test(url.pathname)) {
    const big = new URL(url);
    big.pathname = url.pathname.replace(SC_LARGE, "-t500x500.jpg");
    big.search = "";
    return { key: `sc:${url.hostname}${url.pathname}`, urls: dedupe([big, url]) };
  }
  return { key: null, urls: [url] };
}

function dedupe(urls: URL[]): URL[] {
  const seen = new Set<string>();
  return urls.filter((u) => !seen.has(u.href) && seen.add(u.href));
}

export interface LargeCoverOptions {
  /** How long a remembered "variant N works, the ones before it 404" stays valid. */
  memoTtlMs?: number;
  maxMemo?: number;
  now?: () => number;
}

/**
 * Wraps a fetcher so it serves the largest available variant, falling back down the chain. The
 * wrapped fetcher does the SSRF-safe fetching and caches each resolved URL; this only remembers,
 * per track, where in the chain to start so a 404 chain is not walked on every request.
 */
export function createLargeCoverFetcher(fetcher: CoverFetcher, options: LargeCoverOptions = {}): CoverFetcher {
  const ttl = options.memoTtlMs ?? 30 * 60 * 1000;
  const maxMemo = options.maxMemo ?? 5_000;
  const now = options.now ?? Date.now;
  const memo = new Map<string, { start: number; expires: number }>();

  return async (url) => {
    const { key, urls } = largeCoverCandidates(url);
    let start = 0;
    if (key) {
      const hit = memo.get(key);
      if (hit && hit.expires > now()) start = hit.start;
    }
    for (let i = start; i < urls.length; i++) {
      const image = await fetcher(urls[i]!);
      if (!image) continue;
      if (key) {
        memo.delete(key);
        memo.set(key, { start: i, expires: now() + ttl });
        for (const oldest of memo.keys()) {
          if (memo.size <= maxMemo) break;
          memo.delete(oldest);
        }
      }
      return image;
    }
    return null;
  };
}
