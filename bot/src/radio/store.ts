import type BetterSqlite3 from "better-sqlite3";

/** A track a station can play (what a flat playlist expansion knows about it). */
export interface PoolTrack {
  url: string;
  title: string;
  durationMs: number;
  thumbnailUrl: string;
}

/** Radio pools and the broken-track blacklist (tables from the M24 migration). */
export class RadioStore {
  constructor(private readonly db: BetterSqlite3.Database) {}

  /** Replace a station's pool at once (readers never see a half-written one). `sources` names what it was built from. */
  replacePool(stationId: string, tracks: PoolTrack[], refreshedAt: number, sources = ""): void {
    const del = this.db.prepare("DELETE FROM radio_pool WHERE station_id = ?");
    const ins = this.db.prepare("INSERT INTO radio_pool (station_id, position, url, title, duration_ms, thumbnail_url) VALUES (?, ?, ?, ?, ?, ?)");
    const meta = this.db.prepare(
      "INSERT INTO radio_pool_meta (station_id, refreshed_at, sources) VALUES (?, ?, ?) ON CONFLICT(station_id) DO UPDATE SET refreshed_at = excluded.refreshed_at, sources = excluded.sources",
    );
    this.db.transaction(() => {
      del.run(stationId);
      tracks.forEach((t, i) => ins.run(stationId, i, t.url, t.title, t.durationMs, t.thumbnailUrl));
      meta.run(stationId, refreshedAt, sources);
    })();
  }

  pool(stationId: string): PoolTrack[] {
    return this.db
      .prepare("SELECT url, title, duration_ms AS durationMs, thumbnail_url AS thumbnailUrl FROM radio_pool WHERE station_id = ? ORDER BY position")
      .all(stationId) as PoolTrack[];
  }

  /** When the pool was last written and from which sources; null when it never was. */
  poolMeta(stationId: string): { refreshedAt: number; sources: string } | null {
    const row = this.db.prepare("SELECT refreshed_at AS refreshedAt, sources FROM radio_pool_meta WHERE station_id = ?").get(stationId) as
      | { refreshedAt: number; sources: string }
      | undefined;
    return row ?? null;
  }

  blacklist(url: string, until: number): void {
    this.db
      .prepare("INSERT INTO radio_blacklist (url, until) VALUES (?, ?) ON CONFLICT(url) DO UPDATE SET until = excluded.until")
      .run(url, until);
  }

  /** URLs blacklisted at `now` (expired entries are pruned). */
  blacklisted(now: number): Set<string> {
    this.db.prepare("DELETE FROM radio_blacklist WHERE until <= ?").run(now);
    const rows = this.db.prepare("SELECT url FROM radio_blacklist").all() as { url: string }[];
    return new Set(rows.map((r) => r.url));
  }
}
