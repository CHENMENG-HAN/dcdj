import { describe, expect, it, vi } from "vitest";
import { Database } from "../database.js";
import { messages } from "../messages.js";
import type { ResolveResult, TrackInfo } from "../musicClient.js";
import type { Station } from "../radio/stations.js";
import type { SpotifyResolved } from "../spotify.js";
import { sharedFavoriteId } from "../sharedPlaylists.js";
import { loadQuizSource, MAX_CANDIDATES, type SourceDeps } from "./sources.js";

const G = "111111111111111111";
const ME = "100000000000000001";
const OTHER = "100000000000000002";
const url = (i: number | string) => `https://www.youtube.com/watch?v=v${i}`;
const station: Station = { id: "jpop", name: { en: "J-pop", "zh-TW": "日系流行" }, colors: ["#000000", "#ffffff"], icon: "Star", sources: [] };
const ctx = { guildId: G, userId: ME, locale: "zh-TW" as const };

function setup(over: Partial<SourceDeps> = {}) {
  const db = new Database(":memory:");
  const members = new Set([ME, OTHER]);
  const deps: SourceDeps = {
    db,
    directory: { recentMember: async (_g, id) => (members.has(id) ? { id, name: `name-${id.slice(-1)}`, roleIds: [], manageGuild: false } : null) },
    stations: () => [station],
    music: { resolve: vi.fn(async (): Promise<ResolveResult> => ({ tracks: [], playlistTitle: "", skipped: 0 })) },
    random: () => 0,
    ...over,
  };
  return { db, deps, members };
}

const track = (i: number, extra: Partial<TrackInfo> = {}): TrackInfo => ({ id: "", title: `Artist ${i} - Song ${i}`, url: url(i), durationMs: 200_000, requestedBy: "", thumbnailUrl: "", ...extra });

describe("quiz sources", () => {
  it("takes the server's charts and history, without duplicates", async () => {
    const { db, deps } = setup();
    for (const i of [1, 2, 1, 3]) {
      db.addHistory({ guildId: G, title: `Song ${i}`, url: url(i), durationMs: 200_000, thumbnailUrl: "", requestedBy: ME, playedAt: i });
      db.addPlay({ guildId: G, url: url(i), title: `Song ${i}`, durationMs: 200_000, thumbnailUrl: "", requestedBy: ME, playedAt: i, listenedMs: null });
    }
    const out = await loadQuizSource(deps, { kind: "server" }, ctx);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.source.label).toBe(messages("zh-TW").quiz.sourceServer);
    expect(out.source.candidates.map((c) => c.url).sort()).toEqual([url(1), url(2), url(3)]);
  });

  it("takes a station's pool, named in the viewer's language, and refuses unknown stations", async () => {
    const { db, deps } = setup();
    db.radio.replacePool("jpop", [1, 2].map((i) => ({ url: url(i), title: `Artist ${i} - Song ${i}`, durationMs: 200_000, thumbnailUrl: "" })), 1);
    const out = await loadQuizSource(deps, { kind: "radio", stationId: "jpop" }, ctx);
    expect(out.ok && out.source.label).toBe("日系流行");
    expect(out.ok && out.source.candidates).toHaveLength(2);
    expect(await loadQuizSource(deps, { kind: "radio", stationId: "nope" }, ctx)).toEqual({ ok: false, reason: "not_found" });
  });

  it("tops distractors up with confident names from every station's pool", async () => {
    const { db, deps } = setup();
    db.radio.replacePool("jpop", [{ url: url(1), title: "Artist 1 - Song 1", durationMs: 1, thumbnailUrl: "" }, { url: url(2), title: "random upload (live) | ok", durationMs: 1, thumbnailUrl: "" }], 1);
    const out = await loadQuizSource(deps, { kind: "radio", stationId: "jpop" }, ctx);
    expect(out.ok && out.source.backup).toEqual([expect.objectContaining({ title: "Song 1", artist: "Artist 1", confident: true })]);
  });

  it("takes the user's own playlists and liked songs, and others' only when shared to the guild by a member", async () => {
    const { db, deps, members } = setup();
    const own = db.playlists.create(ME, "Mine", "", 10, { tracks: [track(1)], maxSize: 100 })!.playlist;
    const theirs = db.playlists.create(OTHER, "Theirs", "", 10, { tracks: [track(2)], maxSize: 100 })!.playlist;
    expect((await loadQuizSource(deps, { kind: "playlist", id: String(own.id) }, ctx)).ok).toBe(true);
    expect(await loadQuizSource(deps, { kind: "playlist", id: String(theirs.id) }, ctx)).toEqual({ ok: false, reason: "not_found" });
    db.playlists.setShares(OTHER, theirs.id, [G]);
    const shared = await loadQuizSource(deps, { kind: "playlist", id: String(theirs.id) }, ctx);
    expect(shared.ok && shared.source.label).toBe("Theirs");
    members.delete(OTHER);
    expect((await loadQuizSource(deps, { kind: "playlist", id: String(theirs.id) }, ctx)).ok).toBe(false);
    members.add(OTHER);

    db.favorites.add(ME, track(3), 100);
    db.favorites.add(OTHER, track(4), 100);
    const mine = await loadQuizSource(deps, { kind: "playlist", id: sharedFavoriteId(ME) }, ctx);
    expect(mine.ok && mine.source.label).toBe(messages("zh-TW").favoritesName);
    expect((await loadQuizSource(deps, { kind: "playlist", id: sharedFavoriteId(OTHER) }, ctx)).ok).toBe(false);
    db.favorites.setShares(OTHER, [G]);
    const liked = await loadQuizSource(deps, { kind: "playlist", id: sharedFavoriteId(OTHER) }, ctx);
    expect(liked.ok && liked.source.label).toBe(messages("zh-TW").sharedFavoritesName("name-2"));
  });

  it("reads pasted YouTube and Spotify links, keeping Spotify's metadata and search query", async () => {
    const resolve = vi.fn(async (): Promise<ResolveResult> => ({ tracks: [track(1), track(2)], playlistTitle: "Mix", skipped: 0 }));
    const spotify = {
      resolve: vi.fn(async (): Promise<SpotifyResolved> => ({
        kind: "playlist",
        title: "Top 50",
        skipped: 0,
        tracks: [track(9, { url: "https://open.spotify.com/track/abc", searchQuery: "Artist 9 Song 9", artist: "Artist 9", trackName: "Song 9" })],
      })),
    };
    const { deps } = setup({ music: { resolve }, spotify });
    const yt = await loadQuizSource(deps, { kind: "url", url: "https://www.youtube.com/playlist?list=PLx" }, ctx);
    expect(yt.ok && yt.source.label).toBe("Mix");
    expect(resolve).toHaveBeenCalledWith("https://www.youtube.com/playlist?list=PLx", MAX_CANDIDATES);

    const sp = await loadQuizSource(deps, { kind: "url", url: "https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M" }, ctx);
    expect(sp.ok && sp.source.candidates[0]).toMatchObject({ searchQuery: "Artist 9 Song 9", artist: "Artist 9", trackName: "Song 9" });
    // A quiz reads as much of a link as it can use, not just the playlist import cap.
    expect(spotify.resolve).toHaveBeenCalledWith(expect.anything(), "", MAX_CANDIDATES);

    const { deps: noSpotify } = setup();
    expect(await loadQuizSource(noSpotify, { kind: "url", url: "https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M" }, ctx)).toEqual({ ok: false, reason: "spotify_disabled" });
  });

  it("reports a link with nothing behind it", async () => {
    const notFound = Object.assign(new Error("nothing"), { code: 5 });
    const { deps } = setup({ music: { resolve: vi.fn(async () => Promise.reject(notFound)) } });
    expect(await loadQuizSource(deps, { kind: "url", url: "https://www.youtube.com/watch?v=x" }, ctx)).toEqual({ ok: false, reason: "nothing_found" });
    const { deps: empty } = setup();
    expect(await loadQuizSource(empty, { kind: "url", url: "https://www.youtube.com/watch?v=x" }, ctx)).toEqual({ ok: false, reason: "nothing_found" });
  });

  it("keeps at most a sample of a huge list", async () => {
    const resolve = vi.fn(async (): Promise<ResolveResult> => ({ tracks: Array.from({ length: MAX_CANDIDATES + 50 }, (_, i) => track(i)), playlistTitle: "Huge", skipped: 0 }));
    const { deps } = setup({ music: { resolve } });
    const out = await loadQuizSource(deps, { kind: "url", url: "https://www.youtube.com/playlist?list=PLx" }, ctx);
    expect(out.ok && out.source.candidates).toHaveLength(MAX_CANDIDATES);
  });
});
