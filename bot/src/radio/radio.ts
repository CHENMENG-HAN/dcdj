import type { Logger } from "pino";
import { AUTOPLAY_HISTORY } from "../autoplay.js";
import type { Database } from "../database.js";
import { isRadioRequester, radioRequester } from "../messages.js";
import { type MusicApi, type MusicEvent, type Placement, type TrackInfo, YOUTUBE_BLOCKED_MESSAGE } from "../musicClient.js";
import type { PlayOutcome, PlayRequest } from "../playFlow.js";
import type { Station } from "./stations.js";
import type { PoolTrack, RadioStore } from "./store.js";

/** A radio track that does not become playable this fast is skipped (and blacklisted). */
export const RADIO_START_TIMEOUT_MS = 3_000;
/** Longest track a station plays; unknown lengths (0) are dropped too. */
export const MAX_RADIO_TRACK_MS = 10 * 60_000;
/** Entries read from each source playlist. */
export const POOL_LIMIT = 500;
/** A pool older than this is refreshed in the background. */
export const POOL_MAX_AGE_MS = 8 * 3_600_000;
/** A failed refresh is not tried again sooner than this. */
export const POOL_RETRY_MS = 30 * 60_000;
/** Opening tracks are re-picked this often, well inside the server's 4 h info freshness. */
export const OPENER_MAX_AGE_MS = 3 * 3_600_000;
/** How long a track that failed after it started stays out of every station. */
export const BLACKLIST_MS = 7 * 86_400_000;
/**
 * How long a track that could not even be prepared (its info could not be extracted: blocked in this country, removed,
 * claimed) stays out. Those reasons rarely go away, so longer.
 */
export const BLACKLIST_UNAVAILABLE_MS = 30 * 86_400_000;
/**
 * Tracks failing at preparation in a row before that looks like an outage rather than bad tracks: from then on they
 * are no longer blacklisted and the next pick waits OUTAGE_BACKOFF_MS, so an outage neither empties the pool nor
 * makes yt-dlp spin.
 */
export const MAX_UNAVAILABLE_IN_A_ROW = 5;
export const OUTAGE_BACKOFF_MS = 30_000;
/** How often the background work looks for stale pools and openers. */
export const TICK_MS = 5 * 60_000;
/**
 * Radio tracks that fail after they started, in a row, before the guild's radio turns itself off: an outage (YouTube,
 * yt-dlp) must not churn through and blacklist a whole pool. Tracks dropped while being prepared do not count: a
 * playlist can hold many that are blocked in this country, and those are skipped before they would play.
 */
export const MAX_FAILURES_IN_A_ROW = 3;

/** Who turned the radio on, so the bot can join their voice channel when it is idle. */
export interface Requester {
  userId: string;
  userChannelId: string;
  botChannelId: string | null;
}

export type StartOutcome = { ok: true } | { ok: false; reason: "unknown" | "unavailable" | "join-failed" };

/** A station as the web console lists it. */
export interface StationInfo {
  id: string;
  name: Station["name"];
  colors: string[];
  icon: string;
  /** Its pool has tracks: it can be started. */
  available: boolean;
}

export interface RadioDeps {
  stations: Station[];
  store: Pick<RadioStore, "pool" | "replacePool" | "poolMeta" | "blacklist" | "blacklisted">;
  music: Pick<MusicApi, "getQueue" | "enqueueTracks" | "removeTrack" | "resolve" | "warm">;
  db: Pick<Database, "listHistory">;
  /** Enqueue for a user, joining their voice channel when the bot is idle (`playForUser`). */
  play: (req: PlayRequest) => Promise<PlayOutcome>;
  log: Logger;
  /** The guild's radio started, switched or stopped: viewers should refresh. */
  onChange?: (guildId: string) => void;
  now?: () => number;
  random?: () => number;
}

/** What a pool is built from: a pool built from other sources is out of date. */
const sourcesKey = (s: Pick<Station, "sources">): string => s.sources.join("\n");

const isRadio = (t: Pick<TrackInfo, "requestedBy"> | undefined): boolean => t !== undefined && isRadioRequester(t.requestedBy);

/** A pool track as a queue entry, requested by the station (so history and the web can name it). */
function toTrack(t: PoolTrack, station: Station): TrackInfo {
  return { id: "", title: t.title, url: t.url, durationMs: t.durationMs, requestedBy: radioRequester(station.id), thumbnailUrl: t.thumbnailUrl, searchQuery: "" };
}

/**
 * Category radio (docs/features/radio.md). A guild's radio is a mode kept in memory: while it is
 * on, the radio keeps exactly one of its tracks waiting at the end of an otherwise empty queue
 * (the "virtual tail"), so the music server prepares and prefetches it like any next track and
 * tracks users add still go first. Pools come from SQLite and are refreshed in the background;
 * each station keeps an opening track warmed on the music server so starting is fast.
 */
export class Radio {
  private readonly byId: Map<string, Station>;
  /** guild → station id */
  private readonly modes = new Map<string, string>();
  /** station id → pool (cached from the store) */
  private readonly pools = new Map<string, PoolTrack[]>();
  /** `${guild}\n${station}` → shuffled tracks not played yet (popped from the end) */
  private readonly bags = new Map<string, PoolTrack[]>();
  /** station id → warmed opening track */
  private readonly openers = new Map<string, { track: PoolTrack; at: number }>();
  private readonly lastAttempt = new Map<string, number>();
  /** Per-guild serialisation of start / fill / stop work. */
  private readonly chains = new Map<string, Promise<void>>();
  private readonly fillQueued = new Set<string>();
  /** guild → when its radio was started and with which track (start latency log) */
  private readonly pendingStart = new Map<string, { at: number; url: string }>();
  /** guild → radio tracks that failed after starting since one last played to its end */
  private readonly failures = new Map<string, number>();
  /** guild → radio tracks dropped at preparation in a row (reset when one starts) */
  private readonly unavailable = new Map<string, number>();
  /** guild → id of the radio track that started last (a failure of that one is a failure to play) */
  private readonly lastStarted = new Map<string, string>();
  private timer: ReturnType<typeof setInterval> | undefined;
  private ticking = false;
  private readonly now: () => number;
  private readonly random: () => number;

  constructor(private readonly d: RadioDeps) {
    this.byId = new Map(d.stations.map((s) => [s.id, s]));
    this.now = d.now ?? Date.now;
    this.random = d.random ?? Math.random;
  }

  stations(): StationInfo[] {
    return this.d.stations.map((s) => ({ id: s.id, name: s.name, colors: s.colors, icon: s.icon, available: this.pool(s.id).length > 0 }));
  }

  station(id: string): Station | undefined {
    return this.byId.get(id);
  }

  /** The station a guild is playing, if its radio is on. */
  stationOf(guildId: string): Station | undefined {
    const id = this.modes.get(guildId);
    return id === undefined ? undefined : this.byId.get(id);
  }

  isOn(guildId: string): boolean {
    return this.modes.has(guildId);
  }

  /** Turn the radio on (or switch station) for a guild. */
  start(guildId: string, stationId: string, who: Requester): Promise<StartOutcome> {
    const station = this.byId.get(stationId);
    if (!station) return Promise.resolve({ ok: false, reason: "unknown" });
    if (this.pool(stationId).length === 0) return Promise.resolve({ ok: false, reason: "unavailable" });
    return this.serial(guildId, () => this.startNow(guildId, station, who));
  }

  /**
   * Turn the radio off because playback was stopped or cleared, or the bot left: forget the mode
   * only (the caller is emptying the queue anyway). Call BEFORE the RPC so its events do not refill.
   */
  stop(guildId: string): void {
    this.pendingStart.delete(guildId);
    this.failures.delete(guildId);
    this.unavailable.delete(guildId);
    if (this.modes.delete(guildId)) this.d.onChange?.(guildId);
  }

  /** Turn the radio off on request: the current track plays on, the waiting radio track goes. */
  turnOff(guildId: string): Promise<void> {
    this.stop(guildId);
    return this.serial(guildId, () => this.removeWaiting(guildId, () => true));
  }

  /** Feed every music-server event here. */
  onEvent(e: MusicEvent): void {
    const { guildId } = e;
    if (e.trackError?.message === YOUTUBE_BLOCKED_MESSAGE) {
      // Nothing can play for a while, and the track is not to blame: no blacklisting, no refills that fail again.
      if (this.isOn(guildId)) {
        this.d.log.warn({ guildId, station: this.modes.get(guildId) }, "radio: YouTube is blocking the music server, turning the radio off");
        this.stop(guildId);
      }
      return;
    }
    let fillDelay = 0;
    if (e.trackError && isRadio(e.trackError.track)) fillDelay = this.onFailure(guildId, e.trackError.track);
    if (e.trackEnded && isRadio(e.trackEnded.track) && e.trackEnded.reason !== "STOPPED") this.failures.delete(guildId);
    if (e.trackStarted && isRadio(e.trackStarted.track)) {
      this.lastStarted.set(guildId, e.trackStarted.track.id);
      this.unavailable.delete(guildId);
    }
    if (e.trackStarted) {
      const pending = this.pendingStart.get(guildId);
      if (pending && e.trackStarted.track.url === pending.url) {
        this.pendingStart.delete(guildId);
        this.d.log.info({ guildId, station: this.modes.get(guildId), startMs: this.now() - pending.at }, "radio: started");
      }
    }
    if (this.isOn(guildId) && (e.trackStarted || e.queueChanged || e.queueEmpty || e.trackError)) this.scheduleFill(guildId, fillDelay);
  }

  /**
   * A radio track failed. One that had started failed to play: it counts toward turning the radio off. One that never
   * started was dropped while being prepared (blocked in this country, removed): it is only kept out for longer, unless
   * so many fail in a row that it looks like an outage. Returns how long the next pick should wait.
   */
  private onFailure(guildId: string, track: TrackInfo): number {
    const station = this.modes.get(guildId);
    if (this.lastStarted.get(guildId) === track.id) {
      const failures = (this.failures.get(guildId) ?? 0) + 1;
      this.failures.set(guildId, failures);
      if (failures >= MAX_FAILURES_IN_A_ROW) {
        // Probably not this track: stop instead of blacklisting the pool one track at a time.
        this.failures.delete(guildId);
        this.d.log.warn({ guildId, station, failures }, "radio: tracks keep failing, turning the radio off");
        this.stop(guildId);
      } else {
        this.d.store.blacklist(track.url, this.now() + BLACKLIST_MS);
        this.d.log.info({ guildId, url: track.url }, "radio: track failed to play, blacklisted");
      }
      return 0;
    }
    const inARow = (this.unavailable.get(guildId) ?? 0) + 1;
    this.unavailable.set(guildId, inARow);
    if (inARow > MAX_UNAVAILABLE_IN_A_ROW) {
      this.d.log.warn({ guildId, station, inARow }, "radio: tracks keep failing at preparation, backing off");
      return OUTAGE_BACKOFF_MS;
    }
    this.d.store.blacklist(track.url, this.now() + BLACKLIST_UNAVAILABLE_MS);
    this.d.log.info({ guildId, url: track.url }, "radio: track unavailable, skipped and blacklisted");
    return 0;
  }

  /** Start the background work (pool refresh, opener warm-up). Safe to call again. */
  startBackground(): void {
    void this.tick();
    if (this.timer) return;
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    this.timer.unref?.();
  }

  stopBackground(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  // ---- background ----------------------------------------------------------------------------

  /** Refresh stale pools, then re-pick and warm stale openers. One station at a time. */
  async tick(): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      for (const s of this.d.stations) {
        const meta = this.d.store.poolMeta(s.id);
        // Rebuilt when old, and at once when the station's playlists changed (a new stations.json).
        const stale = meta === null || this.now() - meta.refreshedAt >= POOL_MAX_AGE_MS || meta.sources !== sourcesKey(s);
        const tried = this.lastAttempt.get(s.id);
        if (stale && (tried === undefined || this.now() - tried >= POOL_RETRY_MS)) await this.refreshPool(s);
      }
      for (const s of this.d.stations) {
        const o = this.openers.get(s.id);
        if (!o || this.now() - o.at >= OPENER_MAX_AGE_MS) await this.prepareOpener(s);
      }
    } finally {
      this.ticking = false;
    }
  }

  /** Expand the station's playlists (background yt-dlp work) and store the playable entries. */
  async refreshPool(s: Station): Promise<void> {
    this.lastAttempt.set(s.id, this.now());
    const seen = new Set<string>();
    const tracks: PoolTrack[] = [];
    let failed = 0;
    for (const url of s.sources) {
      try {
        const r = await this.d.music.resolve(url, POOL_LIMIT, true);
        for (const t of r.tracks) {
          if (!t.url || seen.has(t.url) || t.durationMs <= 0 || t.durationMs > MAX_RADIO_TRACK_MS) continue;
          seen.add(t.url);
          tracks.push({ url: t.url, title: t.title, durationMs: t.durationMs, thumbnailUrl: t.thumbnailUrl });
        }
      } catch (err) {
        failed++;
        this.d.log.warn({ err, station: s.id, url }, "radio: could not read a station source");
      }
    }
    if (tracks.length === 0) {
      this.d.log.warn({ station: s.id, failed }, "radio: refresh found nothing, keeping the old pool");
      return;
    }
    this.d.store.replacePool(s.id, tracks, this.now(), sourcesKey(s));
    this.pools.set(s.id, tracks);
    // Shuffle bags and the opener still hold tracks of the old pool: start over from the new one.
    for (const key of [...this.bags.keys()]) if (key.endsWith(`\n${s.id}`)) this.bags.delete(key);
    this.openers.delete(s.id);
    this.d.log.info({ station: s.id, tracks: tracks.length, failed }, "radio: pool refreshed");
  }

  /** Pick a random opening track for the station and have the music server extract it now. */
  async prepareOpener(s: Station): Promise<void> {
    const black = this.d.store.blacklisted(this.now());
    const candidates = this.pool(s.id).filter((t) => !black.has(t.url));
    if (candidates.length === 0) return;
    const track = candidates[Math.floor(this.random() * candidates.length)]!;
    this.openers.set(s.id, { track, at: this.now() });
    try {
      await this.d.music.warm([track.url]);
    } catch (err) {
      this.d.log.debug({ err, station: s.id }, "radio: warm-up request failed");
    }
  }

  // ---- playing -------------------------------------------------------------------------------

  private async startNow(guildId: string, station: Station, who: Requester): Promise<StartOutcome> {
    const previous = this.modes.get(guildId);
    this.modes.set(guildId, station.id);

    let current: TrackInfo | undefined;
    let userWaiting = false;
    if (who.botChannelId) {
      try {
        const q = await this.d.music.getQueue(guildId);
        current = q.current;
        userWaiting = q.upcoming.some((t) => !isRadio(t));
      } catch {
        /* not connected on the music server: treated as idle */
      }
      // Another station's waiting track must not play first.
      await this.removeWaiting(guildId, () => true);
    }

    // A radio track playing now is replaced at once; a user's track plays to its end, and tracks
    // users queued still go first (the tail fills once they are done).
    if (current && !isRadio(current) && userWaiting) {
      this.commit(guildId, previous, station);
      return { ok: true };
    }
    const exclude = new Set(current ? [current.url] : []);
    const track = this.takeOpener(guildId, station, exclude) ?? this.pick(guildId, station, exclude);
    if (!track) {
      this.restore(guildId, previous);
      return { ok: false, reason: "unavailable" };
    }
    const placement: Placement = current && isRadio(current) ? "PLACEMENT_NOW" : "PLACEMENT_END";
    this.pendingStart.set(guildId, { at: this.now(), url: track.url });
    let out: PlayOutcome;
    try {
      out = await this.d.play({ guildId, userId: who.userId, userChannelId: who.userChannelId, botChannelId: who.botChannelId, tracks: [toTrack(track, station)], placement, startTimeoutMs: RADIO_START_TIMEOUT_MS });
    } catch (err) {
      this.pendingStart.delete(guildId);
      this.restore(guildId, previous);
      throw err;
    }
    if (!out.ok) {
      this.pendingStart.delete(guildId);
      this.restore(guildId, previous);
      return { ok: false, reason: "join-failed" };
    }
    this.commit(guildId, previous, station);
    return { ok: true };
  }

  private commit(guildId: string, previous: string | undefined, station: Station): void {
    if (previous !== station.id) this.d.log.info({ guildId, station: station.id, previous }, "radio: on");
    this.d.onChange?.(guildId);
  }

  private restore(guildId: string, previous: string | undefined): void {
    if (previous === undefined) this.modes.delete(guildId);
    else this.modes.set(guildId, previous);
  }

  /** Coalesce fill requests: at most one waiting per guild behind the running work. */
  private scheduleFill(guildId: string, delayMs = 0): void {
    if (this.fillQueued.has(guildId)) return;
    this.fillQueued.add(guildId);
    const run = () =>
      void this.serial(guildId, async () => {
        this.fillQueued.delete(guildId);
        await this.fill(guildId);
      });
    if (delayMs <= 0) return run();
    const timer = setTimeout(run, delayMs);
    timer.unref?.();
  }

  /** Keep the virtual tail: one radio track waiting after the users' tracks, never before them. */
  private async fill(guildId: string): Promise<void> {
    const station = this.stationOf(guildId);
    if (!station) return;
    try {
      // Users queued something behind the waiting radio track: theirs go first.
      await this.removeWaiting(guildId, (q, i) => q.slice(i + 1).some((t) => !isRadio(t)));
      const q = await this.d.music.getQueue(guildId);
      if (!this.isOn(guildId) || q.loopMode !== "LOOP_OFF" || q.upcoming.length > 0) return;
      const track = this.pick(guildId, station, new Set(q.current ? [q.current.url] : []));
      if (!track) return;
      await this.d.music.enqueueTracks(guildId, [toTrack(track, station)], "PLACEMENT_END", "", 0, RADIO_START_TIMEOUT_MS);
    } catch (err) {
      this.d.log.warn({ err, guildId }, "radio: could not queue the next track");
    }
  }

  /** Remove waiting radio tracks for which `drop(upcoming, index)` holds; they go back in the bag. */
  private async removeWaiting(guildId: string, drop: (upcoming: TrackInfo[], index: number) => boolean): Promise<void> {
    let upcoming: TrackInfo[];
    try {
      upcoming = (await this.d.music.getQueue(guildId)).upcoming;
    } catch {
      return;
    }
    // From the back, so earlier positions stay valid.
    for (let i = upcoming.length - 1; i >= 0; i--) {
      const t = upcoming[i]!;
      if (!isRadio(t) || !drop(upcoming, i)) continue;
      try {
        const { removed } = await this.d.music.removeTrack(guildId, i + 1);
        if (removed && removed.id !== t.id) this.d.log.warn({ guildId }, "radio: the queue changed while removing a waiting track");
        else this.putBack(guildId, t);
      } catch (err) {
        this.d.log.debug({ err, guildId }, "radio: could not remove a waiting track");
      }
    }
  }

  /** A removed waiting track is picked next time (when its station is still on). */
  private putBack(guildId: string, t: TrackInfo): void {
    const station = this.modes.get(guildId);
    if (station === undefined || !this.pool(station).some((p) => p.url === t.url)) return;
    const key = `${guildId}\n${station}`;
    const bag = this.bags.get(key) ?? [];
    bag.push({ url: t.url, title: t.title, durationMs: t.durationMs, thumbnailUrl: t.thumbnailUrl });
    this.bags.set(key, bag);
  }

  private serial<T>(guildId: string, run: () => Promise<T>): Promise<T> {
    const prev = this.chains.get(guildId) ?? Promise.resolve();
    const next = prev.then(run, run);
    const settled = next.then(
      () => undefined,
      () => undefined,
    );
    this.chains.set(guildId, settled);
    void settled.then(() => {
      if (this.chains.get(guildId) === settled) this.chains.delete(guildId);
    });
    return next;
  }

  // ---- picking -------------------------------------------------------------------------------

  private pool(stationId: string): PoolTrack[] {
    let pool = this.pools.get(stationId);
    if (!pool) {
      pool = this.d.store.pool(stationId);
      this.pools.set(stationId, pool);
    }
    return pool;
  }

  private recent(guildId: string, exclude: Set<string>): Set<string> {
    const urls = new Set(this.d.db.listHistory({ guildId, limit: AUTOPLAY_HISTORY }).map((h) => h.url));
    for (const u of exclude) urls.add(u);
    return urls;
  }

  /** The station's warmed opening track, unless this guild played it lately; a new one is prepared. */
  private takeOpener(guildId: string, station: Station, exclude: Set<string>): PoolTrack | null {
    const o = this.openers.get(station.id);
    if (!o || this.d.store.blacklisted(this.now()).has(o.track.url) || this.recent(guildId, exclude).has(o.track.url)) return null;
    this.openers.delete(station.id);
    void this.prepareOpener(station);
    return o.track;
  }

  /**
   * Next track from the guild's shuffle bag for the station: every track once before any repeats,
   * skipping blacklisted ones and the guild's recent history (unless nothing else is left).
   */
  private pick(guildId: string, station: Station, exclude: Set<string>): PoolTrack | null {
    const pool = this.pool(station.id);
    if (pool.length === 0) return null;
    const black = this.d.store.blacklisted(this.now());
    const recent = this.recent(guildId, exclude);
    const key = `${guildId}\n${station.id}`;
    let bag = this.bags.get(key) ?? [];
    let refills = 0;
    let fallback: PoolTrack | null = null;
    for (;;) {
      if (bag.length === 0) {
        if (refills === 2) break;
        refills++;
        bag = this.shuffled(pool.filter((t) => !black.has(t.url)));
        if (bag.length === 0) break;
      }
      const t = bag.pop()!;
      if (black.has(t.url)) continue;
      if (recent.has(t.url)) {
        fallback ??= t;
        continue;
      }
      this.bags.set(key, bag);
      return t;
    }
    this.bags.set(key, bag);
    return fallback;
  }

  private shuffled<T>(items: T[]): T[] {
    const a = [...items];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(this.random() * (i + 1));
      [a[i], a[j]] = [a[j]!, a[i]!];
    }
    return a;
  }
}
