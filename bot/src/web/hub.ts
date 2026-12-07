import type { Logger } from "pino";
import { isNotConnected } from "../errors.js";
import { isRadioRequester } from "../messages.js";
import { type MusicApi, type MusicEvent, YOUTUBE_BLOCKED_MESSAGE } from "../musicClient.js";
import { QUIZ_REQUESTER } from "../quiz/engine.js";
import { RoomActivityStore, type RoomActivityInput } from "./roomActivity.js";
import type { WebListener, WebPlayerState, WebRoomActivity } from "./types.js";

export type Send = (event: string, data: unknown) => void;

interface Subscriber {
  guildId: string;
  userId: string;
  send: Send;
  /** Called (once) when this stream is pushed out by a newer one of the same user. */
  evict: () => void;
}

export interface HubOptions {
  /** Most simultaneous SSE streams one user may hold (all guilds together); a new one beyond that evicts the user's oldest. */
  maxPerUser: number;
  /** How often connected guilds get a small position correction. */
  tickMs: number;
}

/**
 * Fan-out for the live stream. Whenever the music server reports a change for a guild that has
 * viewers, the hub reads one fresh snapshot and pushes it to all of them. Snapshots are
 * coalesced per guild, so a burst of events costs one gRPC call.
 */
export class GuildHub {
  private readonly subs = new Map<string, Set<Subscriber>>();
  /** Each user's live streams, oldest first. */
  private readonly perUser = new Map<string, Subscriber[]>();
  private readonly refreshing = new Set<string>();
  private readonly dirty = new Set<string>();
  private readonly refreshingListeners = new Set<string>();
  private readonly dirtyListeners = new Set<string>();
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly music: Pick<MusicApi, "getQueue">,
    private readonly buildState: (guildId: string, snap: Awaited<ReturnType<MusicApi["getQueue"]>>) => Promise<WebPlayerState>,
    private readonly log: Logger,
    private readonly opts: HubOptions = { maxPerUser: 6, tickMs: 15_000 },
    private readonly buildListeners?: (guildId: string, webUserIds: ReadonlySet<string>) => Promise<WebListener[]>,
    private readonly botChannelName?: (guildId: string) => string | null,
    private readonly activityStore: RoomActivityStore = new RoomActivityStore(),
  ) {}

  start(): void {
    this.timer ??= setInterval(() => void this.tick(), this.opts.tickMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  streamsFor(userId: string): number {
    return this.perUser.get(userId)?.length ?? 0;
  }

  viewers(guildId: string): number {
    return this.subs.get(guildId)?.size ?? 0;
  }

  /** Distinct user IDs currently holding at least one SSE stream for `guildId`. */
  viewerIds(guildId: string): ReadonlySet<string> {
    const ids = new Set<string>();
    for (const s of this.subs.get(guildId) ?? []) ids.add(s.userId);
    return ids;
  }

  /**
   * Register a viewer. A user at their limit does not get refused: their oldest stream is evicted
   * (its `onEvict` runs) to make room, because a stream whose browser is long gone can look alive
   * for a while behind a proxy. Returns the unsubscribe function; calling it more than once is harmless.
   */
  subscribe(guildId: string, userId: string, send: Send, onEvict: () => void = () => {}): () => void {
    const beforeIds = this.viewerIds(guildId);
    const alreadyInGuild = beforeIds.has(userId);
    const hadOthers = [...beforeIds].some((id) => id !== userId);
    const mine = this.perUser.get(userId) ?? [];
    while (mine.length >= Math.max(1, this.opts.maxPerUser)) {
      const oldest = mine[0]!;
      this.release(oldest, oldest.guildId !== guildId);
      try {
        oldest.evict();
      } catch (err) {
        this.log.debug({ err }, "evicting a stream failed");
      }
    }
    const sub: Subscriber = { guildId, userId, send, evict: onEvict };
    let set = this.subs.get(guildId);
    if (!set) this.subs.set(guildId, (set = new Set()));
    set.add(sub);
    mine.push(sub);
    this.perUser.set(userId, mine); // release() may have dropped the (then empty) entry
    if (!alreadyInGuild && hadOthers) void this.refreshListeners(guildId);
    return () => this.release(sub);
  }

  /** Drops a subscriber from all accounting. Safe to call repeatedly. */
  private release(sub: Subscriber, notifyListeners = true): void {
    const set = this.subs.get(sub.guildId);
    const removed = set?.delete(sub) ?? false;
    if (removed && set!.size === 0) this.subs.delete(sub.guildId);
    const mine = this.perUser.get(sub.userId);
    if (mine) {
      const i = mine.indexOf(sub);
      if (i >= 0) mine.splice(i, 1);
      if (mine.length === 0) this.perUser.delete(sub.userId);
    }
    if (removed && notifyListeners && this.viewers(sub.guildId) > 0 && !this.viewerIds(sub.guildId).has(sub.userId)) {
      void this.refreshListeners(sub.guildId);
    }
  }

  /** Current state for a new viewer (also used by the plain GET endpoint). */
  async snapshot(guildId: string): Promise<WebPlayerState> {
    let snap: Awaited<ReturnType<MusicApi["getQueue"]>>;
    try {
      snap = await this.music.getQueue(guildId);
    } catch (err) {
      // The music server has no player for a guild nobody has played in yet: that is just "idle".
      if (!isNotConnected(err)) throw err;
      snap = { upcoming: [], paused: false, positionMs: 0, loopMode: "LOOP_OFF", volume: 100 };
    }
    const [state, listeners] = await Promise.all([
      this.buildState(guildId, snap),
      this.buildListeners ? this.buildListeners(guildId, this.viewerIds(guildId)) : Promise.resolve(undefined),
    ]);
    const voiceChannelName = this.botChannelName ? this.botChannelName(guildId) : undefined;
    return {
      ...state,
      ...(listeners ? { listeners } : {}),
      ...(voiceChannelName !== undefined ? { voiceChannelName } : {}),
      roomActivities: this.activities(guildId),
    };
  }

  /** Recent room activity items for `guildId`, newest first. */
  activities(guildId: string): WebRoomActivity[] {
    return this.activityStore.list(guildId);
  }

  /** Records a room activity event (even with 0 viewers) and broadcasts it without fetching the queue. */
  emitActivity(guildId: string, input: RoomActivityInput): WebRoomActivity {
    const activity = this.activityStore.push(guildId, input);
    if (this.viewers(guildId) > 0) this.broadcast(guildId, "activity", { activity });
    return activity;
  }

  /** Clears buffered room activities and per-track like tracking for `guildId`. */
  clearActivities(guildId: string): void {
    this.activityStore.clear(guildId);
  }

  hasCurrentTrack(guildId: string): boolean {
    return this.activityStore.currentTrack(guildId) !== null;
  }

  syncCurrentTrack(guildId: string, track: { id?: string; url: string; title: string } | null): void {
    this.activityStore.setCurrentTrack(guildId, track);
  }

  claimLike(guildId: string, userId: string, url: string): { title: string } | null {
    return this.activityStore.claimLike(guildId, userId, url);
  }

  /** Feed every event from the music server's stream here. */
  onMusicEvent(e: MusicEvent): void {
    if (e.trackStarted?.track.requestedBy === QUIZ_REQUESTER) {
      // A quiz round: likes and activity must not name the song.
      this.activityStore.setCurrentTrack(e.guildId, null);
    } else if (e.trackStarted) {
      this.activityStore.setCurrentTrack(e.guildId, {
        id: e.trackStarted.track.id,
        url: e.trackStarted.track.url,
        title: e.trackStarted.track.title,
      });
    } else if (e.queueEmpty) {
      this.activityStore.setCurrentTrack(e.guildId, null);
    } else if (e.trackEnded) {
      const cur = this.activityStore.currentTrack(e.guildId);
      if (cur && cur.url === e.trackEnded.track.url) {
        this.activityStore.setCurrentTrack(e.guildId, null);
      }
    }
    // The radio skips its own broken tracks quietly (a station can hold many blocked in this country).
    // Quiz rounds are replaced quietly too, and their titles are the answers.
    if (e.trackError?.message === YOUTUBE_BLOCKED_MESSAGE) {
      // Whoever queued it: nothing plays until the block passes.
      this.broadcast(e.guildId, "notice", { kind: "youtubeBlocked" });
    } else if (e.trackError && !isRadioRequester(e.trackError.track.requestedBy) && e.trackError.track.requestedBy !== QUIZ_REQUESTER) {
      this.broadcast(e.guildId, "notice", { kind: "trackError", title: e.trackError.track.title });
    }
    void this.refresh(e.guildId);
  }

  /**
   * Somebody's voice state or DJ settings in this guild changed, which can change both permissions
   * and the listeners list. Each stream recomputes its own viewer's permissions, and listeners are broadcast.
   */
  pokeAccess(guildId: string): void {
    this.broadcast(guildId, "access", {});
    void this.refreshListeners(guildId);
  }

  /** Recompute and broadcast the current listeners list without fetching the music queue. */
  async refreshListeners(guildId: string): Promise<void> {
    if (!this.buildListeners || this.viewers(guildId) === 0) return;
    if (this.refreshingListeners.has(guildId)) {
      this.dirtyListeners.add(guildId);
      return;
    }
    this.refreshingListeners.add(guildId);
    try {
      do {
        this.dirtyListeners.delete(guildId);
        const listeners = await this.buildListeners(guildId, this.viewerIds(guildId));
        const voiceChannelName = this.botChannelName ? this.botChannelName(guildId) : undefined;
        this.broadcast(guildId, "listeners", {
          listeners,
          ...(voiceChannelName !== undefined ? { voiceChannelName } : {}),
        });
      } while (this.dirtyListeners.has(guildId) && this.viewers(guildId) > 0);
    } catch (err) {
      this.log.warn({ err, guildId }, "could not refresh listeners for viewers");
    } finally {
      this.refreshingListeners.delete(guildId);
    }
  }

  /** Push a fresh state to the viewers of a guild (e.g. the saved queue changed). */
  refreshGuild(guildId: string): void {
    void this.refresh(guildId);
  }

  /** A one-off message for the viewers of a guild (the web client shows it as a toast). */
  notify(guildId: string, data: { kind: string; [key: string]: unknown }): void {
    this.broadcast(guildId, "notice", data);
  }

  /** The guild's music quiz changed (null: it is over); `quiz` carries no answer before its reveal. */
  quiz(guildId: string, quiz: unknown): void {
    this.broadcast(guildId, "quiz", { quiz, serverTime: Date.now() });
  }

  /** After the event stream reconnects events may have been missed: refresh every watched guild. */
  resyncAll(): void {
    for (const guildId of this.subs.keys()) void this.refresh(guildId);
  }

  private broadcast(guildId: string, event: string, data: unknown): void {
    for (const s of [...(this.subs.get(guildId) ?? [])]) {
      try {
        s.send(event, data);
      } catch (err) {
        this.log.debug({ err }, "dropping a broken stream");
      }
    }
  }

  private async refresh(guildId: string): Promise<void> {
    if (this.viewers(guildId) === 0) return;
    if (this.refreshing.has(guildId)) {
      this.dirty.add(guildId); // another change arrived mid-flight: go around once more
      return;
    }
    this.refreshing.add(guildId);
    try {
      do {
        this.dirty.delete(guildId);
        const state = await this.snapshot(guildId);
        this.broadcast(guildId, "state", { state, serverTime: Date.now() });
      } while (this.dirty.has(guildId) && this.viewers(guildId) > 0);
    } catch (err) {
      this.log.warn({ err, guildId }, "could not refresh state for viewers");
      // Tell viewers rather than leaving them with a stale screen.
      this.broadcast(guildId, "notice", { kind: "stale" });
    } finally {
      this.refreshing.delete(guildId);
    }
  }

  private async tick(): Promise<void> {
    await Promise.all(
      [...this.subs.keys()].map(async (guildId) => {
        try {
          const snap = await this.music.getQueue(guildId);
          this.broadcast(guildId, "tick", { positionMs: snap.positionMs, paused: snap.paused, serverTime: Date.now() });
        } catch {
          /* the next event or tick will recover */
        }
      }),
    );
  }
}
