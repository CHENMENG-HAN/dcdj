import type { Logger } from "pino";
import type { Database, SavedSnapshot } from "./database.js";
import type { GuildState, MusicApi, MusicEvent } from "./musicClient.js";
import { withVoice } from "./playFlow.js";
import type { VoiceHandoff } from "./voiceHandoff.js";

/** A snapshot younger than this, with listeners still in its channel, is restored automatically. */
export const AUTO_RESUME_MS = 2 * 60_000;
/** A resumable snapshot is forgotten this long after it was last updated. */
export const RESUMABLE_TTL_MS = 24 * 60 * 60_000;

export interface SavedQueueDeps {
  db: Pick<Database, "getSnapshot" | "saveSnapshot" | "deleteSnapshot" | "markResumable" | "listLiveSnapshots" | "purgeResumableBefore">;
  music: Pick<MusicApi, "getQueue" | "enqueueTracks" | "setLoop" | "setVolume">;
  voice: Pick<VoiceHandoff, "join" | "rejoin">;
  /** The voice channel Discord says the bot is in. */
  botChannelId(guildId: string): string | null;
  /** Non-bot members in a voice channel. */
  humansIn(guildId: string, channelId: string): number;
  /** The resumable state of a guild changed (the web console should refresh). */
  onChange(guildId: string): void;
  /** The guild volume (0..150) a restored player starts at; the snapshot's own volume is not used. */
  defaultVolume?: (guildId: string) => number;
  log: Logger;
  now?: () => number;
  debounceMs?: number;
  periodMs?: number;
}

export interface ResumableInfo {
  count: number;
  title: string | null;
  thumbnailUrl: string | null;
  savedAt: string;
}

export type RestoreOutcome = { ok: true; restored: number } | { ok: false; reason: "nothing_saved" | "join-failed" };

/**
 * Keeps one snapshot per guild of what is playing (current track and position, upcoming tracks,
 * loop, volume) so it can be restored after the player was lost.
 *
 * Lifecycle of a row in `saved_queue`:
 *  - live (resumable = 0): written debounced on events and every `periodMs` while playing.
 *  - deleted: explicit stop, the queue finishing, new playback after a resumable one, discard,
 *    a successful restore, the bot being removed from voice.
 *  - resumable (resumable = 1): the listeners left (`suspend`) or the music server lost the
 *    player (`markLost`). Events for the guild are ignored until it is restored or discarded.
 */
export class SavedQueue {
  private readonly active = new Set<string>();
  private readonly timers = new Map<string, NodeJS.Timeout>();
  private readonly epoch = new Map<string, number>();
  private readonly restoring = new Set<string>();
  private periodic?: NodeJS.Timeout;
  private purger?: NodeJS.Timeout;
  private readonly now: () => number;

  constructor(private readonly d: SavedQueueDeps) {
    this.now = d.now ?? Date.now;
  }

  start(): void {
    this.purge();
    this.periodic ??= setInterval(() => this.active.forEach((g) => void this.save(g)), this.d.periodMs ?? 10_000);
    this.purger ??= setInterval(() => this.purge(), 60 * 60_000);
    this.periodic.unref?.();
    this.purger.unref?.();
  }

  stop(): void {
    clearInterval(this.periodic);
    clearInterval(this.purger);
    this.periodic = this.purger = undefined;
    this.timers.forEach((t) => clearTimeout(t));
    this.timers.clear();
  }

  private purge(): void {
    this.safe(() => this.d.db.purgeResumableBefore(this.now() - RESUMABLE_TTL_MS));
  }

  private safe<T>(fn: () => T): T | undefined {
    try {
      return fn();
    } catch (err) {
      this.d.log.warn({ err }, "saved queue database error");
      return undefined;
    }
  }

  private snap(guildId: string): SavedSnapshot | null {
    return this.safe(() => this.d.db.getSnapshot(guildId)) ?? null;
  }

  /** The resumable, unexpired snapshot with a current track, if any. */
  private resumable(guildId: string): SavedSnapshot | null {
    const s = this.snap(guildId);
    return s && s.resumable && s.current && this.now() - s.updatedAt < RESUMABLE_TTL_MS ? s : null;
  }

  // ---------------- what the web console shows ----------------

  resumableInfo(guildId: string): ResumableInfo | null {
    const s = this.resumable(guildId);
    if (!s?.current) return null;
    return { count: 1 + s.upcoming.length, title: s.current.title, thumbnailUrl: s.current.thumbnailUrl || null, savedAt: new Date(s.updatedAt).toISOString() };
  }

  // ---------------- saving ----------------

  /** Feed every music-server event here. */
  onEvent(e: MusicEvent): void {
    const g = e.guildId;
    if (this.snap(g)?.resumable) return; // suspended: only a restore or a new play wakes it
    if (e.queueEmpty) {
      this.clear(g); // the queue finished (or was stopped)
      return;
    }
    if (e.trackStarted) this.active.add(g);
    if ((e.trackStarted || e.queueChanged || e.stateChanged) && this.active.has(g)) this.schedule(g);
  }

  /** Drop the snapshot and stop tracking the guild (explicit stop, queue finished). */
  clear(guildId: string): void {
    this.bump(guildId);
    this.active.delete(guildId);
    this.safe(() => this.d.db.deleteSnapshot(guildId));
  }

  /** The bot left voice on its own (kicked, channel deleted): a live snapshot is not resumable. */
  botLeft(guildId: string): void {
    const s = this.snap(guildId);
    if (s && !s.resumable) this.clear(guildId);
  }

  /** Alias for readability at call sites: the user pressed stop. */
  stopped(guildId: string): void {
    this.clear(guildId);
  }

  /** New playback started (or a restore finished): forget a resumable snapshot, track from here. */
  playbackStarted(guildId: string): void {
    if (this.snap(guildId)?.resumable) {
      this.safe(() => this.d.db.deleteSnapshot(guildId));
      this.d.onChange(guildId);
    }
    this.active.add(guildId);
    this.schedule(guildId);
  }

  /** Drop a resumable snapshot only (the web "discard" button). */
  discardResumable(guildId: string): void {
    if (this.snap(guildId)?.resumable) {
      this.safe(() => this.d.db.deleteSnapshot(guildId));
      this.d.onChange(guildId);
    }
  }

  /** After a reconnect: guilds the server holds a track for are tracked again (bot-only restart). */
  adopt(guilds: GuildState[]): void {
    for (const g of guilds) {
      if (!g.connected || !g.snapshot.current || this.restoring.has(g.guildId)) continue;
      if (this.snap(g.guildId)?.resumable) {
        this.safe(() => this.d.db.deleteSnapshot(g.guildId)); // something is playing again: stale
        this.d.onChange(g.guildId);
      }
      this.active.add(g.guildId);
      this.schedule(g.guildId);
    }
  }

  private bump(guildId: string): void {
    this.epoch.set(guildId, (this.epoch.get(guildId) ?? 0) + 1);
    const t = this.timers.get(guildId);
    if (t) clearTimeout(t);
    this.timers.delete(guildId);
  }

  private schedule(guildId: string): void {
    if (this.timers.has(guildId)) return;
    const t = setTimeout(() => {
      this.timers.delete(guildId);
      void this.save(guildId);
    }, this.d.debounceMs ?? 2_000);
    t.unref?.();
    this.timers.set(guildId, t);
  }

  /** Read the live state and write it (position included). */
  async save(guildId: string): Promise<void> {
    const ep = this.epoch.get(guildId) ?? 0;
    let q;
    try {
      q = await this.d.music.getQueue(guildId);
    } catch {
      return; // the next event or tick will do
    }
    if ((this.epoch.get(guildId) ?? 0) !== ep || !this.active.has(guildId) || !q.current) return;
    const existing = this.snap(guildId);
    if (existing?.resumable) return;
    const voiceChannelId = this.d.botChannelId(guildId) ?? existing?.voiceChannelId;
    if (!voiceChannelId) return;
    this.safe(() =>
      this.d.db.saveSnapshot({ guildId, voiceChannelId, current: q.current!, positionMs: q.positionMs, upcoming: q.upcoming, loopMode: q.loopMode, volume: q.volume, resumable: false, updatedAt: this.now() }),
    );
  }

  // ---------------- becoming resumable ----------------

  /** Listeners left while something was playing/queued: save it fresh and mark it resumable. */
  async suspend(guildId: string): Promise<boolean> {
    if (this.active.has(guildId)) await this.save(guildId);
    const s = this.snap(guildId);
    if (!s || s.resumable || !s.current) return s?.resumable ?? false;
    this.bump(guildId);
    this.active.delete(guildId);
    this.safe(() => this.d.db.markResumable(guildId));
    this.d.onChange(guildId);
    return true;
  }

  /**
   * The music server no longer holds these guilds' players (it restarted): their live snapshots
   * become resumable. Returns the guilds that were marked.
   */
  markLost(connected: Set<string>, isJoining: (guildId: string) => boolean): string[] {
    const lost: string[] = [];
    for (const s of this.safe(() => this.d.db.listLiveSnapshots()) ?? []) {
      const g = s.guildId;
      if (connected.has(g) || isJoining(g) || this.restoring.has(g)) continue;
      this.bump(g);
      this.active.delete(g);
      if (!s.current) {
        this.safe(() => this.d.db.deleteSnapshot(g));
        continue;
      }
      this.safe(() => this.d.db.markResumable(g));
      lost.push(g);
      this.d.onChange(g);
    }
    return lost;
  }

  // ---------------- restoring ----------------

  /** Fresh enough and somebody is listening in the saved channel. */
  canAutoResume(guildId: string): boolean {
    const s = this.resumable(guildId);
    return !!s && this.now() - s.updatedAt <= AUTO_RESUME_MS && this.d.humansIn(guildId, s.voiceChannelId) > 0;
  }

  async autoResume(guildId: string): Promise<boolean> {
    const s = this.resumable(guildId);
    if (!s || !this.canAutoResume(guildId)) return false;
    try {
      const r = await this.restore(guildId, s.voiceChannelId, this.d.botChannelId(guildId));
      this.d.log.info({ guildId, outcome: r }, "auto-resume");
      return r.ok;
    } catch (err) {
      this.d.log.warn({ err, guildId }, "auto-resume failed");
      return false;
    }
  }

  /** Join the user's channel and put the saved tracks back, continuing the current one. */
  async restore(guildId: string, userChannelId: string, botChannelId: string | null): Promise<RestoreOutcome> {
    const s = this.resumable(guildId);
    if (!s?.current || this.restoring.has(guildId)) return { ok: false, reason: "nothing_saved" };
    this.restoring.add(guildId);
    try {
      const tracks = [s.current, ...s.upcoming];
      const dur = s.current.durationMs;
      const pos = dur > 0 && s.positionMs >= dur - 2_000 ? 0 : s.positionMs;
      const out = await withVoice({ voice: this.d.voice, log: this.d.log }, { guildId, userChannelId, botChannelId }, () =>
        this.d.music.enqueueTracks(guildId, tracks, "PLACEMENT_END", "", pos),
      );
      if (!out.ok) return { ok: false, reason: "join-failed" };
      if (s.loopMode !== "LOOP_OFF") await this.d.music.setLoop(guildId, s.loopMode).catch((err) => this.d.log.warn({ err, guildId }, "restore: loop failed"));
      const volume = this.d.defaultVolume?.(guildId);
      if (volume !== undefined && volume !== 100) await this.d.music.setVolume(guildId, volume).catch((err) => this.d.log.warn({ err, guildId }, "restore: volume failed"));
      this.playbackStarted(guildId);
      return { ok: true, restored: out.value.added };
    } finally {
      this.restoring.delete(guildId);
    }
  }
}
