import { pino } from "pino";
import { describe, expect, it, vi } from "vitest";
import { Database } from "./database.js";
import { recordHistory } from "./history.js";
import type { MusicEvent, QueueSnapshot, TrackInfo } from "./musicClient.js";
import { AUTO_RESUME_MS, RESUMABLE_TTL_MS, SavedQueue } from "./savedQueue.js";

const log = pino({ level: "silent" });
const G = "g1";
const track = (id: string, over: Partial<TrackInfo> = {}): TrackInfo => ({ id, title: `T${id}`, url: `https://y/${id}`, durationMs: 200_000, requestedBy: "u1", thumbnailUrl: "", ...over });

function setup(opts: { humans?: number; botChannel?: string | null; periodMs?: number } = {}) {
  let now = 1_000_000;
  const db = new Database(":memory:");
  const live: QueueSnapshot = { current: track("a"), upcoming: [track("b", { searchQuery: "q b" }), track("c")], paused: false, positionMs: 42_000, loopMode: "LOOP_QUEUE", volume: 70 };
  const music = {
    getQueue: vi.fn(async () => live),
    enqueueTracks: vi.fn(async (_g: string, tracks: TrackInfo[], _p: string, _t: string, _s?: number) => ({ track: tracks[0]!, position: 0, added: tracks.length, skipped: 0, playlistTitle: "" })),
    setLoop: vi.fn(async (_g: string, _m: string) => undefined),
    setVolume: vi.fn(async (_g: string, _v: number) => undefined),
  };
  const voice = { join: vi.fn(async (_g: string, _c: string) => undefined), rejoin: vi.fn(async (_g: string, _c: string) => undefined) };
  const onChange = vi.fn();
  const state = { humans: opts.humans ?? 1, bot: opts.botChannel === undefined ? "vc1" : opts.botChannel };
  const saved = new SavedQueue({ db, music, voice, botChannelId: () => state.bot, humansIn: () => state.humans, onChange, log, now: () => now, debounceMs: 10, periodMs: opts.periodMs });
  const flush = async () => {
    await saved.save(G);
  };
  return { db, music, voice, saved, onChange, live, state, flush, advance: (ms: number) => void (now += ms) };
}

const started: MusicEvent = { seq: 1, guildId: G, trackStarted: { track: track("a") } };

describe("SavedQueue: saving", () => {
  it("saves the live state on trackStarted (debounced, coalesced)", async () => {
    vi.useFakeTimers();
    try {
      const { db, saved, music } = setup();
      saved.onEvent(started);
      saved.onEvent({ seq: 2, guildId: G, queueChanged: {} });
      expect(db.getSnapshot(G)).toBeNull();
      await vi.advanceTimersByTimeAsync(20);
      expect(music.getQueue).toHaveBeenCalledTimes(1);
      expect(db.getSnapshot(G)).toMatchObject({ voiceChannelId: "vc1", positionMs: 42_000, loopMode: "LOOP_QUEUE", volume: 70, resumable: false });
      expect(db.getSnapshot(G)!.upcoming.map((t) => t.searchQuery)).toEqual(["q b", undefined]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("updates the position periodically while playing", async () => {
    vi.useFakeTimers();
    try {
      const { db, saved, live } = setup({ periodMs: 100 });
      saved.start();
      saved.onEvent(started);
      await vi.advanceTimersByTimeAsync(20);
      live.positionMs = 99_000;
      await vi.advanceTimersByTimeAsync(150);
      expect(db.getSnapshot(G)!.positionMs).toBe(99_000);
      saved.stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it("ignores events for guilds that are not playing", async () => {
    vi.useFakeTimers();
    try {
      const { saved, music } = setup();
      saved.onEvent({ seq: 1, guildId: G, queueChanged: {} });
      await vi.advanceTimersByTimeAsync(50);
      expect(music.getQueue).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("SavedQueue: when the snapshot goes away", () => {
  it("explicit stop deletes it and a save in flight cannot bring it back", async () => {
    const { db, saved, flush } = setup();
    saved.onEvent(started);
    await flush();
    expect(db.getSnapshot(G)).not.toBeNull();
    const pending = flush();
    saved.stopped(G);
    await pending;
    expect(db.getSnapshot(G)).toBeNull();
  });

  it("the queue finishing naturally (queueEmpty) deletes it", async () => {
    const { db, saved, flush } = setup();
    saved.onEvent(started);
    await flush();
    saved.onEvent({ seq: 5, guildId: G, queueEmpty: {} });
    expect(db.getSnapshot(G)).toBeNull();
  });

  it("the bot being kicked from voice deletes a live snapshot but not a resumable one", async () => {
    const { db, saved, flush } = setup();
    saved.onEvent(started);
    await flush();
    saved.botLeft(G);
    expect(db.getSnapshot(G)).toBeNull();
    saved.onEvent(started);
    await flush();
    await saved.suspend(G);
    saved.botLeft(G);
    expect(db.getSnapshot(G)?.resumable).toBe(true);
  });
});

describe("SavedQueue: alone", () => {
  it("keeps the snapshot, marks it resumable and ignores the events the leave causes", async () => {
    const { db, saved, onChange } = setup();
    saved.onEvent(started);
    expect(await saved.suspend(G)).toBe(true);
    expect(db.getSnapshot(G)).toMatchObject({ resumable: true, positionMs: 42_000 });
    expect(onChange).toHaveBeenCalledWith(G);
    saved.onEvent({ seq: 9, guildId: G, queueEmpty: {} });
    expect(db.getSnapshot(G)?.resumable).toBe(true);
    expect(saved.resumableInfo(G)).toMatchObject({ count: 3, title: "Ta" });
  });

  it("has nothing to keep when nothing was playing", async () => {
    const { saved } = setup();
    expect(await saved.suspend(G)).toBe(false);
  });
});

describe("SavedQueue: music server restart", () => {
  async function playing() {
    const f = setup();
    f.saved.onEvent(started);
    await f.flush();
    return f;
  }

  it("marks lost guilds resumable, but not the ones the server still holds or is joining", async () => {
    const f = await playing();
    expect(f.saved.markLost(new Set([G]), () => false)).toEqual([]);
    expect(f.saved.markLost(new Set(), (g) => g === G)).toEqual([]);
    expect(f.db.getSnapshot(G)?.resumable).toBe(false);
    expect(f.saved.markLost(new Set(), () => false)).toEqual([G]);
    expect(f.db.getSnapshot(G)?.resumable).toBe(true);
  });

  it("auto-resumes within 2 minutes when somebody is in the channel", async () => {
    const f = await playing();
    f.advance(AUTO_RESUME_MS - 1000);
    f.saved.markLost(new Set(), () => false);
    expect(f.saved.canAutoResume(G)).toBe(true);
    expect(await f.saved.autoResume(G)).toBe(true);
    expect(f.music.enqueueTracks).toHaveBeenCalledWith(G, [track("a"), track("b", { searchQuery: "q b" }), track("c")], "PLACEMENT_END", "", 42_000);
    expect(f.music.setLoop).toHaveBeenCalledWith(G, "LOOP_QUEUE");
    expect(f.music.setVolume).not.toHaveBeenCalled(); // no guild volume wired: the saved 70 is not reapplied
    expect(f.db.getSnapshot(G)).toBeNull();
  });

  it("stays resumable when the snapshot is too old or nobody is listening", async () => {
    const old = await playing();
    old.advance(AUTO_RESUME_MS + 1000);
    old.saved.markLost(new Set(), () => false);
    expect(old.saved.canAutoResume(G)).toBe(false);
    expect(await old.saved.autoResume(G)).toBe(false);
    expect(old.db.getSnapshot(G)?.resumable).toBe(true);

    const empty = await playing();
    empty.state.humans = 0;
    empty.saved.markLost(new Set(), () => false);
    expect(await empty.saved.autoResume(G)).toBe(false);
    expect(empty.music.enqueueTracks).not.toHaveBeenCalled();
    expect(empty.saved.resumableInfo(G)).not.toBeNull();
  });

  it("a bot-only restart (server still connected) marks nothing", async () => {
    const f = await playing();
    expect(f.saved.markLost(new Set([G]), () => false)).toEqual([]);
    f.saved.adopt([{ guildId: G, connected: true, snapshot: f.live }]);
    expect(f.db.getSnapshot(G)?.resumable).toBe(false);
  });
});

describe("SavedQueue: restore and expiry", () => {
  async function resumable() {
    const f = setup();
    f.saved.onEvent(started);
    await f.flush();
    await f.saved.suspend(G);
    f.state.bot = null; // the bot left
    return f;
  }

  it("joins the user channel on an idle bot, enqueues with the position, and deletes the snapshot", async () => {
    const f = await resumable();
    const r = await f.saved.restore(G, "vcU", null);
    expect(r).toEqual({ ok: true, restored: 3 });
    expect(f.voice.join).toHaveBeenCalledWith(G, "vcU");
    expect(f.music.enqueueTracks.mock.calls[0]![4]).toBe(42_000);
    expect(f.db.getSnapshot(G)).toBeNull();
    expect(f.saved.resumableInfo(G)).toBeNull();
  });

  it("restarts a track that was within 2 s of its end", async () => {
    const f = setup();
    f.live.positionMs = 199_000;
    f.saved.onEvent(started);
    await f.flush();
    await f.saved.suspend(G);
    f.state.bot = null;
    await f.saved.restore(G, "vcU", null);
    expect(f.music.enqueueTracks.mock.calls[0]![4]).toBe(0);
  });

  it("keeps the snapshot when joining fails, and reports nothing_saved when there is none", async () => {
    const f = await resumable();
    f.voice.join.mockRejectedValueOnce(new Error("timeout"));
    expect(await f.saved.restore(G, "vcU", null)).toEqual({ ok: false, reason: "join-failed" });
    expect(f.db.getSnapshot(G)?.resumable).toBe(true);
    f.saved.discardResumable(G);
    expect(await f.saved.restore(G, "vcU", null)).toEqual({ ok: false, reason: "nothing_saved" });
  });

  it("expires after 24 hours", async () => {
    const f = await resumable();
    f.advance(RESUMABLE_TTL_MS + 1);
    expect(f.saved.resumableInfo(G)).toBeNull();
    expect(await f.saved.restore(G, "vcU", null)).toEqual({ ok: false, reason: "nothing_saved" });
    f.saved.start();
    f.saved.stop();
    expect(f.db.getSnapshot(G)).toBeNull();
  });

  it("new playback discards a resumable snapshot (start fresh, no merge)", async () => {
    const f = await resumable();
    f.saved.playbackStarted(G);
    expect(f.db.getSnapshot(G)).toBeNull();
    expect(f.onChange).toHaveBeenCalled();
  });
});

describe("recordHistory", () => {
  it("records one row per TrackStarted and nothing for other events", () => {
    const db = new Database(":memory:");
    recordHistory(db, started, log, () => 5);
    recordHistory(db, { seq: 2, guildId: G, queueEmpty: {} }, log);
    const rows = db.listHistory({ guildId: G, limit: 10 });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ title: "Ta", url: "https://y/a", requestedBy: "u1", playedAt: 5 });
  });
});
