import type { Logger } from "pino";
import type { Database } from "./database.js";
import type { MusicEvent } from "./musicClient.js";

/** One history row per TrackStarted event (so a restart or a Previous counts as a play too). */
export function recordHistory(db: Pick<Database, "addHistory">, e: MusicEvent, log: Logger, now: () => number = Date.now): void {
  if (!e.trackStarted) return;
  const t = e.trackStarted.track;
  try {
    db.addHistory({ guildId: e.guildId, title: t.title, url: t.url, durationMs: t.durationMs, thumbnailUrl: t.thumbnailUrl ?? "", requestedBy: t.requestedBy, playedAt: now() });
  } catch (err) {
    log.warn({ err, guildId: e.guildId }, "could not record history");
  }
}
