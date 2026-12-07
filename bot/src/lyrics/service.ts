import type { Logger } from "pino";
import type { Locale } from "../messages.js";
import type { SubtitleTrack, TrackInfo } from "../musicClient.js";
import type { CachedLyrics, LyricsCache } from "./cache.js";
import type { LrclibClient, LrclibResult, Priority } from "./lrclib.js";
import { parseLrc, type LyricLine } from "./lrc.js";
import { isGuessedMatch, pickMatch } from "./match.js";
import { analyzeTitle, normalize, scriptHalves } from "./title.js";
import type { LrclibRecord } from "./types.js";
import { fetchSubtitleTrack, formatLrc, pickSubtitleLang, type FetchSubtitleResult } from "./youtube.js";

/** A "none" verdict is asked again after this long: LRCLIB keeps adding songs in the background. */
export const NONE_RECHECK_MS = 7 * 24 * 60 * 60 * 1000;
/**
 * ...but a track looked up by its bare title (no artist, song name or channel yet: a prefetch that ran before the
 * server had the metadata) is asked again after this long, since the lookup had little to go on.
 */
export const TITLE_ONLY_RECHECK_MS = 60 * 60 * 1000;

export type LyricsSource = "lrclib" | "youtube";

export interface LyricsSourceOption {
  source: LyricsSource;
  lang?: string;
  label: string;
}

/** What viewers get. A reported song looks like `none`. */
export interface LyricsResult {
  status: "synced" | "plain" | "instrumental" | "none";
  /** `synced` only. */
  lines?: LyricLine[];
  /** `plain` only. */
  plain?: string;
  /** Which LRCLIB song the lyrics belong to. */
  match?: { trackName: string; artistName: string };
  source?: LyricsSource;
  lang?: string;
  available?: LyricsSourceOption[];
}

export interface LyricsGetOptions {
  waitMs: number;
  locale?: Locale;
  source?: LyricsSource;
  lang?: string;
}

/** `get` waited as long as it was allowed to; the lookup carries on in the background. */
export class LyricsTimeoutError extends Error {
  constructor() {
    super("lyrics lookup timed out");
  }
}

/** LRCLIB could not be asked or answered with something unusable. Nothing was cached. */
export class LyricsUnavailableError extends Error {}

/** The parts of a track the lookup reads. */
export type LyricsTrack = Pick<TrackInfo, "url" | "title" | "durationMs" | "artist" | "trackName" | "album" | "channel">;

export interface SubtitleProvider {
  list: (url: string) => Promise<SubtitleTrack[]>;
  fetch?: (track: SubtitleTrack) => Promise<FetchSubtitleResult>;
}

export interface LyricsServiceOptions {
  client: LrclibClient;
  cache: LyricsCache;
  log: Logger;
  now?: () => number;
  subtitles?: SubtitleProvider;
}

/** The lookup stopped on purpose (nobody wants the answer any more): nothing was cached. */
class LookupAbandoned extends Error {}

/** A lookup in progress, shared by everybody asking for its url. */
interface Inflight {
  promise: Promise<LyricsResult>;
  /** A viewer asked for the answer: the lookup is worth finishing and goes ahead of prefetches. */
  wanted: boolean;
  /** Prefetch only: whether the track the lookup was started for is still playing. */
  isStillCurrent?: () => boolean;
}

/** How a LRCLIB record would be stored, or null when it has nothing usable. */
function classify(r: LrclibRecord): Pick<CachedLyrics, "status" | "synced" | "plain"> | null {
  const synced = r.syncedLyrics?.trim() ? r.syncedLyrics : null;
  const plain = r.plainLyrics?.trim() ? r.plainLyrics : null;
  if (r.instrumental) return { status: "instrumental", synced: null, plain: null };
  // LRC that parses to no lines at all is not "synced": fall back to the plain text.
  if (synced && parseLrc(synced).length > 0) return { status: "synced", synced, plain };
  if (plain) return { status: "plain", synced: null, plain };
  return null;
}

/** Nothing but a title to go on. */
const titleOnly = (t: LyricsTrack) => !t.artist?.trim() && !t.trackName?.trim() && !t.channel?.trim();

function toResult(row: CachedLyrics): LyricsResult {
  const match = { trackName: row.trackName, artistName: row.artistName };
  switch (row.status) {
    case "instrumental":
      return { status: "instrumental", match };
    case "synced": {
      const lines = parseLrc(row.synced ?? "");
      if (lines.length > 0) return { status: "synced", lines, match };
      return row.plain ? { status: "plain", plain: row.plain, match } : { status: "none" };
    }
    case "plain":
      return row.plain ? { status: "plain", plain: row.plain, match } : { status: "none" };
    default:
      return { status: "none" };
  }
}

/**
 * Lyrics for tracks, from the SQLite cache or else LRCLIB. A track is looked up at most once at a
 * time (keyed by its url): callers asking meanwhile share that lookup.
 */
export class LyricsService {
  private readonly inflight = new Map<string, Inflight>();
  private readonly metaInflight = new Map<string, Promise<{ tracks: SubtitleTrack[]; fromCache: boolean }>>();
  private readonly ytTrackInflight = new Map<string, Promise<FetchSubtitleResult>>();
  private readonly now: () => number;

  constructor(private readonly opts: LyricsServiceOptions) {
    this.now = opts.now ?? Date.now;
  }

  /**
   * Start looking in the background so the lyrics are ready when somebody opens the tab. Never throws.
   * `isStillCurrent` says whether the track still plays: once it does not (and no viewer asked for these lyrics)
   * the lookup stops before its next request and caches nothing, so skipped tracks do not queue up behind LRCLIB.
   */
  prefetch(track: LyricsTrack, isStillCurrent?: () => boolean): void {
    this.lookup(track, false, isStillCurrent)
      .then((res) => {
        if (res.status !== "synced" && this.opts.subtitles && (isStillCurrent?.() ?? true)) {
          return this.discoverSubtitles(track.url);
        }
        return undefined;
      })
      .catch((err) => this.opts.log.debug({ err: (err as Error).message, url: track.url }, "lyrics prefetch failed"));
  }

  /**
   * The lyrics, waiting for a lookup in progress (or starting one) for at most `waitMs`.
   * Rejects with LyricsTimeoutError after that (the lookup keeps going) or LyricsUnavailableError.
   */
  async get(track: LyricsTrack, opts: LyricsGetOptions): Promise<LyricsResult> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new LyricsTimeoutError()), opts.waitMs);
    });
    const work = this.opts.subtitles ? this.getWithSubtitles(track, opts) : this.lookup(track, true);
    try {
      return await Promise.race([work, timeout]);
    } finally {
      clearTimeout(timer);
    }
  }

  /** Stop showing this song's lyrics (or one YouTube subtitle track), for good ("these are wrong"). */
  report(url: string, source?: LyricsSource, lang?: string): void {
    if (source === "youtube" && lang) {
      this.opts.cache.reportTrack(url, lang, this.now());
      return;
    }
    this.opts.cache.put({ url, status: "reported", lrclibId: null, trackName: "", artistName: "", synced: null, plain: null, fetchedAt: this.now(), recheckAfterMs: null });
  }

  private async discoverSubtitles(url: string, force = false): Promise<{ tracks: SubtitleTrack[]; fromCache: boolean }> {
    const provider = this.opts.subtitles;
    if (!provider) return { tracks: [], fromCache: false };
    const cachedMeta = this.opts.cache.getMeta(url);
    if (!force && cachedMeta && this.now() - cachedMeta.fetchedAt < NONE_RECHECK_MS) {
      return { tracks: cachedMeta.tracks, fromCache: true };
    }

    if (!force) {
      const existing = this.metaInflight.get(url);
      if (existing) return existing;
    }

    const pending = provider
      .list(url)
      .then((tracks) => {
        this.opts.cache.putMeta(url, tracks, this.now());
        return { tracks, fromCache: false };
      })
      .catch((err: unknown) => {
        this.opts.log.debug({ err: (err as Error).message, url }, "youtube subtitle discovery failed");
        return { tracks: force ? (cachedMeta?.tracks ?? []) : [], fromCache: force };
      })
      .finally(() => {
        if (this.metaInflight.get(url) === pending) this.metaInflight.delete(url);
      });
    this.metaInflight.set(url, pending);
    return pending;
  }

  private usableSubtitles(url: string, tracks: readonly SubtitleTrack[]): SubtitleTrack[] {
    const now = this.now();
    return tracks.filter((t) => {
      const cached = this.opts.cache.getTrack(url, t.lang);
      if (!cached) return true;
      if (cached.status === "reported") return false;
      if (cached.status === "none" && now - cached.fetchedAt < NONE_RECHECK_MS) return false;
      return true;
    });
  }

  private buildAvailable(lrclib: LyricsResult, ytTracks: readonly SubtitleTrack[]): LyricsSourceOption[] {
    const available: LyricsSourceOption[] = [];
    if (lrclib.status === "synced" || lrclib.status === "plain" || lrclib.status === "instrumental") {
      available.push({ source: "lrclib", label: "LRCLIB" });
    }
    for (const t of ytTracks) {
      available.push({ source: "youtube", lang: t.lang, label: t.name || t.lang });
    }
    return available;
  }

  private fetchYoutubeTrackOnce(url: string, track: SubtitleTrack): Promise<FetchSubtitleResult> {
    const key = `${url}\0${track.lang}\0${track.url}`;
    const existing = this.ytTrackInflight.get(key);
    if (existing) return existing;

    const fetcher = this.opts.subtitles?.fetch ?? fetchSubtitleTrack;
    const pending = fetcher(track)
      .then((res): FetchSubtitleResult => {
        // Reported while the fetch was in flight: that verdict wins.
        if (this.opts.cache.getTrack(url, track.lang)?.status === "reported") return { kind: "empty" };
        if (res.kind === "ok" && res.lines.length > 0) {
          this.opts.cache.putTrack({
            url,
            lang: track.lang,
            name: track.name,
            status: "synced",
            synced: formatLrc(res.lines),
            fetchedAt: this.now(),
          });
          return res;
        }
        if (res.kind === "empty" || (res.kind === "ok" && res.lines.length === 0)) {
          this.opts.cache.putTrack({
            url,
            lang: track.lang,
            name: track.name,
            status: "none",
            synced: null,
            fetchedAt: this.now(),
          });
          return { kind: "empty" };
        }
        // Transient error or expired URL: do not cache `none`.
        return { kind: "error" };
      })
      .catch((): FetchSubtitleResult => ({ kind: "error" }))
      .finally(() => {
        if (this.ytTrackInflight.get(key) === pending) this.ytTrackInflight.delete(key);
      });
    this.ytTrackInflight.set(key, pending);
    return pending;
  }

  private async loadYoutubeLines(
    url: string,
    track: SubtitleTrack,
    meta: { tracks: SubtitleTrack[]; fromCache: boolean },
  ): Promise<{ lines: LyricLine[] | null; tracks: SubtitleTrack[] }> {
    const cached = this.opts.cache.getTrack(url, track.lang);
    if (cached) {
      if (cached.status === "reported") return { lines: null, tracks: meta.tracks };
      if (cached.status === "none" && this.now() - cached.fetchedAt < NONE_RECHECK_MS) return { lines: null, tracks: meta.tracks };
      if (cached.status === "synced") {
        const lines = parseLrc(cached.synced ?? "");
        if (lines.length > 0) return { lines, tracks: meta.tracks };
      }
    }

    let res = await this.fetchYoutubeTrackOnce(url, track);
    let tracks = meta.tracks;
    if (res.kind === "error" && meta.fromCache) {
      const refreshed = await this.discoverSubtitles(url, true);
      if (!refreshed.fromCache) {
        tracks = refreshed.tracks;
        const freshTrack = refreshed.tracks.find((t) => t.lang === track.lang);
        if (freshTrack) {
          res = await this.fetchYoutubeTrackOnce(url, freshTrack);
        }
      }
    }
    return { lines: res.kind === "ok" ? res.lines : null, tracks };
  }

  private async getWithSubtitles(track: LyricsTrack, opts: LyricsGetOptions): Promise<LyricsResult> {
    const locale = opts.locale ?? "en";

    if (opts.source === "lrclib") {
      const [lrclib, discovery] = await Promise.all([this.lookup(track, true), this.discoverSubtitles(track.url)]);
      const available = this.buildAvailable(lrclib, this.usableSubtitles(track.url, discovery.tracks));
      return lrclib.status === "none" ? { ...lrclib, available } : { ...lrclib, source: "lrclib", available };
    }

    let lrclibError: unknown = null;
    const lrclibPromise = this.lookup(track, true).catch((err) => {
      lrclibError = err;
      return { status: "none" } as LyricsResult;
    });
    const [lrclib, initialDiscovery] = await Promise.all([lrclibPromise, this.discoverSubtitles(track.url)]);
    let allTracks = initialDiscovery.tracks;

    if (opts.source === "youtube") {
      const usable = this.usableSubtitles(track.url, allTracks);
      const targetLang = opts.lang ?? pickSubtitleLang(usable, locale);
      const target = targetLang ? usable.find((t) => t.lang === targetLang) : undefined;
      if (!target) {
        return { status: "none", available: this.buildAvailable(lrclib, usable) };
      }
      const loaded = await this.loadYoutubeLines(track.url, target, initialDiscovery);
      allTracks = loaded.tracks;
      const latestUsable = this.usableSubtitles(track.url, allTracks);
      if (loaded.lines) {
        return {
          status: "synced",
          source: "youtube",
          lang: target.lang,
          lines: loaded.lines,
          available: this.buildAvailable(lrclib, latestUsable),
        };
      }
      return { status: "none", available: this.buildAvailable(lrclib, latestUsable) };
    }

    // Default auto selection: LRCLIB synced -> YouTube CC -> LRCLIB plain/instrumental/none.
    const usable = this.usableSubtitles(track.url, allTracks);
    if (lrclib.status === "synced") {
      return { ...lrclib, source: "lrclib", available: this.buildAvailable(lrclib, usable) };
    }

    if (usable.length > 0) {
      const firstLang = pickSubtitleLang(usable, locale);
      const firstTrack = firstLang ? usable.find((t) => t.lang === firstLang) : undefined;
      if (firstTrack) {
        const firstLoaded = await this.loadYoutubeLines(track.url, firstTrack, initialDiscovery);
        allTracks = firstLoaded.tracks;
        if (firstLoaded.lines) {
          return {
            status: "synced",
            source: "youtube",
            lang: firstTrack.lang,
            lines: firstLoaded.lines,
            available: this.buildAvailable(lrclib, this.usableSubtitles(track.url, allTracks)),
          };
        }
        // First track failed or parsed to <2 lines; try next available track once.
        const remaining = this.usableSubtitles(track.url, allTracks).filter((t) => t.lang !== firstTrack.lang);
        const nextLang = pickSubtitleLang(remaining, locale);
        const nextTrack = nextLang ? remaining.find((t) => t.lang === nextLang) : undefined;
        if (nextTrack) {
          const nextLoaded = await this.loadYoutubeLines(track.url, nextTrack, { tracks: allTracks, fromCache: false });
          if (nextLoaded.lines) {
            return {
              status: "synced",
              source: "youtube",
              lang: nextTrack.lang,
              lines: nextLoaded.lines,
              available: this.buildAvailable(lrclib, this.usableSubtitles(track.url, allTracks)),
            };
          }
        }
      }
    }

    const finalUsable = this.usableSubtitles(track.url, allTracks);
    if (lrclibError && lrclib.status === "none" && finalUsable.length === 0) {
      throw lrclibError;
    }
    const available = this.buildAvailable(lrclib, finalUsable);
    return lrclib.status === "none" ? { ...lrclib, available } : { ...lrclib, source: "lrclib", available };
  }

  private lookup(track: LyricsTrack, wanted: boolean, isStillCurrent?: () => boolean): Promise<LyricsResult> {
    const cached = this.fromCache(track.url);
    if (cached) return Promise.resolve(cached);
    const existing = this.inflight.get(track.url);
    if (existing) {
      if (wanted) existing.wanted = true;
      return existing.promise;
    }
    const entry: Inflight = { promise: undefined as unknown as Promise<LyricsResult>, wanted, isStillCurrent };
    entry.promise = this.fetchAndStore(track, entry).finally(() => {
      if (this.inflight.get(track.url) === entry) this.inflight.delete(track.url);
    });
    this.inflight.set(track.url, entry);
    return entry.promise;
  }

  private fromCache(url: string): LyricsResult | null {
    const row = this.opts.cache.get(url);
    if (!row) return null;
    if (row.status === "none" && this.now() - row.fetchedAt >= (row.recheckAfterMs ?? NONE_RECHECK_MS)) return null;
    return toResult(row);
  }

  private async fetchAndStore(track: LyricsTrack, entry: Inflight): Promise<LyricsResult> {
    let record: LrclibRecord | null;
    try {
      record = await this.search(track, entry);
    } catch (err) {
      if (err instanceof LookupAbandoned) return { status: "none" };
      throw err;
    }
    // Reported while the request was out: that verdict wins.
    if (this.opts.cache.get(track.url)?.status === "reported") return { status: "none" };

    const kind = record ? classify(record) : null;
    const row: CachedLyrics = {
      url: track.url,
      status: kind?.status ?? "none",
      lrclibId: record && kind ? record.id : null,
      trackName: record && kind ? record.trackName : "",
      artistName: record && kind ? record.artistName : "",
      synced: kind?.synced ?? null,
      plain: kind?.plain ?? null,
      fetchedAt: this.now(),
      recheckAfterMs: !kind && titleOnly(track) ? TITLE_ONLY_RECHECK_MS : null,
    };
    this.opts.cache.put(row);
    return toResult(row);
  }

  /** The three-step lookup; null when LRCLIB has nothing trustworthy. Throws LyricsUnavailableError on any failure. */
  private async search(track: LyricsTrack, entry: Inflight): Promise<LrclibRecord | null> {
    const { client } = this.opts;
    /** Before every request: stop (leaving nothing cached) once nobody wants the answer. */
    const proceed = () => {
      if (entry.wanted || (entry.isStillCurrent?.() ?? true)) return;
      if (this.inflight.get(track.url) === entry) this.inflight.delete(track.url); // a viewer asking from now on starts afresh
      throw new LookupAbandoned();
    };
    const priority = (): Priority => (entry.wanted ? "user" : "background");
    const durationSec = track.durationMs > 0 ? Math.round(track.durationMs / 1000) : undefined;
    const tried = new Set<string>();
    const unwrap = <T>(res: LrclibResult<T>): T | null => {
      if (res.kind === "error") throw new LyricsUnavailableError(res.reason);
      return res.kind === "ok" ? res.value : null;
    };
    let gets = 0;
    let found: LrclibRecord | null = null;
    /** One /get unless the same artist and song were asked already; true (and `found` set) on a hit. */
    const tryExact = async (artistName: string, trackName: string, albumName?: string, guessed = false): Promise<boolean> => {
      const key = `${normalize(artistName)}|${normalize(trackName)}`;
      if (tried.has(key)) return false;
      tried.add(key);
      gets++;
      proceed();
      const hit = unwrap(await client.get({ trackName, artistName, albumName: albumName || undefined, durationSec }, priority()));
      // A reading that was only guessed (artist taken from the channel, sides swapped) gets the checks a search hit gets.
      found = hit && classify(hit) && (!guessed || isGuessedMatch(hit, { track: trackName, durationMs: track.durationMs })) ? hit : null;
      return found !== null;
    };

    // At most 4 requests per track: up to 3 exact lookups, then one search.
    // 1. The metadata the server (or Spotify) gave us.
    const metaArtist = track.artist?.trim() ?? "";
    const metaName = track.trackName?.trim() ?? "";
    const hasMeta = Boolean(metaArtist && metaName);
    if (hasMeta && (await tryExact(metaArtist, metaName, track.album?.trim()))) return found;

    // 2. The cleaned-up title (skipped when it says what step 1 already asked), then, when the title is bilingual or
    //    written "Song / Artist", its other readings (CJK half, Latin half, sides swapped). Only an artist read from the
    //    title, never one guessed from the channel name, gets the extra readings. /get takes whatever is close, so a
    //    guessed reading (the channel as artist, the sides of "Song / Artist" swapped) is checked like a search hit.
    const parsed = analyzeTitle(track.title, track.channel);
    const readings =
      parsed.artist && parsed.track
        ? [{ artist: parsed.artist, track: parsed.track, guessed: parsed.artistFrom === "channel" }, ...parsed.alternatives.map((a) => ({ ...a, guessed: parsed.artistLoose === true }))]
        : [];
    for (const r of readings) {
      if (gets >= 3) break;
      if (await tryExact(r.artist, r.track, undefined, r.guessed)) return found;
    }

    // 3. Search. Accurate metadata beats what was guessed from the title. An artist that is only the channel's name
    //    would hide the song from the search, so then the song name alone is searched and the match decides.
    const wanted = hasMeta ? { artist: metaArtist, track: metaName } : parsed;
    if (!wanted.track) return null;
    const artistKnown = hasMeta || parsed.artistFrom === "title";
    // "周杰倫 Jay Chou" would match no artist filter: search by song name and check each half of the artist instead.
    const halves = hasMeta ? {} : scriptHalves(wanted.artist);
    const loose = !hasMeta && parsed.artistLoose === true;
    const filtered = artistKnown && !halves.cjk && !loose;
    proceed();
    const list = unwrap(
      await client.search(
        filtered
          ? wanted.artist ? { trackName: wanted.track, artistName: wanted.artist } : { q: wanted.track }
          : { q: scriptHalves(wanted.track).cjk ?? wanted.track }, // the CJK half of a bilingual name searches best
        priority(),
      ),
    );
    if (!list) return null;
    const usable = list.filter((r) => classify(r) !== null);
    const artists = !artistKnown ? [""] : halves.cjk ? [wanted.artist, halves.cjk, halves.latin!] : loose ? [wanted.artist, wanted.artist.split(/\s+/)[0]!] : [wanted.artist];
    for (const artist of artists) {
      const hit = pickMatch(usable, { track: wanted.track, artist, durationMs: track.durationMs });
      if (hit) return hit;
    }
    return null;
  }
}
