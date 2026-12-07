import { describe, expect, it } from "vitest";
import { Database } from "./database.js";
import type { TrackInput } from "./playlists.js";

const t = (n: number): TrackInput => ({ title: `Song ${n}`, url: `https://y/${n}`, durationMs: 1000 * n, thumbnailUrl: "" });
const many = (n: number) => Array.from({ length: n }, (_, i) => t(i + 1));
const G1 = "111111111111111111";
const G2 = "222222222222222222";

function fresh() {
  const db = new Database(":memory:");
  const make = (owner: string, name = "Mix", n = 3) => db.playlists.create(owner, name, `about ${name}`, 100, { tracks: many(n), maxSize: 1000 })!.playlist;
  return { db, store: db.playlists, make };
}

describe("playlist shares", () => {
  it("replaces the whole set, keeps the old share time, and leaves updatedAt alone", () => {
    const { store, make } = fresh();
    const p = make("u1");
    expect(store.shares("u1", p.id)).toEqual([]);
    expect(store.setShares("u1", p.id, [G1, G2])).toBe(true);
    expect(store.shares("u1", p.id).sort()).toEqual([G1, G2]);
    expect(store.setShares("u1", p.id, [G2])).toBe(true);
    expect(store.shares("u1", p.id)).toEqual([G2]);
    expect(store.setShares("u1", p.id, [])).toBe(true);
    expect(store.shares("u1", p.id)).toEqual([]);
    expect(store.get("u1", p.id)!.updatedAt).toBe(p.updatedAt);
  });

  it("is the owner's business only", () => {
    const { store, make } = fresh();
    const p = make("u1");
    expect(store.setShares("u2", p.id, [G1])).toBe(false);
    expect(store.setShares("u1", 9999, [G1])).toBe(false);
    store.setShares("u1", p.id, [G1]);
    expect(store.shares("u2", p.id)).toEqual([]);
  });

  it("goes away with the playlist (foreign keys are on, so the cascade works)", () => {
    const { db, store, make } = fresh();
    const p = make("u1");
    store.setShares("u1", p.id, [G1, G2]);
    const count = () => ((db as unknown as { db: { prepare(s: string): { get(): { n: number } } } }).db.prepare("SELECT COUNT(*) AS n FROM playlist_shares").get()).n;
    expect(count()).toBe(2);
    expect(store.delete("u1", p.id)).toBe(true);
    expect(count()).toBe(0);
  });

  it("lists what is shared to a guild, newest update first, with the owner id", () => {
    const { store, make } = fresh();
    const a = make("u1", "A");
    const b = make("u2", "B");
    const c = make("u2", "C");
    make("u3", "unshared");
    store.setShares("u1", a.id, [G1]);
    store.setShares("u2", b.id, [G1, G2]);
    store.setShares("u2", c.id, [G2]);
    expect(store.listShared(G1).map((p) => [p.name, p.ownerId, p.trackCount])).toEqual([["B", "u2", 3], ["A", "u1", 3]]);
    expect(store.listShared(G2).map((p) => p.name)).toEqual(["C", "B"]);
    store.addTracks("u1", a.id, [t(9)], 1000); // A is now the newest
    expect(store.listShared(G1).map((p) => p.name)).toEqual(["A", "B"]);
    expect(store.listShared("333333333333333333")).toEqual([]);
  });

  it("reads a shared playlist and its tracks without an owner check, but only in the guild it is shared to", () => {
    const { store, make } = fresh();
    const p = make("u1");
    store.setShares("u1", p.id, [G1]);
    expect(store.getShared(G1, p.id)?.ownerId).toBe("u1");
    expect(store.sharedTracks(G1, p.id).map((x) => x.url)).toEqual(["https://y/1", "https://y/2", "https://y/3"]);
    expect(store.getShared(G2, p.id)).toBeNull();
    expect(store.sharedTracks(G2, p.id)).toEqual([]);
  });

  it("copies into another user's playlists: same name and description, tracks in order, a new playlist", () => {
    const { store, make } = fresh();
    const p = make("u1", "Road trip", 4);
    store.setShares("u1", p.id, [G1]);
    const copy = store.copyShared(G1, p.id, "u2", 100, 1000);
    expect(copy).not.toBeNull();
    expect(copy).not.toBe("limit");
    const { playlist, skipped } = copy as Exclude<typeof copy, null | "limit">;
    expect(skipped).toBe(0);
    expect(playlist).toMatchObject({ ownerId: "u2", name: "Road trip", description: "about Road trip", trackCount: 4 });
    expect(playlist.id).not.toBe(p.id);
    expect(store.tracks("u2", playlist.id).map((x) => x.url)).toEqual(many(4).map((x) => x.url));
    expect(store.shares("u2", playlist.id)).toEqual([]); // a copy starts private
    expect(store.copyShared(G2, p.id, "u2", 100, 1000)).toBeNull(); // not shared there
  });

  it("respects the playlist count and size limits", () => {
    const { store, make } = fresh();
    const p = make("u1", "Big", 5);
    store.setShares("u1", p.id, [G1]);
    const cut = store.copyShared(G1, p.id, "u2", 100, 3) as { playlist: { trackCount: number }; skipped: number };
    expect(cut.playlist.trackCount).toBe(3);
    expect(cut.skipped).toBe(2);
    expect(store.copyShared(G1, p.id, "u2", 1, 3)).toBe("limit");
    expect(store.count("u2")).toBe(1);
  });
});

describe("history: recent distinct", () => {
  it("keeps the latest row of each url, newest first, within the limit and the guild", () => {
    const { db } = fresh();
    const add = (guildId: string, url: string, at: number) => db.addHistory({ guildId, title: url, url, durationMs: 1, thumbnailUrl: "", requestedBy: "u", playedAt: at });
    const ids = [add(G1, "a", 1), add(G1, "b", 2), add(G1, "a", 3), add(G2, "z", 4), add(G1, "c", 5)];
    expect(db.listRecentDistinct(G1, 10).map((h) => [h.url, h.id])).toEqual([["c", ids[4]], ["a", ids[2]], ["b", ids[1]]]);
    expect(db.listRecentDistinct(G1, 2).map((h) => h.url)).toEqual(["c", "a"]);
  });
});
