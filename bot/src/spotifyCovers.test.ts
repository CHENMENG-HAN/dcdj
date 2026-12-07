import { pino } from "pino";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Database } from "./database.js";
import { SpotifyError } from "./spotify.js";
import { SpotifyCovers } from "./spotifyCovers.js";

const log = pino({ level: "silent" });
const spotifyUrl = (id: string) => `https://open.spotify.com/track/${id}`;
const track = (url: string, thumbnailUrl = "") => ({ title: url, url, durationMs: 1000, thumbnailUrl });

function setup(trackCover: (id: string) => Promise<string>) {
  const db = new Database(":memory:");
  const playlist = db.playlists.create("u1", "Mine", "", 10, {
    tracks: [track(spotifyUrl("aaaaaaaaaaaaaaaaaaaa1")), track(spotifyUrl("aaaaaaaaaaaaaaaaaaaa2")), track(spotifyUrl("aaaaaaaaaaaaaaaaaaaa3"), "https://i.scdn.co/image/kept"), track("https://www.youtube.com/watch?v=x")],
    maxSize: 10,
  })!.playlist;
  db.favorites.add("u2", track(spotifyUrl("aaaaaaaaaaaaaaaaaaaa1")), 10);
  const spotify = { trackCover: vi.fn(trackCover) };
  const covers = new SpotifyCovers(db, spotify, log, { gapMs: 0 });
  const thumbs = () => db.playlists.tracks("u1", playlist.id)!.map((t) => t.thumbnailUrl);
  return { db, spotify, covers, thumbs };
}

let dbs: Database[] = [];
afterEach(() => {
  for (const db of dbs) db.close();
  dbs = [];
});

describe("SpotifyCovers", () => {
  it("fills in the missing covers of saved Spotify tracks, in playlists and liked songs, once per track", async () => {
    const s = setup(async (id) => `https://i.scdn.co/image/${id}`);
    dbs.push(s.db);
    await s.covers.run();
    expect(s.thumbs()).toEqual(["https://i.scdn.co/image/aaaaaaaaaaaaaaaaaaaa1", "https://i.scdn.co/image/aaaaaaaaaaaaaaaaaaaa2", "https://i.scdn.co/image/kept", ""]);
    expect(s.db.favorites.list("u2")[0]!.thumbnailUrl).toBe("https://i.scdn.co/image/aaaaaaaaaaaaaaaaaaaa1");
    expect(s.spotify.trackCover.mock.calls.map(([id]) => id)).toEqual(["aaaaaaaaaaaaaaaaaaaa1", "aaaaaaaaaaaaaaaaaaaa2"]);
    await s.covers.run();
    expect(s.spotify.trackCover).toHaveBeenCalledTimes(2);
  });

  it("does not ask again about tracks without a cover", async () => {
    const s = setup(async (id) => {
      if (id.endsWith("1")) throw new SpotifyError("not_found", "gone");
      return "";
    });
    dbs.push(s.db);
    await s.covers.run();
    await s.covers.run();
    expect(s.spotify.trackCover).toHaveBeenCalledTimes(2);
    expect(s.thumbs()).toEqual(["", "", "https://i.scdn.co/image/kept", ""]);
  });

  it("stops at a failed lookup and tries again on the next pass", async () => {
    let fail = true;
    const s = setup(async (id) => {
      if (fail) throw new SpotifyError("failed", "HTTP 429");
      return `https://i.scdn.co/image/${id}`;
    });
    dbs.push(s.db);
    await s.covers.run();
    expect(s.spotify.trackCover).toHaveBeenCalledTimes(1);
    fail = false;
    await s.covers.run();
    expect(s.thumbs()[0]).toBe("https://i.scdn.co/image/aaaaaaaaaaaaaaaaaaaa1");
  });
});
