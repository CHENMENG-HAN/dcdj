import type { WebRoomActivity } from "./types.js";

const YOUTUBE_HOSTS = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "music.youtube.com",
  "youtube-nocookie.com",
  "www.youtube-nocookie.com",
]);
const ID = /^[\w-]{6,}$/;

/** Maximum number of room activity items kept in memory per guild. */
export const MAX_ROOM_ACTIVITIES = 20;

export type RoomActivityInput = Omit<WebRoomActivity, "id" | "at">;

/**
 * Normalizes a track URL into a stable identity key (matching `web/src/lib/trackKey.ts`):
 * a YouTube video id when the link has one, otherwise host (without `www.`) + path (without
 * trailing slash) + query string, or `raw:<trimmed>` for non-URLs.
 */
export function trackKey(url: string): string {
  let parsed: URL;
  try {
    parsed = new URL(url.trim());
  } catch {
    return `raw:${url.trim()}`;
  }
  const host = parsed.hostname.toLowerCase();
  let id: string | null = null;
  if (host === "youtu.be") id = parsed.pathname.split("/")[1] ?? null;
  else if (YOUTUBE_HOSTS.has(host)) {
    if (parsed.pathname === "/watch") id = parsed.searchParams.get("v");
    else id = /^\/(?:shorts|embed|live|v)\/([\w-]+)/.exec(parsed.pathname)?.[1] ?? null;
  }
  if (id && ID.test(id)) return `yt:${id}`;
  const path = parsed.pathname.replace(/\/+$/, "");
  return `url:${host.replace(/^www\./, "")}${path}${parsed.search}`;
}

interface CurrentTrackState {
  id?: string;
  key: string;
  url: string;
  title: string;
  claimedUsers: Set<string>;
}

/**
 * In-memory per-guild ring buffer of recent room activities and per-track like deduplication.
 * Never persisted to SQLite.
 */
export class RoomActivityStore {
  private seq = 0;
  private readonly items = new Map<string, WebRoomActivity[]>();
  private readonly current = new Map<string, CurrentTrackState>();

  constructor(private readonly now: () => number = Date.now) {}

  push(guildId: string, input: RoomActivityInput): WebRoomActivity {
    const activity: WebRoomActivity = {
      ...input,
      id: String(++this.seq),
      at: new Date(this.now()).toISOString(),
    };
    const list = this.items.get(guildId) ?? [];
    list.unshift(activity);
    if (list.length > MAX_ROOM_ACTIVITIES) list.length = MAX_ROOM_ACTIVITIES;
    this.items.set(guildId, list);
    return activity;
  }

  /** Current entries for the guild, newest first. */
  list(guildId: string): WebRoomActivity[] {
    return [...(this.items.get(guildId) ?? [])];
  }

  /** Clears buffered activities and like-dedup tracking for the guild. */
  clear(guildId: string): void {
    this.items.delete(guildId);
    this.current.delete(guildId);
  }

  currentTrack(guildId: string): { url: string; title: string } | null {
    const cur = this.current.get(guildId);
    return cur ? { url: cur.url, title: cur.title } : null;
  }

  /**
   * Updates the currently playing track for `guildId`. Resets per-track like claims when
   * clearing to `null` or switching to a different track/instance.
   */
  setCurrentTrack(guildId: string, track: { id?: string; url: string; title: string } | null): void {
    if (!track) {
      this.current.delete(guildId);
      return;
    }
    const key = trackKey(track.url);
    const prev = this.current.get(guildId);
    if (
      prev &&
      prev.key === key &&
      prev.url === track.url &&
      prev.title === track.title &&
      (track.id === undefined || prev.id === track.id)
    ) {
      return;
    }
    this.current.set(guildId, {
      id: track.id,
      key,
      url: track.url,
      title: track.title,
      claimedUsers: new Set(),
    });
  }

  /**
   * Claims a one-time "like" activity for `(userId, url)` against the guild's currently playing track.
   * Returns `{ title }` on success, or `null` when nothing is playing, the URL does not match, or
   * the user already claimed a like for this playing track.
   */
  claimLike(guildId: string, userId: string, url: string): { title: string } | null {
    const cur = this.current.get(guildId);
    if (!cur) return null;
    if (trackKey(url) !== cur.key) return null;
    if (cur.claimedUsers.has(userId)) return null;
    cur.claimedUsers.add(userId);
    return { title: cur.title };
  }
}
