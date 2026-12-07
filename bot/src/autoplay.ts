import type { Logger } from "pino";
import type { Database } from "./database.js";
import { AUTOPLAY_ID } from "./messages.js";
import type { MusicApi, MusicEvent, SearchHit, TrackInfo } from "./musicClient.js";
import type { GuildSettings } from "./settings.js";

/** How many of a guild's latest history entries autoplay will not repeat. */
export const AUTOPLAY_HISTORY = 50;
/** Candidates asked for from `Related`. */
const CANDIDATES = 15;

const YOUTUBE = /^https?:\/\/(?:[\w-]+\.)?(?:youtube\.com|youtu\.be|youtube-nocookie\.com)\//i;

export interface AutoplayDeps {
  music: Pick<MusicApi, "getQueue" | "related" | "enqueueTracks">;
  db: Pick<Database, "listHistory">;
  settings: { getGuild(guildId: string): Pick<GuildSettings, "autoplay"> };
  log: Logger;
  /** Whether `Related` can say anything about this url (default: YouTube videos only). */
  supports?: (url: string) => boolean;
  /** The radio is on in the guild: it keeps the music going instead. */
  radioOn?: (guildId: string) => boolean;
  /** Told when a user stops or clears (turns the radio off too). */
  onSuppress?: (guildId: string) => void;
}

function toTrack(hit: SearchHit): TrackInfo {
  return { id: "", title: hit.title, url: hit.url, durationMs: hit.durationMs, requestedBy: AUTOPLAY_ID, thumbnailUrl: hit.thumbnailUrl, searchQuery: "", channel: hit.channel };
}

/**
 * Keeps the music going when the queue runs dry and the guild has autoplay on: it asks the music
 * server for videos related to the current one and queues ONE of them (so it can be skipped or
 * removed like any other). Clearing the queue or stopping suppresses it until a user adds a track.
 */
export class Autoplay {
  private readonly suppressed = new Set<string>();
  private readonly inFlight = new Set<string>();

  constructor(private readonly d: AutoplayDeps) {}

  /** Feed every music-server event here. */
  onEvent(e: MusicEvent): void {
    if (e.trackStarted || e.queueChanged) void this.maybe(e.guildId);
  }

  /** The user cleared the queue or stopped: stay quiet until somebody adds a track. Call BEFORE the RPC. */
  suppress(guildId: string): void {
    this.suppressed.add(guildId);
    this.d.onSuppress?.(guildId);
  }

  /** A user added tracks: lift the suppression and look at the queue again. */
  userAdded(guildId: string): void {
    if (!this.suppressed.delete(guildId)) return;
    void this.maybe(guildId);
  }

  isSuppressed(guildId: string): boolean {
    return this.suppressed.has(guildId);
  }

  /** Queue one related track if the guild plays with autoplay on and nothing is waiting. Never throws. */
  async maybe(guildId: string): Promise<void> {
    if (this.suppressed.has(guildId) || this.inFlight.has(guildId)) return;
    if (!this.d.settings.getGuild(guildId).autoplay || this.d.radioOn?.(guildId)) return;
    this.inFlight.add(guildId);
    try {
      const q = await this.d.music.getQueue(guildId);
      // A looping player repeats on its own: adding tracks would only get in the way.
      if (!q.current || q.upcoming.length > 0 || q.loopMode !== "LOOP_OFF") return;
      if (this.suppressed.has(guildId)) return;
      if (!(this.d.supports?.(q.current.url) ?? YOUTUBE.test(q.current.url))) return; // only YouTube videos have a Mix to follow

      const seen = new Set(this.d.db.listHistory({ guildId, limit: AUTOPLAY_HISTORY }).map((h) => h.url));
      seen.add(q.current.url);
      const pick = (await this.d.music.related(q.current.url, CANDIDATES)).find((r) => r.url && !seen.has(r.url));
      if (!pick) {
        this.d.log.info({ guildId }, "autoplay: no new related track");
        return;
      }
      // The queue may have changed while we looked: only add when it is still empty.
      const now = await this.d.music.getQueue(guildId);
      if (!now.current || now.upcoming.length > 0 || this.suppressed.has(guildId) || this.d.radioOn?.(guildId)) return;
      await this.d.music.enqueueTracks(guildId, [toTrack(pick)], "PLACEMENT_END", "");
    } catch (err) {
      this.d.log.warn({ err, guildId }, "autoplay failed");
    } finally {
      this.inFlight.delete(guildId);
    }
  }
}
