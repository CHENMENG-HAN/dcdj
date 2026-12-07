import { describe, expect, it, vi } from "vitest";
import { Database, type PlayInput } from "./database.js";
import type { MusicEvent, TrackInfo } from "./musicClient.js";
import { PlayCounter } from "./plays.js";

const G = "g1";
const track = (n: number, over: Partial<TrackInfo> = {}): TrackInfo => ({ id: `t${n}`, title: `Song ${n}`, url: `https://y/${n}`, durationMs: 200_000, requestedBy: "u1", thumbnailUrl: "thumb", ...over });
const started = (t: TrackInfo, guildId = G): MusicEvent => ({ seq: 1, guildId, trackStarted: { track: t } });
const ended = (t: TrackInfo, reason: "FINISHED" | "SKIPPED" | "STOPPED", guildId = G): MusicEvent => ({ seq: 1, guildId, trackEnded: { track: t, reason } });
const paused = (p: boolean, guildId = G): MusicEvent => ({ seq: 1, guildId, stateChanged: { paused: p, loopMode: "LOOP_OFF", volume: 100 } });

function setup() {
  let now = 1_000_000;
  const rows: PlayInput[] = [];
  const db = { addPlay: vi.fn((p: PlayInput) => void rows.push(p)) };
  const log = { warn: vi.fn() };
  const counter = new PlayCounter(db, log, () => now);
  return { counter, rows, log, db, advance: (ms: number) => (now += ms) };
}

describe("PlayCounter", () => {
  it("counts a finished track with the time listened", () => {
    const s = setup();
    const t = track(1);
    s.counter.handle(started(t));
    s.advance(200_000);
    s.counter.handle(ended(t, "FINISHED"));
    expect(s.rows).toEqual([{ guildId: G, url: t.url, title: t.title, thumbnailUrl: "thumb", durationMs: 200_000, requestedBy: "u1", playedAt: 1_200_000, listenedMs: 200_000 }]);
  });

  it("counts a finished track however short it was listened to", () => {
    const s = setup();
    const t = track(1, { durationMs: 10_000 });
    s.counter.handle(started(t));
    s.advance(1_000);
    s.counter.handle(ended(t, "FINISHED"));
    expect(s.rows).toHaveLength(1);
  });

  it("does not count an early skip or stop, but counts a late one (30 s)", () => {
    const s = setup();
    const t = track(1);
    s.counter.handle(started(t));
    s.advance(29_999);
    s.counter.handle(ended(t, "SKIPPED"));
    s.counter.handle(started(t));
    s.advance(30_000);
    s.counter.handle(ended(t, "SKIPPED"));
    s.counter.handle(started(t));
    s.advance(60_000);
    s.counter.handle(ended(t, "STOPPED"));
    s.counter.handle(started(t));
    s.advance(5_000);
    s.counter.handle(ended(t, "STOPPED"));
    expect(s.rows.map((r) => r.listenedMs)).toEqual([30_000, 60_000]);
  });

  it("uses half the length for short tracks", () => {
    const s = setup();
    const t = track(1, { durationMs: 40_000 });
    s.counter.handle(started(t));
    s.advance(19_999);
    s.counter.handle(ended(t, "SKIPPED"));
    s.counter.handle(started(t));
    s.advance(20_000);
    s.counter.handle(ended(t, "SKIPPED"));
    expect(s.rows).toHaveLength(1);
  });

  it("uses 30 s when the length is unknown", () => {
    const s = setup();
    const t = track(1, { durationMs: 0 });
    s.counter.handle(started(t));
    s.advance(29_000);
    s.counter.handle(ended(t, "SKIPPED"));
    s.counter.handle(started(t));
    s.advance(31_000);
    s.counter.handle(ended(t, "SKIPPED"));
    expect(s.rows).toHaveLength(1);
    expect(s.rows[0]!.listenedMs).toBe(31_000);
  });

  it("does not count time spent paused", () => {
    const s = setup();
    const t = track(1);
    s.counter.handle(started(t));
    s.advance(20_000);
    s.counter.handle(paused(true));
    s.advance(100_000);
    s.counter.handle(paused(true)); // a repeated state does not restart the pause
    s.advance(50_000);
    s.counter.handle(paused(false));
    s.advance(5_000);
    s.counter.handle(ended(t, "SKIPPED")); // 25 s listened: not enough
    expect(s.rows).toHaveLength(0);

    s.counter.handle(started(t));
    s.advance(10_000);
    s.counter.handle(paused(true));
    s.advance(500_000);
    s.counter.handle(paused(false));
    s.advance(20_000);
    s.counter.handle(ended(t, "STOPPED")); // 30 s listened
    expect(s.rows.map((r) => r.listenedMs)).toEqual([30_000]);
  });

  it("subtracts a pause that is still going when the track ends", () => {
    const s = setup();
    const t = track(1);
    s.counter.handle(started(t));
    s.advance(10_000);
    s.counter.handle(paused(true));
    s.advance(600_000);
    s.counter.handle(ended(t, "FINISHED"));
    expect(s.rows[0]!.listenedMs).toBe(10_000);
  });

  it("closes the previous track when the next one starts without an end event", () => {
    const s = setup();
    s.counter.handle(started(track(1)));
    s.advance(45_000);
    s.counter.handle(started(track(2)));
    s.advance(10_000);
    s.counter.handle(started(track(3))); // track 2 was heard for 10 s only
    expect(s.rows.map((r) => [r.url, r.listenedMs])).toEqual([["https://y/1", 45_000]]);
  });

  it("ignores an end event for nothing and never counts one play twice", () => {
    const s = setup();
    const t = track(1);
    s.counter.handle(ended(t, "FINISHED"));
    s.counter.handle(started(t));
    s.advance(60_000);
    s.counter.handle(ended(t, "FINISHED"));
    s.counter.handle(ended(t, "FINISHED"));
    s.counter.handle(started(track(2)));
    expect(s.rows).toHaveLength(1);
  });

  it("counts every pass of a looped track", () => {
    const s = setup();
    const t = track(1, { durationMs: 60_000 });
    for (let i = 0; i < 3; i++) {
      s.counter.handle(started(t));
      s.advance(60_000);
      s.counter.handle(ended(t, "FINISHED"));
    }
    expect(s.rows).toHaveLength(3);
  });

  it("keeps guilds apart", () => {
    const s = setup();
    s.counter.handle(started(track(1), "a"));
    s.counter.handle(started(track(2), "b"));
    s.advance(40_000);
    s.counter.handle(paused(true, "b"));
    s.advance(100_000);
    s.counter.handle(ended(track(1), "SKIPPED", "a"));
    s.counter.handle(ended(track(2), "SKIPPED", "b"));
    expect(s.rows.map((r) => [r.guildId, r.listenedMs])).toEqual([["a", 140_000], ["b", 40_000]]);
  });

  it("ignores unrelated events and a pause with nothing playing", () => {
    const s = setup();
    s.counter.handle(paused(true));
    s.counter.handle({ seq: 1, guildId: G, queueEmpty: {} });
    s.counter.handle({ seq: 1, guildId: G, queueChanged: {} });
    expect(s.rows).toHaveLength(0);
  });

  it("logs and carries on when the database fails", () => {
    const s = setup();
    s.db.addPlay.mockImplementationOnce(() => {
      throw new Error("disk full");
    });
    const t = track(1);
    s.counter.handle(started(t));
    s.counter.handle(ended(t, "FINISHED"));
    expect(s.log.warn).toHaveBeenCalled();
    s.counter.handle(started(t));
    s.counter.handle(ended(t, "FINISHED"));
    expect(s.rows).toHaveLength(1);
  });

  it("writes to a real database", () => {
    const db = new Database(":memory:");
    let now = 5_000;
    const c = new PlayCounter(db, { warn: vi.fn() }, () => now);
    const t = track(1);
    c.handle(started(t));
    now += 100_000;
    c.handle(ended(t, "FINISHED"));
    expect(db.trackChart(G, "all", now)).toMatchObject([{ rank: 1, url: t.url, plays: 1 }]);
    expect(db.requesterChart(G, "all", now)).toEqual([{ rank: 1, userId: "u1", plays: 1, listenedMs: 100_000 }]);
  });
});
