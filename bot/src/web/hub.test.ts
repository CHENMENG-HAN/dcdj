import { status } from "@grpc/grpc-js";
import { pino } from "pino";
import { describe, expect, it, vi } from "vitest";
import { type MusicEvent, type QueueSnapshot, YOUTUBE_BLOCKED_MESSAGE } from "../musicClient.js";
import { GuildHub } from "./hub.js";
import type { WebPlayerState } from "./types.js";

const log = pino({ level: "silent" });
const snap = (over: Partial<QueueSnapshot> = {}): QueueSnapshot => ({ upcoming: [], paused: false, positionMs: 0, loopMode: "LOOP_OFF", volume: 100, ...over });
const stateOf = (s: QueueSnapshot): WebPlayerState => ({ current: null, positionMs: s.positionMs, paused: s.paused, loop: "off", volume: s.volume, autoplay: false, queue: [], listeners: [], resumable: null });
const ev = (guildId: string, extra: Partial<MusicEvent> = {}): MusicEvent => ({ seq: 1, guildId, ...extra });

function setup(opts = { maxPerUser: 6, tickMs: 15_000 }) {
  const getQueue = vi.fn(async (_g: string): Promise<QueueSnapshot> => snap());
  const hub = new GuildHub({ getQueue }, async (_g, s) => stateOf(s), log, opts);
  return { hub, getQueue };
}

/** Lets pending promise callbacks (the hub refresh) run. */
const settle = () => new Promise((r) => setTimeout(r, 0));

describe("GuildHub subscriptions", () => {
  it("at the limit, evicts the user's oldest stream instead of refusing the new one", () => {
    const { hub } = setup({ maxPerUser: 3, tickMs: 15_000 });
    const evicted = [1, 2, 3].map(() => vi.fn());
    [1, 2, 3].forEach((i) => hub.subscribe(`g${i}`, "u", vi.fn(), evicted[i - 1]));
    expect(hub.streamsFor("u")).toBe(3);

    const fourth = hub.subscribe("g4", "u", vi.fn(), vi.fn());
    expect(typeof fourth).toBe("function");
    expect(evicted[0]).toHaveBeenCalledTimes(1);
    expect(evicted[1]).not.toHaveBeenCalled();
    expect(evicted[2]).not.toHaveBeenCalled();
    expect(hub.streamsFor("u")).toBe(3);
    expect(hub.viewers("g1")).toBe(0);
    expect(hub.viewers("g4")).toBe(1);

    hub.subscribe("g5", "u", vi.fn(), vi.fn());
    expect(evicted[1]).toHaveBeenCalledTimes(1); // then the next oldest
    expect(evicted[0]).toHaveBeenCalledTimes(1);
  });

  it("does not touch other users' streams when evicting", () => {
    const { hub } = setup({ maxPerUser: 1, tickMs: 15_000 });
    const other = vi.fn();
    hub.subscribe("g", "someone-else", vi.fn(), other);
    hub.subscribe("g", "u", vi.fn(), vi.fn());
    hub.subscribe("g", "u", vi.fn(), vi.fn());
    expect(other).not.toHaveBeenCalled();
    expect(hub.streamsFor("someone-else")).toBe(1);
    expect(hub.streamsFor("u")).toBe(1);
  });

  it("releases a slot exactly once across unsubscribe, eviction and repeated calls", () => {
    const { hub } = setup({ maxPerUser: 2, tickMs: 15_000 });
    const a = hub.subscribe("g", "u", vi.fn(), vi.fn());
    const b = hub.subscribe("g", "u", vi.fn(), vi.fn());
    hub.subscribe("g", "u", vi.fn(), vi.fn()); // evicts a
    expect(hub.streamsFor("u")).toBe(2);
    a(); // late close of the evicted stream must not free another one's slot
    a();
    expect(hub.streamsFor("u")).toBe(2);
    b();
    b();
    expect(hub.streamsFor("u")).toBe(1);
  });

  it("unsubscribing twice does not free a slot twice", () => {
    const { hub } = setup();
    const a = hub.subscribe("g", "u", vi.fn())!;
    hub.subscribe("g", "u", vi.fn());
    a();
    a();
    expect(hub.streamsFor("u")).toBe(1);
  });

  it("forgets a guild when its last viewer leaves", () => {
    const { hub } = setup();
    const off = hub.subscribe("g", "u", vi.fn())!;
    expect(hub.viewers("g")).toBe(1);
    off();
    expect(hub.viewers("g")).toBe(0);
  });
});

describe("GuildHub updates", () => {
  it("pushes a fresh state to every viewer of that guild only", async () => {
    const { hub, getQueue } = setup();
    const a = vi.fn();
    const b = vi.fn();
    const other = vi.fn();
    hub.subscribe("g1", "u1", a);
    hub.subscribe("g1", "u2", b);
    hub.subscribe("g2", "u3", other);
    getQueue.mockResolvedValue(snap({ volume: 70 }));

    hub.onMusicEvent(ev("g1"));
    await settle();

    for (const send of [a, b]) {
      expect(send).toHaveBeenCalledWith("state", expect.objectContaining({ state: expect.objectContaining({ volume: 70 }) }));
    }
    expect(other).not.toHaveBeenCalled();
    expect(getQueue).toHaveBeenCalledTimes(1);
  });

  it("pushes a fresh queue to viewers when the server reports a queue change", async () => {
    const { hub, getQueue } = setup();
    const send = vi.fn();
    hub.subscribe("g", "u", send);
    getQueue.mockResolvedValue(snap({ volume: 55 }));

    hub.onMusicEvent(ev("g", { queueChanged: {} }));
    await settle();

    expect(getQueue).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith("state", expect.objectContaining({ state: expect.objectContaining({ volume: 55 }) }));
  });

  it("does no work for a guild nobody is watching", async () => {
    const { hub, getQueue } = setup();
    hub.onMusicEvent(ev("nobody-watches"));
    await settle();
    expect(getQueue).not.toHaveBeenCalled();
  });

  it("coalesces a burst of events into one fetch plus one catch-up", async () => {
    const { hub, getQueue } = setup();
    const send = vi.fn();
    hub.subscribe("g", "u", send);
    let release!: () => void;
    getQueue.mockImplementationOnce(() => new Promise((r) => (release = () => r(snap()))));

    for (let i = 0; i < 20; i++) hub.onMusicEvent(ev("g"));
    await settle();
    expect(getQueue).toHaveBeenCalledTimes(1); // the other 19 were folded together
    release();
    await settle();
    await settle();
    expect(getQueue).toHaveBeenCalledTimes(2); // one extra pass picks up what changed mid-flight
    expect(send.mock.calls.filter(([e]) => e === "state")).toHaveLength(2);
  });

  it("forwards a track error as a notice before the new state", async () => {
    const { hub } = setup();
    const send = vi.fn();
    hub.subscribe("g", "u", send);
    hub.onMusicEvent(ev("g", { trackError: { track: { id: "1", title: "Broken", url: "u", durationMs: 0, requestedBy: "x", thumbnailUrl: "" }, message: "m" } }));
    await settle();
    expect(send.mock.calls[0]).toEqual(["notice", { kind: "trackError", title: "Broken" }]);
    expect(send.mock.calls.some(([e]) => e === "state")).toBe(true);
  });

  it("tells everybody when YouTube blocks the music server, without naming the track (it may be a quiz answer)", async () => {
    const { hub } = setup();
    const send = vi.fn();
    hub.subscribe("g", "u", send);
    const round = { id: "1", title: "The Answer", url: "u", durationMs: 0, requestedBy: "quiz", thumbnailUrl: "" };
    hub.onMusicEvent(ev("g", { trackError: { track: round, message: YOUTUBE_BLOCKED_MESSAGE } }));
    await settle();
    expect(send.mock.calls[0]).toEqual(["notice", { kind: "youtubeBlocked" }]);
    expect(JSON.stringify(send.mock.calls)).not.toContain("The Answer");
  });

  it("says nothing about a radio track the radio skipped (it skips its own broken tracks quietly)", async () => {
    const { hub } = setup();
    const send = vi.fn();
    hub.subscribe("g", "u", send);
    hub.onMusicEvent(ev("g", { trackError: { track: { id: "1", title: "Blocked", url: "u", durationMs: 0, requestedBy: "radio:anime", thumbnailUrl: "" }, message: "m" } }));
    await settle();
    expect(send.mock.calls.some(([e]) => e === "notice")).toBe(false);
  });

  it("never names a quiz round: no error notice, no current track for likes, and a separate quiz event", async () => {
    const { hub } = setup();
    const send = vi.fn();
    hub.subscribe("g", "u", send);
    const round = { id: "1", title: "The Answer", url: "https://y/answer", durationMs: 0, requestedBy: "quiz", thumbnailUrl: "" };
    hub.onMusicEvent(ev("g", { trackStarted: { track: round } }));
    hub.onMusicEvent(ev("g", { trackError: { track: round, message: "m" } }));
    await settle();
    expect(hub.hasCurrentTrack("g")).toBe(false);
    expect(hub.claimLike("g", "u", "https://y/answer")).toBeNull();
    expect(JSON.stringify(send.mock.calls)).not.toContain("The Answer");

    hub.quiz("g", { phase: "lobby" });
    expect(send).toHaveBeenLastCalledWith("quiz", { quiz: { phase: "lobby" }, serverTime: expect.any(Number) });
  });

  it("tells viewers the screen is stale instead of failing silently", async () => {
    const { hub, getQueue } = setup();
    const send = vi.fn();
    hub.subscribe("g", "u", send);
    getQueue.mockRejectedValue(Object.assign(new Error("down"), { code: status.UNAVAILABLE, details: "connect ECONNREFUSED" }));
    hub.onMusicEvent(ev("g"));
    await settle();
    expect(send).toHaveBeenCalledWith("notice", { kind: "stale" });
  });

  it("treats a guild the music server has never seen as idle, not as an error", async () => {
    const { hub, getQueue } = setup();
    getQueue.mockRejectedValue(Object.assign(new Error("x"), { code: status.FAILED_PRECONDITION, details: "not connected to a voice channel" }));
    await expect(hub.snapshot("g")).resolves.toMatchObject({ current: null, volume: 100, paused: false });
  });

  it("survives one viewer's broken connection without affecting the others", async () => {
    const { hub } = setup();
    const broken = vi.fn(() => {
      throw new Error("socket closed");
    });
    const fine = vi.fn();
    hub.subscribe("g", "u1", broken);
    hub.subscribe("g", "u2", fine);
    hub.onMusicEvent(ev("g"));
    await settle();
    expect(fine).toHaveBeenCalled();
  });

  it("resyncAll refreshes every watched guild (after the event stream reconnects)", async () => {
    const { hub, getQueue } = setup();
    hub.subscribe("g1", "u", vi.fn());
    hub.subscribe("g2", "u", vi.fn());
    hub.resyncAll();
    await settle();
    expect(getQueue.mock.calls.map(([g]) => g).sort()).toEqual(["g1", "g2"]);
  });

  it("sends small position corrections on its tick", async () => {
    vi.useFakeTimers();
    try {
      const { hub, getQueue } = setup({ maxPerUser: 3, tickMs: 1000 });
      const send = vi.fn();
      hub.subscribe("g", "u", send);
      getQueue.mockResolvedValue(snap({ positionMs: 42_000, paused: true }));
      hub.start();
      await vi.advanceTimersByTimeAsync(1000);
      expect(send).toHaveBeenCalledWith("tick", expect.objectContaining({ positionMs: 42_000, paused: true }));
      hub.stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it("includes voiceChannelName and roomActivities in snapshot, broadcasts listeners with voiceChannelName, and emits activity without calling getQueue", async () => {
    const getQueue = vi.fn(async (_g: string): Promise<QueueSnapshot> => snap());
    let vcName: string | null = "音樂廳";
    const hub = new GuildHub(
      { getQueue },
      async (_g, s) => stateOf(s),
      log,
      { maxPerUser: 6, tickMs: 15_000 },
      async () => [{ id: "u1", name: "Mei", dj: false, inWeb: true }],
      () => vcName,
    );

    // emitActivity stores even with 0 viewers and never calls getQueue.
    const a1 = hub.emitActivity("g", { kind: "join", actor: { id: "u1", name: "Mei" } });
    expect(getQueue).not.toHaveBeenCalled();

    const send = vi.fn();
    hub.subscribe("g", "u1", send);

    const a2 = hub.emitActivity("g", { kind: "play", actor: { id: "u1", name: "Mei" }, title: "Song", placement: "end" });
    expect(getQueue).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledWith("activity", { activity: a2 });

    const s = await hub.snapshot("g");
    expect(s.voiceChannelName).toBe("音樂廳");
    expect(s.roomActivities).toEqual([a2, a1]);

    vcName = null;
    await hub.refreshListeners("g");
    expect(send).toHaveBeenCalledWith("listeners", {
      listeners: [{ id: "u1", name: "Mei", dj: false, inWeb: true }],
      voiceChannelName: null,
    });
  });

  it("tracks current track on TrackStarted and clears on QueueEmpty or matching TrackEnded", () => {
    const { hub } = setup();
    hub.onMusicEvent(ev("g", { trackStarted: { track: { id: "1", title: "One", url: "https://y/1", durationMs: 1000, requestedBy: "u", thumbnailUrl: "" } } }));
    expect(hub.claimLike("g", "u1", "https://y/1")).toEqual({ title: "One" });

    // Non-matching trackEnded does not clear current track.
    hub.onMusicEvent(ev("g", { trackEnded: { track: { id: "0", title: "Old", url: "https://y/0", durationMs: 1000, requestedBy: "u", thumbnailUrl: "" }, reason: "FINISHED" } }));
    expect(hub.hasCurrentTrack("g")).toBe(true);

    // Matching trackEnded clears current track.
    hub.onMusicEvent(ev("g", { trackEnded: { track: { id: "1", title: "One", url: "https://y/1", durationMs: 1000, requestedBy: "u", thumbnailUrl: "" }, reason: "FINISHED" } }));
    expect(hub.hasCurrentTrack("g")).toBe(false);

    hub.onMusicEvent(ev("g", { trackStarted: { track: { id: "2", title: "Two", url: "https://y/2", durationMs: 1000, requestedBy: "u", thumbnailUrl: "" } } }));
    expect(hub.hasCurrentTrack("g")).toBe(true);
    hub.onMusicEvent(ev("g", { queueEmpty: {} }));
    expect(hub.hasCurrentTrack("g")).toBe(false);
  });
});
