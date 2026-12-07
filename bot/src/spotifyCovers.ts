/**
 * Fills in the covers of Spotify tracks saved to playlists and liked songs. Spotify playlists come
 * from the public embed page, which lists no covers, and the Web API answers one track at a time,
 * so the covers are looked up in the background, one by one, and written back as they arrive.
 */
import type { Logger } from "pino";
import type { Database } from "./database.js";
import { type SpotifyClient, SpotifyError, spotifyTrackId } from "./spotify.js";

export interface SpotifyCoverOptions {
  /** How often the saved tracks are checked for missing covers. */
  intervalMs?: number;
  /** Pause between two lookups, to stay well inside Spotify's rate limit. */
  gapMs?: number;
}

const BATCH = 50;

export class SpotifyCovers {
  private timer?: NodeJS.Timeout;
  private running = false;
  /** Tracks Spotify knows no cover for (or no longer knows): not asked again until a restart. */
  private readonly noCover = new Set<string>();

  constructor(
    private readonly db: Pick<Database, "spotifyUrlsWithoutCover" | "setMissingCover">,
    private readonly spotify: Pick<SpotifyClient, "trackCover">,
    private readonly log: Logger,
    private readonly opts: SpotifyCoverOptions = {},
  ) {}

  start(): void {
    void this.run();
    this.timer ??= setInterval(() => void this.run(), this.opts.intervalMs ?? 60_000);
    this.timer.unref?.();
  }

  stop(): void {
    clearInterval(this.timer);
    this.timer = undefined;
  }

  /** One pass over the tracks without a cover; a failed lookup (say, a rate limit) ends it until the next one. */
  async run(): Promise<void> {
    if (this.running) return;
    this.running = true;
    let filled = 0;
    try {
      let after = "";
      for (;;) {
        const urls = this.db.spotifyUrlsWithoutCover(after, BATCH);
        if (urls.length === 0) break;
        for (const url of urls) {
          after = url;
          if (this.noCover.has(url)) continue;
          const id = spotifyTrackId(url);
          let cover = "";
          if (id) {
            try {
              cover = await this.spotify.trackCover(id);
            } catch (err) {
              if (!(err instanceof SpotifyError && err.kind === "not_found")) {
                this.log.warn({ err }, "spotify covers: lookup failed, trying again later");
                return;
              }
            }
          }
          if (cover) {
            this.db.setMissingCover(url, cover);
            filled++;
          } else {
            this.noCover.add(url);
          }
          await new Promise((r) => setTimeout(r, this.opts.gapMs ?? 200));
        }
      }
    } finally {
      this.running = false;
      if (filled > 0) this.log.info({ filled }, "spotify covers: filled in");
    }
  }
}
