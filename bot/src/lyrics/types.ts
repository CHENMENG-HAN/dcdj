/** One song as LRCLIB describes it (`/api/get` and the items of `/api/search`). */
export interface LrclibRecord {
  id: number;
  trackName: string;
  artistName: string;
  albumName: string;
  /** Seconds; null when LRCLIB has none. */
  duration: number | null;
  instrumental: boolean;
  plainLyrics: string | null;
  /** LRC text. */
  syncedLyrics: string | null;
}
