import { pino } from "pino";
import { describe, expect, it, vi } from "vitest";
import { Database } from "../database.js";
import { type MusicEvent, type QueueSnapshot, type ResolveResult, type TrackInfo, YOUTUBE_BLOCKED_MESSAGE } from "../musicClient.js";
import type { PlayOutcome, PlayRequest } from "../playFlow.js";
import { BLACKLIST_MS, BLACKLIST_UNAVAILABLE_MS, MAX_RADIO_TRACK_MS, MAX_UNAVAILABLE_IN_A_ROW, OUTAGE_BACKOFF_MS, POOL_LIMIT, Radio, RADIO_START_TIMEOUT_MS, type Requester } from "./radio.js";
import type { Station } from "./stations.js";
import type { PoolTrack } from "./store.js";

const log = pino({ level: "silent" });
const G = "g1";
const url = (id: string) => `https://www.youtube.com/watch?v=${id}`;
const station = (id: string): Station => ({
  id,
  name: { en: id, "zh-TW": id },
  colors: ["#000000", "#ffffff"],
  icon: "Coffee",
  sources: [`https://www.youtube.com/playlist?list=PL${id}xxxxxxxxxx`],
});
const poolTrack = (id: string): PoolTrack => ({ url: url(id), title: `T${id}`, durationMs: 200_000, thumbnailUrl: "" });
const userTrack = (id: string): TrackInfo => ({ id, title: `U${id}`, url: url(`u${id}`), durationMs: 200_000, requestedBy: "u1", thumbnailUrl: "" });
const radioTrack = (id: string, sid = "x"): TrackInfo => ({ id, title: `T${sid}`, url: url(sid), durationMs: 200_000, requestedBy: "radio", thumbnailUrl: "" });
const who: Requester = { userId: "u1", userChannelId: "vc1", botChannelId: "vc1" };
const flush = () => new Promise((r) => setTimeout(r, 5));

function setup(over: { snapshot?: Partial<QueueSnapshot>; pools?: Record<string, string[]>; play?: PlayOutcome } = {}) {
  const db = new Database(":memory:");
  const pools = over.pools ?? { lofi: ["a", "b", "c"], jazz: ["j1", "j2"] };
  for (const [sid, ids] of Object.entries(pools)) if (ids.length > 0) db.radio.replacePool(sid, ids.map(poolTrack), 1);
  const snap: QueueSnapshot = { upcoming: [], paused: false, positionMs: 0, loopMode: "LOOP_OFF", volume: 100, ...over.snapshot };
  const music = {
    getQueue: vi.fn(async () => snap),
    enqueueTracks: vi.fn(async (_g: string, tracks: TrackInfo[], ..._rest: unknown[]) => ({ track: tracks[0]!, position: 1, added: tracks.length, skipped: 0, playlistTitle: "" })),
    removeTrack: vi.fn(async (_g: string, position: number) => {
      const [removed] = snap.upcoming.splice(position - 1, 1);
      return { removed };
    }),
    resolve: vi.fn(async (_url: string, _limit?: number, _bg?: boolean): Promise<ResolveResult> => ({ tracks: [], playlistTitle: "", skipped: 0 })),
    warm: vi.fn(async (_urls: string[]) => undefined),
  };
  const play = vi.fn(async (_req: PlayRequest): Promise<PlayOutcome> => over.play ?? { ok: true, result: { track: userTrack("p"), position: 0, added: 1, skipped: 0, playlistTitle: "" } });
  const onChange = vi.fn();
  let now = 1_000_000;
  const radio = new Radio({
    stations: Object.keys(pools).map(station),
    store: db.radio,
    music,
    db,
    play,
    log,
    onChange,
    now: () => now,
    random: () => 0,
  });
  return { db, music, play, radio, snap, onChange, tick: (ms: number) => (now += ms), now: () => now };
}

describe("Radio: starting", () => {
  it("starts an idle guild with one fail-fast radio track, through the user's voice channel", async () => {
    const { radio, play, onChange } = setup();
    expect(await radio.start(G, "lofi", who)).toEqual({ ok: true });
    expect(play).toHaveBeenCalledTimes(1);
    const req = play.mock.calls[0]![0];
    expect(req).toMatchObject({ guildId: G, userId: "u1", userChannelId: "vc1", placement: "PLACEMENT_END", startTimeoutMs: RADIO_START_TIMEOUT_MS });
    expect(req.tracks).toHaveLength(1);
    expect(req.tracks![0]).toMatchObject({ requestedBy: "radio:lofi", searchQuery: "" });
    expect(radio.stationOf(G)?.id).toBe("lofi");
    expect(radio.isOn(G)).toBe(true);
    expect(onChange).toHaveBeenCalledWith(G);
  });

  it("refuses unknown stations and stations without a pool", async () => {
    const { radio, play } = setup({ pools: { lofi: ["a"], empty: [] } });
    expect(await radio.start(G, "nope", who)).toEqual({ ok: false, reason: "unknown" });
    expect(await radio.start(G, "empty", who)).toEqual({ ok: false, reason: "unavailable" });
    expect(play).not.toHaveBeenCalled();
    expect(radio.isOn(G)).toBe(false);
  });

  it("replaces a radio track that is playing right away", async () => {
    const { radio, play } = setup({ snapshot: { current: radioTrack("1") } });
    await radio.start(G, "jazz", who);
    expect(play.mock.calls[0]![0].placement).toBe("PLACEMENT_NOW");
  });

  it("lets a user's track and the users' queue play first", async () => {
    const { radio, play } = setup({ snapshot: { current: userTrack("1"), upcoming: [userTrack("2")] } });
    expect(await radio.start(G, "lofi", who)).toEqual({ ok: true });
    expect(play).not.toHaveBeenCalled();
    expect(radio.isOn(G)).toBe(true);
  });

  it("queues after a user's track when nothing else waits", async () => {
    const { radio, play } = setup({ snapshot: { current: userTrack("1") } });
    await radio.start(G, "lofi", who);
    expect(play.mock.calls[0]![0].placement).toBe("PLACEMENT_END");
  });

  it("drops the previous station's waiting track when switching", async () => {
    const { radio, music, snap } = setup({ snapshot: { current: radioTrack("1", "a"), upcoming: [radioTrack("2", "b")] } });
    await radio.start(G, "jazz", who);
    expect(music.removeTrack).toHaveBeenCalledWith(G, 1);
    expect(snap.upcoming).toEqual([]);
  });

  it("goes back to the previous mode when the bot cannot join", async () => {
    const { radio } = setup({ play: { ok: false, reason: "join-failed" } });
    expect(await radio.start(G, "lofi", who)).toEqual({ ok: false, reason: "join-failed" });
    expect(radio.isOn(G)).toBe(false);
  });

  it("starts with the station's warmed opening track", async () => {
    const { radio, music, play } = setup();
    await radio.tick();
    expect(music.warm).toHaveBeenCalledWith([url("a")]); // random() = 0 picks the first
    await radio.start(G, "lofi", who);
    expect(play.mock.calls[0]![0].tracks![0]!.url).toBe(url("a"));
  });
});

describe("Radio: the virtual tail", () => {
  const started = (track: TrackInfo): MusicEvent => ({ seq: 1, guildId: G, trackStarted: { track } });

  it("keeps exactly one radio track waiting once a track starts", async () => {
    const { radio, music, snap } = setup({ snapshot: { current: radioTrack("1", "a") } });
    await radio.start(G, "lofi", who);
    radio.onEvent(started(radioTrack("1", "a")));
    await flush();
    expect(music.enqueueTracks).toHaveBeenCalledTimes(1);
    const [, tracks, placement, , , timeout] = music.enqueueTracks.mock.calls[0]!;
    expect(tracks).toEqual([expect.objectContaining({ requestedBy: "radio:lofi" })]);
    expect(tracks[0]!.url).not.toBe(url("a")); // not the one playing
    expect([placement, timeout]).toEqual(["PLACEMENT_END", RADIO_START_TIMEOUT_MS]);
    snap.upcoming.push(radioTrack("2", "b"));
    radio.onEvent({ seq: 2, guildId: G, queueChanged: {} });
    await flush();
    expect(music.enqueueTracks).toHaveBeenCalledTimes(1);
  });

  it("does nothing while the radio is off or a loop mode is set", async () => {
    const { radio, music, snap } = setup({ snapshot: { current: radioTrack("1") } });
    radio.onEvent(started(radioTrack("1")));
    await flush();
    await radio.start(G, "lofi", who);
    snap.loopMode = "LOOP_QUEUE";
    radio.onEvent(started(radioTrack("1")));
    await flush();
    expect(music.enqueueTracks).not.toHaveBeenCalled();
  });

  it("moves out of the way of tracks users added behind it", async () => {
    const { radio, music, snap } = setup({ snapshot: { current: radioTrack("1", "a") } });
    await radio.start(G, "lofi", who);
    snap.upcoming.push(radioTrack("2", "b"), userTrack("3"));
    radio.onEvent({ seq: 2, guildId: G, queueChanged: {} });
    await flush();
    expect(music.removeTrack).toHaveBeenCalledWith(G, 1);
    expect(snap.upcoming).toEqual([userTrack("3")]);
    expect(music.enqueueTracks).not.toHaveBeenCalled();
  });

  it("stops filling once turned off, and turning off removes the waiting track", async () => {
    const { radio, music, snap, onChange } = setup({ snapshot: { current: radioTrack("1", "a"), upcoming: [radioTrack("2", "b")] } });
    await radio.start(G, "lofi", who);
    snap.upcoming.push(radioTrack("3", "c"));
    await radio.turnOff(G);
    expect(radio.isOn(G)).toBe(false);
    expect(snap.upcoming).toEqual([]);
    expect(onChange).toHaveBeenCalledTimes(2);
    radio.onEvent(started(radioTrack("1")));
    await flush();
    expect(music.enqueueTracks).not.toHaveBeenCalled();
  });

  it("keeps a track that could not be prepared out for longer than one that failed to play", async () => {
    const { radio, db, now } = setup({ pools: { lofi: ["a", "b"] } });
    // Dropped at preparation (it never started): blocked in this country, removed...
    radio.onEvent({ seq: 1, guildId: G, trackError: { track: radioTrack("1", "a"), message: "x" } });
    // Started, then failed to play.
    radio.onEvent({ seq: 2, guildId: G, trackStarted: { track: radioTrack("2", "b") } });
    radio.onEvent({ seq: 3, guildId: G, trackError: { track: radioTrack("2", "b"), message: "x" } });
    radio.onEvent({ seq: 4, guildId: G, trackError: { track: userTrack("9"), message: "x" } });
    expect([...db.radio.blacklisted(now())].sort()).toEqual([url("a"), url("b")]);
    expect([...db.radio.blacklisted(now() + BLACKLIST_MS)]).toEqual([url("a")]);
    expect(db.radio.blacklisted(now() + BLACKLIST_UNAVAILABLE_MS).size).toBe(0);
  });

  it("skips unplayable tracks without turning off, and backs off when it looks like an outage", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    try {
      const ids = Array.from({ length: 10 }, (_, i) => `p${i}`);
      const { radio, db, now, music, snap } = setup({ pools: { lofi: ids }, snapshot: { current: radioTrack("0", "x") } });
      await radio.start(G, "lofi", who);
      const drop = (i: number) => radio.onEvent({ seq: i, guildId: G, trackError: { track: radioTrack(String(100 + i), `p${i}`), message: "x" } });
      for (let i = 1; i <= MAX_UNAVAILABLE_IN_A_ROW; i++) {
        drop(i);
        await vi.advanceTimersByTimeAsync(0); // each one is replaced at once
      }
      expect(radio.isOn(G)).toBe(true); // a station full of blocked tracks is not an outage of the radio
      expect(db.radio.blacklisted(now()).size).toBe(MAX_UNAVAILABLE_IN_A_ROW);
      music.enqueueTracks.mockClear();
      drop(MAX_UNAVAILABLE_IN_A_ROW + 1); // one too many in a row: looks like an outage
      expect(db.radio.blacklisted(now()).size).toBe(MAX_UNAVAILABLE_IN_A_ROW); // no longer blacklisted
      snap.upcoming = [];
      await vi.advanceTimersByTimeAsync(0);
      expect(music.enqueueTracks).toHaveBeenCalledTimes(0); // the next pick waits
      await vi.advanceTimersByTimeAsync(OUTAGE_BACKOFF_MS);
      expect(music.enqueueTracks).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("turns itself off when YouTube blocks the music server, blacklisting nothing and queueing nothing", async () => {
    const { radio, db, now, music } = setup({ pools: { lofi: ["a", "b"] } });
    await radio.start(G, "lofi", who);
    music.enqueueTracks.mockClear();
    radio.onEvent({ seq: 1, guildId: G, trackStarted: { track: radioTrack("1", "a") } });
    radio.onEvent({ seq: 2, guildId: G, trackError: { track: radioTrack("1", "a"), message: YOUTUBE_BLOCKED_MESSAGE } });
    await flush();
    expect(radio.isOn(G)).toBe(false);
    expect(db.radio.blacklisted(now()).size).toBe(0);
    expect(music.enqueueTracks).not.toHaveBeenCalled();
  });

  it("turns itself off after failures in a row instead of blacklisting the whole pool", async () => {
    const { radio, db, now } = setup({ pools: { lofi: ["a", "b", "c", "d"] } });
    await radio.start(G, "lofi", who);
    // Each one started, then failed to play.
    const fail = (sid: string) => {
      radio.onEvent({ seq: 1, guildId: G, trackStarted: { track: radioTrack(sid, sid) } });
      radio.onEvent({ seq: 2, guildId: G, trackError: { track: radioTrack(sid, sid), message: "x" } });
    };
    fail("a");
    radio.onEvent({ seq: 2, guildId: G, trackEnded: { track: radioTrack("2", "b"), reason: "SKIPPED" } }); // one played: the count restarts
    fail("c");
    fail("d");
    expect(radio.isOn(G)).toBe(true);
    fail("e");
    expect(radio.isOn(G)).toBe(false);
    expect([...db.radio.blacklisted(now())].sort()).toEqual([url("a"), url("c"), url("d")]);
  });
});

describe("Radio: picking", () => {
  it("plays every track of the pool once before repeating, skipping the guild's recent history", async () => {
    const { radio, play, db } = setup({ pools: { lofi: ["a", "b", "c", "d"] } });
    db.addHistory({ guildId: G, title: "Td", url: url("d"), durationMs: 1, thumbnailUrl: "", requestedBy: "u1", playedAt: 1 });
    const urls: string[] = [];
    for (let i = 0; i < 3; i++) {
      await radio.start(G, "lofi", { ...who, botChannelId: null });
      urls.push(play.mock.calls[i]![0].tracks![0]!.url);
    }
    expect(new Set(urls).size).toBe(3);
    expect(urls).not.toContain(url("d"));
  });

  it("falls back to a recently played track when nothing else is left", async () => {
    const { radio, play, db } = setup({ pools: { lofi: ["a"] } });
    db.addHistory({ guildId: G, title: "Ta", url: url("a"), durationMs: 1, thumbnailUrl: "", requestedBy: "u1", playedAt: 1 });
    expect(await radio.start(G, "lofi", { ...who, botChannelId: null })).toEqual({ ok: true });
    expect(play.mock.calls[0]![0].tracks![0]!.url).toBe(url("a"));
  });
});

describe("Radio: pools", () => {
  it("refreshes from every source in the background, keeping only playable, distinct tracks", async () => {
    const { radio, music, db } = setup({ pools: { lofi: [] } });
    const t = (id: string, durationMs: number): TrackInfo => ({ id: "", title: id, url: url(id), durationMs, requestedBy: "", thumbnailUrl: "" });
    music.resolve.mockResolvedValueOnce({ tracks: [t("a", 1000), t("b", 0), t("c", MAX_RADIO_TRACK_MS + 1), t("a", 1000)], playlistTitle: "", skipped: 0 });
    await radio.tick();
    expect(music.resolve).toHaveBeenCalledWith(expect.stringContaining("playlist"), POOL_LIMIT, true);
    expect(db.radio.pool("lofi").map((p) => p.url)).toEqual([url("a")]);
    expect(radio.stations()[0]).toMatchObject({ id: "lofi", available: true });
  });

  it("rebuilds a fresh pool at once when the station's playlists changed, and forgets the old tracks", async () => {
    const { radio, music, db, play } = setup({ pools: { lofi: [] } });
    const t = (id: string): TrackInfo => ({ id: "", title: id, url: url(id), durationMs: 1000, requestedBy: "", thumbnailUrl: "" });
    music.resolve.mockResolvedValue({ tracks: [t("old")], playlistTitle: "", skipped: 0 });
    await radio.tick();
    expect(db.radio.pool("lofi").map((p) => p.url)).toEqual([url("old")]);
    await radio.tick(); // fresh, same sources: left alone
    expect(music.resolve).toHaveBeenCalledTimes(1);

    // The same station with other playlists (a new stations.json): rebuilt without waiting for the pool to age.
    const changed = new Radio({ stations: [{ ...station("lofi"), sources: ["https://www.youtube.com/playlist?list=PLnewnewnewnew"] }], store: db.radio, music, db, play, log, now: () => 1_000_000 + 1000 });
    music.resolve.mockResolvedValue({ tracks: [t("new")], playlistTitle: "", skipped: 0 });
    await changed.tick();
    expect(db.radio.pool("lofi").map((p) => p.url)).toEqual([url("new")]);
  });

  it("keeps the old pool when a refresh finds nothing, and does not retry at once", async () => {
    const { radio, music, db, tick } = setup({ pools: { lofi: ["a"] } });
    tick(10 * 3_600_000); // stale
    music.resolve.mockRejectedValue(new Error("down"));
    await radio.tick();
    await radio.tick();
    expect(music.resolve).toHaveBeenCalledTimes(1);
    expect(db.radio.pool("lofi").map((p) => p.url)).toEqual([url("a")]);
  });
});
