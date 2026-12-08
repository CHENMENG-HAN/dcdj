import type { Logger } from "pino";
import type { Database, PlayInput } from "./database.js";
import type { MusicEvent, TrackInfo } from "./musicClient.js";

/** A play counts after this much listening (or half the track, whichever is less) even when it was cut short. */
export const COUNT_AFTER_MS = 30_000;

interface Current {
  track: TrackInfo;
  startedAt: number;
  /** Total time spent paused so far (ms). */
  pausedMs: number;
  /** When the current pause began; null while playing. */
  pausedSince: number | null;
}

/**
 * Counts plays for the charts (docs/features/charts-and-history.md). Per guild it remembers when the current track started and how long
 * it was paused; when the track ends (TrackEnded, or the next TrackStarted when that event was missed) it
 * writes one row if the track FINISHED or was listened to for min(30 s, half its length) (30 s when the length is
 * unknown). Looping the same track counts every pass. A track playing when the bot restarts is not counted.
 */
export class PlayCounter {
  private readonly current = new Map<string, Current>();

  constructor(
    private readonly db: Pick<Database, "addPlay">,
    private readonly log: Pick<Logger, "warn">,
    private readonly now: () => number = Date.now,
  ) {}

  handle(e: MusicEvent): void {
    const t = this.now();
    if (e.trackStarted) {
      // The end of the previous track was missed: close it first.
      this.finish(e.guildId, t, undefined);
      this.current.set(e.guildId, { track: e.trackStarted.track, startedAt: t, pausedMs: 0, pausedSince: null });
    } else if (e.trackEnded) {
      this.finish(e.guildId, t, e.trackEnded.reason);
    } else if (e.stateChanged) {
      const c = this.current.get(e.guildId);
      if (!c) return;
      if (e.stateChanged.paused && c.pausedSince === null) c.pausedSince = t;
      else if (!e.stateChanged.paused && c.pausedSince !== null) {
        c.pausedMs += t - c.pausedSince;
        c.pausedSince = null;
      }
    }
  }

  private finish(guildId: string, t: number, reason: "FINISHED" | "SKIPPED" | "STOPPED" | undefined): void {
    const c = this.current.get(guildId);
    if (!c) return;
    this.current.delete(guildId);
    const paused = c.pausedMs + (c.pausedSince !== null ? t - c.pausedSince : 0);
    const listened = Math.max(0, t - c.startedAt - paused);
    const threshold = c.track.durationMs > 0 ? Math.min(COUNT_AFTER_MS, c.track.durationMs / 2) : COUNT_AFTER_MS;
    if (reason !== "FINISHED" && listened < threshold) return;
    const row: PlayInput = {
      guildId,
      url: c.track.url,
      title: c.track.title,
      thumbnailUrl: c.track.thumbnailUrl ?? "",
      durationMs: c.track.durationMs,
      requestedBy: c.track.requestedBy,
      playedAt: t,
      listenedMs: listened,
    };
    try {
      this.db.addPlay(row);
    } catch (err) {
      this.log.warn({ err, guildId }, "could not record play");
    }
  }
}
