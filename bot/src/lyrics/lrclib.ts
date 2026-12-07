/**
 * HTTP client for LRCLIB (https://lrclib.net/docs).
 *
 * LRCLIB asks clients to identify themselves and to stay polite, so every request goes through one
 * serial queue (a single request in flight, whoever asks), carries a User-Agent naming this
 * project, and a 429 or 503 pauses the whole queue for as long as `Retry-After` says. While paused
 * (and when too many requests already wait) a request fails at once instead of queueing: nothing
 * piles up behind a long pause, and a viewer gets an error to retry rather than a stalled page.
 * User-triggered requests go ahead of background (prefetch) ones.
 * A result is one of: found, not found (the server said so), or an error (anything else). Callers
 * must not cache errors.
 */
import type { LrclibRecord } from "./types.js";

export type LrclibResult<T> = { kind: "ok"; value: T } | { kind: "notFound" } | { kind: "error"; reason: string };

export interface GetQuery {
  trackName: string;
  artistName: string;
  albumName?: string;
  /** Whole seconds. */
  durationSec?: number;
}

export type SearchQuery = { q: string; trackName?: undefined; artistName?: undefined } | { q?: undefined; trackName: string; artistName?: string };

/** `user`: somebody is waiting for the answer; `background`: a prefetch. A user request is sent before any waiting background one. */
export type Priority = "user" | "background";

export interface LrclibClient {
  /** `/api/get`: the one record matching the metadata, if LRCLIB has it. */
  get(query: GetQuery, priority?: Priority): Promise<LrclibResult<LrclibRecord>>;
  /** `/api/search`: up to 20 records. An empty list is "ok", not "notFound". */
  search(query: SearchQuery, priority?: Priority): Promise<LrclibResult<LrclibRecord[]>>;
}

export interface LrclibOptions {
  /** `dcdj/<version> (+<project url>)`. */
  userAgent: string;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  now?: () => number;
  /** Most requests waiting behind the one in flight (default 16); more fail at once. */
  maxWaiting?: number;
  /** Uniform in [0, 1); the jitter added to a Retry-After pause. */
  random?: () => number;
}

const DEFAULT_MAX_WAITING = 16;
const DEFAULT_PAUSE_MS = 30_000;
/** A hostile or broken Retry-After must not park the queue for hours. */
const MAX_PAUSE_MS = 5 * 60_000;
const JITTER = 0.3;

/** `Retry-After` as ms: delta-seconds or an HTTP date; null when absent or unreadable. */
export function parseRetryAfter(header: string | null, now: number): number | null {
  const v = header?.trim();
  if (!v) return null;
  if (/^\d+$/.test(v)) return Number(v) * 1000;
  const at = Date.parse(v);
  return Number.isNaN(at) ? null : Math.max(0, at - now);
}

const str = (v: unknown): string | null => (typeof v === "string" ? v : null);

/** Validates one item of an LRCLIB response; null when it is not a usable record. */
export function toRecord(raw: unknown): LrclibRecord | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== "number" || typeof r.trackName !== "string" || typeof r.artistName !== "string") return null;
  return {
    id: r.id,
    trackName: r.trackName,
    artistName: r.artistName,
    albumName: str(r.albumName) ?? "",
    duration: typeof r.duration === "number" && Number.isFinite(r.duration) ? r.duration : null,
    instrumental: r.instrumental === true,
    plainLyrics: str(r.plainLyrics),
    syncedLyrics: str(r.syncedLyrics),
  };
}

export function createLrclibClient(options: LrclibOptions): LrclibClient {
  const fetchImpl = options.fetchImpl ?? fetch;
  const base = options.baseUrl ?? "https://lrclib.net";
  const timeoutMs = options.timeoutMs ?? 5_000;
  const now = options.now ?? Date.now;
  const random = options.random ?? Math.random;
  const maxWaiting = options.maxWaiting ?? DEFAULT_MAX_WAITING;

  let pausedUntil = 0;
  const pauseFor = (ms: number) => {
    const withJitter = Math.min(MAX_PAUSE_MS, ms) * (1 + JITTER * random());
    pausedUntil = Math.max(pausedUntil, now() + withJitter);
  };
  const paused = (): LrclibResult<never> | null => (pausedUntil > now() ? { kind: "error", reason: "paused (Retry-After)" } : null);

  /**
   * The queue: one request in flight; the next one starts when it has finished, however it ended,
   * and is the oldest waiting user request, else the oldest background one.
   */
  const waiting: Record<Priority, (() => void)[]> = { user: [], background: [] };
  let busy = false;
  const pump = () => {
    if (busy) return;
    const next = waiting.user.shift() ?? waiting.background.shift();
    if (!next) return;
    busy = true;
    next();
  };
  const serially = <T>(priority: Priority, task: () => Promise<LrclibResult<T>>): Promise<LrclibResult<T>> => {
    const refused = paused();
    if (refused) return Promise.resolve(refused);
    if (waiting.user.length + waiting.background.length >= maxWaiting) return Promise.resolve({ kind: "error", reason: "queue full" });
    return new Promise((resolve) => {
      waiting[priority].push(() => {
        // A 429 may have come in while this one waited its turn: sending now would only be refused again.
        const stopped = paused();
        const run = stopped ? Promise.resolve<LrclibResult<T>>(stopped) : task().catch((err): LrclibResult<T> => ({ kind: "error", reason: `request failed: ${(err as Error).message}` }));
        void run.then((res) => {
          busy = false;
          resolve(res);
          pump();
        });
      });
      pump();
    });
  };

  async function request<T>(priority: Priority, path: string, params: Record<string, string | undefined>, onOk: (json: unknown) => T | null, notFoundIs404: boolean): Promise<LrclibResult<T>> {
    return serially<T>(priority, async (): Promise<LrclibResult<T>> => {
      const url = new URL(path, base);
      for (const [k, v] of Object.entries(params)) if (v) url.searchParams.set(k, v);

      try {
        const res = await fetchImpl(url, {
          headers: { "user-agent": options.userAgent, accept: "application/json" },
          signal: AbortSignal.timeout(timeoutMs),
          redirect: "error",
        });
        const text = await res.text();
        if (res.status === 429 || res.status === 503) {
          pauseFor(parseRetryAfter(res.headers.get("retry-after"), now()) ?? DEFAULT_PAUSE_MS);
          return { kind: "error", reason: `HTTP ${res.status}` };
        }
        // Gateways answer errors with HTML: only a JSON body counts as LRCLIB speaking.
        const json = (res.headers.get("content-type") ?? "").toLowerCase().includes("json") ? parseJson(text) : undefined;
        if (res.status === 404 && notFoundIs404 && json !== undefined) return { kind: "notFound" };
        if (res.status !== 200) return { kind: "error", reason: `HTTP ${res.status}` };
        if (json === undefined) return { kind: "error", reason: "response is not JSON" };
        const value: T | null = onOk(json);
        return value === null ? { kind: "error", reason: "unexpected response shape" } : { kind: "ok", value };
      } catch (err) {
        return { kind: "error", reason: (err as Error).name === "TimeoutError" ? "timeout" : `request failed: ${(err as Error).message}` };
      }
    });
  }

  return {
    get: (q, priority = "user") =>
      request(
        priority,
        "/api/get",
        { track_name: q.trackName, artist_name: q.artistName, album_name: q.albumName, duration: q.durationSec === undefined ? undefined : String(q.durationSec) },
        toRecord,
        true,
      ),
    search: (q, priority = "user") =>
      request(
        priority,
        "/api/search",
        { q: q.q, track_name: q.trackName, artist_name: q.artistName },
        (json) => (Array.isArray(json) ? json.map(toRecord).filter((r): r is LrclibRecord => r !== null) : null),
        false,
      ),
  };
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
