import { randomBytes } from "node:crypto";
import type { MusicApi, TrackInfo } from "./musicClient.js";

export const UNDO_TTL_MS = 60_000;

export interface UndoEntry {
  token: string;
  tracks: TrackInfo[];
  expires: number;
}

/**
 * The last cleared queue of each guild, shared by the Discord "Undo" button and the web console.
 * One batch per guild (a newer clear replaces it), valid for 60 seconds, usable once. The token is
 * random and opaque, so a stale button or page can never restore somebody else's newer clear.
 * In memory only: a restart forgets it, which just means the undo has expired.
 */
export class ClearUndoStore {
  private readonly entries = new Map<string, UndoEntry>();

  constructor(
    private readonly now: () => number = Date.now,
    private readonly ttlMs: number = UNDO_TTL_MS,
  ) {}

  /** Remember a cleared batch and return its token. */
  save(guildId: string, tracks: TrackInfo[]): string {
    this.sweep();
    const token = randomBytes(16).toString("hex");
    this.entries.set(guildId, { token, tracks, expires: this.now() + this.ttlMs });
    return token;
  }

  /** Consume the batch when the token matches and is still valid; null otherwise. */
  take(guildId: string, token: string): UndoEntry | null {
    const entry = this.entries.get(guildId);
    if (!entry || entry.token !== token) return null;
    this.entries.delete(guildId);
    return entry.expires > this.now() ? entry : null;
  }

  /** Give a consumed entry back after a failed restore, unless a newer clear took its place. */
  putBack(guildId: string, entry: UndoEntry): void {
    if (!this.entries.has(guildId) && entry.expires > this.now()) this.entries.set(guildId, entry);
  }

  private sweep(): void {
    const t = this.now();
    for (const [guild, e] of this.entries) if (e.expires <= t) this.entries.delete(guild);
  }
}

/**
 * Put a cleared batch back at the end of the queue (each track keeps its requester and search
 * query). Returns how many tracks the server accepted, or null when the token is unknown, used
 * or expired. A failed restore leaves the undo available.
 */
export async function restoreCleared(music: Pick<MusicApi, "enqueueTracks">, store: ClearUndoStore, guildId: string, token: string): Promise<number | null> {
  const entry = store.take(guildId, token);
  if (!entry) return null;
  try {
    return (await music.enqueueTracks(guildId, entry.tracks, "PLACEMENT_END", "")).added;
  } catch (e) {
    store.putBack(guildId, entry);
    throw e;
  }
}
