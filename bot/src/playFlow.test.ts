import { status } from "@grpc/grpc-js";
import { pino } from "pino";
import { describe, expect, it, vi } from "vitest";
import type { PlayResult, TrackInfo } from "./musicClient.js";
import { playForUser } from "./playFlow.js";
import { SpotifyError } from "./spotify.js";

const log = pino({ level: "silent" });
const result = { track: { id: "1", title: "t" }, position: 0, added: 1, skipped: 0, playlistTitle: "" } as unknown as PlayResult;
const req = { guildId: "1", userId: "9", userChannelId: "5", botChannelId: null as string | null, query: "lofi" };

function deps(play = vi.fn().mockResolvedValue(result)) {
  const voice = { join: vi.fn().mockResolvedValue(undefined), rejoin: vi.fn().mockResolvedValue(undefined) };
  const enqueueTracks = vi.fn().mockResolvedValue({ ...result, added: 2, skipped: 1, playlistTitle: "Mix" });
  return { d: { music: { play, enqueueTracks }, voice, log }, play, voice, enqueueTracks };
}

const notConnected = () => Object.assign(new Error("x"), { code: status.FAILED_PRECONDITION, details: "not connected to a voice channel" });

describe("playForUser", () => {
  it("joins the requester's channel when the bot is idle, then plays", async () => {
    const { d, voice, play } = deps();
    expect(await playForUser(d, req)).toEqual({ ok: true, result });
    expect(voice.join).toHaveBeenCalledWith("1", "5");
    expect(play).toHaveBeenCalledWith("1", "lofi", "9", "PLACEMENT_END");
  });

  it("does not join again when the bot is already in a channel", async () => {
    const { d, voice } = deps();
    await playForUser(d, { ...req, botChannelId: "5" });
    expect(voice.join).not.toHaveBeenCalled();
  });

  it("reports a failed join and never plays", async () => {
    const { d, voice, play } = deps();
    voice.join.mockRejectedValue(new Error("timed out"));
    expect(await playForUser(d, req)).toEqual({ ok: false, reason: "join-failed" });
    expect(play).not.toHaveBeenCalled();
  });

  it("rejoins once when the music server lost the connection, then retries", async () => {
    const play = vi.fn().mockRejectedValueOnce(notConnected()).mockResolvedValueOnce(result);
    const { d, voice } = deps(play);
    expect(await playForUser(d, { ...req, botChannelId: "5" })).toEqual({ ok: true, result });
    expect(voice.rejoin).toHaveBeenCalledWith("1", "5");
    expect(play).toHaveBeenCalledTimes(2);
  });

  it("gives up with join-failed when the rejoin fails", async () => {
    const play = vi.fn().mockRejectedValue(notConnected());
    const { d, voice } = deps(play);
    voice.rejoin.mockRejectedValue(new Error("nope"));
    expect(await playForUser(d, { ...req, botChannelId: "5" })).toEqual({ ok: false, reason: "join-failed" });
  });

  it("propagates other errors untouched so the caller can map them", async () => {
    const boom = Object.assign(new Error("x"), { code: status.NOT_FOUND, details: "no results found" });
    const { d } = deps(vi.fn().mockRejectedValue(boom));
    await expect(playForUser(d, { ...req, botChannelId: "5" })).rejects.toBe(boom);
  });
});

describe("playForUser with placement and Spotify", () => {
  const track = (n: number): TrackInfo => ({ id: "", title: `A - ${n}`, url: `https://open.spotify.com/track/${n}`, durationMs: 1000, requestedBy: "9", thumbnailUrl: "", searchQuery: `A ${n}` });
  const link = "https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M";

  it("passes the placement to Play", async () => {
    const { d, play } = deps();
    await playForUser(d, { ...req, botChannelId: "5", placement: "PLACEMENT_NEXT" });
    expect(play).toHaveBeenCalledWith("1", "lofi", "9", "PLACEMENT_NEXT");
  });

  it("refuses Spotify links when Spotify is not configured, without joining", async () => {
    const { d, voice, enqueueTracks, play } = deps();
    expect(await playForUser(d, { ...req, query: link })).toEqual({ ok: false, reason: "spotify-disabled" });
    expect(voice.join).not.toHaveBeenCalled();
    expect(enqueueTracks).not.toHaveBeenCalled();
    expect(play).not.toHaveBeenCalled();
  });

  it("resolves a Spotify link and enqueues the tracks with the placement and title", async () => {
    const { d, enqueueTracks, play } = deps();
    const resolve = vi.fn().mockResolvedValue({ kind: "playlist", title: "Mix", tracks: [track(1), track(2)], skipped: 2 });
    const out = await playForUser({ ...d, spotify: { resolve } }, { ...req, query: link, placement: "PLACEMENT_NEXT" });
    expect(resolve).toHaveBeenCalledWith({ kind: "playlist", id: "37i9dQZF1DXcBWIGoYBM5M" }, "9");
    expect(enqueueTracks).toHaveBeenCalledWith("1", [track(1), track(2)], "PLACEMENT_NEXT", "Mix");
    expect(play).not.toHaveBeenCalled();
    expect(out).toMatchObject({ ok: true, result: { added: 2, skipped: 3 } }); // 1 from the server + 2 from Spotify
  });

  it("sends no playlist title for a single Spotify track", async () => {
    const { d, enqueueTracks } = deps();
    const resolve = vi.fn().mockResolvedValue({ kind: "track", title: "A - 1", tracks: [track(1)], skipped: 0 });
    await playForUser({ ...d, spotify: { resolve } }, { ...req, query: "https://open.spotify.com/track/abcdefghij1234567890ab" });
    expect(enqueueTracks).toHaveBeenCalledWith("1", [track(1)], "PLACEMENT_END", "");
  });

  it("fails as not found when nothing in the link is playable", async () => {
    const { d, voice } = deps();
    const resolve = vi.fn().mockResolvedValue({ kind: "album", title: "X", tracks: [], skipped: 3 });
    await expect(playForUser({ ...d, spotify: { resolve } }, { ...req, query: link })).rejects.toMatchObject({ kind: "not_found" });
    expect(voice.join).not.toHaveBeenCalled();
  });

  it("lets Spotify errors through before the bot joins anything", async () => {
    const { d, voice } = deps();
    const resolve = vi.fn().mockRejectedValue(new SpotifyError("failed", "HTTP 500"));
    await expect(playForUser({ ...d, spotify: { resolve } }, { ...req, query: link })).rejects.toBeInstanceOf(SpotifyError);
    expect(voice.join).not.toHaveBeenCalled();
  });
});
