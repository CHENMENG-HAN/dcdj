import { pino } from "pino";
import { describe, expect, it, vi } from "vitest";
import { Autoplay, AUTOPLAY_HISTORY } from "./autoplay.js";
import { Database } from "./database.js";
import type { MusicEvent, QueueSnapshot, SearchHit, TrackInfo } from "./musicClient.js";
import { Settings } from "./settings.js";

const log = pino({ level: "silent" });
const G = "g1";
const yt = (id: string) => `https://www.youtube.com/watch?v=${id}`;
const track = (id: string, over: Partial<TrackInfo> = {}): TrackInfo => ({ id, title: `T${id}`, url: yt(id), durationMs: 200_000, requestedBy: "u1", thumbnailUrl: "", ...over });
const hit = (id: string): SearchHit => ({ id, title: `Related ${id}`, url: yt(id), durationMs: 180_000, channel: "Ch", thumbnailUrl: `https://i.ytimg.com/vi/${id}/mqdefault.jpg` });

function setup(over: { on?: boolean; snapshot?: Partial<QueueSnapshot> } = {}) {
  const db = new Database(":memory:");
  const settings = new Settings(db);
  if (over.on !== false) settings.setGuild(G, { autoplay: true });
  const snap: QueueSnapshot = { current: track("cur"), upcoming: [], paused: false, positionMs: 0, loopMode: "LOOP_OFF", volume: 100, ...over.snapshot };
  const music = {
    getQueue: vi.fn(async () => snap),
    related: vi.fn(async (_url: string, _limit?: number): Promise<SearchHit[]> => [hit("r1"), hit("r2")]),
    enqueueTracks: vi.fn(async (_g: string, tracks: TrackInfo[], _p: string, _t: string) => ({ track: tracks[0]!, position: 1, added: tracks.length, skipped: 0, playlistTitle: "" })),
  };
  const autoplay = new Autoplay({ music, db, settings, log });
  return { db, settings, music, autoplay, snap };
}

const started: MusicEvent = { seq: 1, guildId: G, trackStarted: { track: track("cur") } };
const changed: MusicEvent = { seq: 2, guildId: G, queueChanged: {} };
const flush = () => new Promise((r) => setTimeout(r, 5));

describe("Autoplay: when it acts", () => {
  it("queues ONE related track at the end, requested by autoplay, when a track starts with nothing waiting", async () => {
    const { autoplay, music } = setup();
    autoplay.onEvent(started);
    await flush();
    expect(music.related).toHaveBeenCalledWith(yt("cur"), expect.any(Number));
    expect(music.enqueueTracks).toHaveBeenCalledTimes(1);
    expect(music.enqueueTracks).toHaveBeenCalledWith(G, [{ id: "", title: "Related r1", url: yt("r1"), durationMs: 180_000, requestedBy: "autoplay", thumbnailUrl: "https://i.ytimg.com/vi/r1/mqdefault.jpg", searchQuery: "", channel: "Ch" }], "PLACEMENT_END", "");
  });

  it("also acts when a queue change leaves nothing upcoming", async () => {
    const { autoplay, music } = setup();
    autoplay.onEvent(changed);
    await flush();
    expect(music.enqueueTracks).toHaveBeenCalledTimes(1);
  });

  it("does nothing while tracks are waiting, when idle, when looping or when autoplay is off", async () => {
    for (const snapshot of [{ upcoming: [track("n")] }, { current: undefined }, { loopMode: "LOOP_TRACK" as const }, { loopMode: "LOOP_QUEUE" as const }]) {
      const { autoplay, music } = setup({ snapshot });
      autoplay.onEvent(started);
      await flush();
      expect(music.related, JSON.stringify(snapshot)).not.toHaveBeenCalled();
      expect(music.enqueueTracks).not.toHaveBeenCalled();
    }
    const off = setup({ on: false });
    off.autoplay.onEvent(started);
    await flush();
    expect(off.music.getQueue).not.toHaveBeenCalled();
    expect(off.music.related).not.toHaveBeenCalled();
  });

  it("ignores other events", async () => {
    const { autoplay, music } = setup();
    autoplay.onEvent({ seq: 3, guildId: G, queueEmpty: {} });
    autoplay.onEvent({ seq: 4, guildId: G, stateChanged: { paused: true, loopMode: "LOOP_OFF", volume: 100 } });
    await flush();
    expect(music.getQueue).not.toHaveBeenCalled();
  });

  it("only follows YouTube urls (nothing is asked for other sources)", async () => {
    const { autoplay, music } = setup({ snapshot: { current: track("x", { url: "https://soundcloud.com/a/b" }) } });
    autoplay.onEvent(started);
    await flush();
    expect(music.related).not.toHaveBeenCalled();
    expect(music.enqueueTracks).not.toHaveBeenCalled();
  });

  it("does nothing when Related has nothing new", async () => {
    const { autoplay, music } = setup();
    music.related.mockResolvedValueOnce([]);
    autoplay.onEvent(started);
    await flush();
    expect(music.enqueueTracks).not.toHaveBeenCalled();
  });
});

describe("Autoplay: what it picks", () => {
  it("skips the current track and anything in the guild's last 50 history entries", async () => {
    const { autoplay, music, db } = setup();
    db.addHistory({ guildId: G, title: "old", url: yt("r1"), durationMs: 1, thumbnailUrl: "", requestedBy: "u1", playedAt: 1 });
    music.related.mockResolvedValueOnce([hit("cur"), hit("r1"), hit("r3")]);
    autoplay.onEvent(started);
    await flush();
    expect((music.enqueueTracks.mock.calls[0]?.[1] as TrackInfo[])[0]!.url).toBe(yt("r3"));
  });

  it("only looks at the 50 newest history rows of THIS guild", async () => {
    const { autoplay, music, db } = setup();
    const add = (guildId: string, id: string, at: number) => db.addHistory({ guildId, title: id, url: yt(id), durationMs: 1, thumbnailUrl: "", requestedBy: "u1", playedAt: at });
    add(G, "ancient", 0); // pushed out of the newest 50 below
    for (let i = 0; i < AUTOPLAY_HISTORY; i++) add(G, `h${i}`, i + 1);
    add("other-guild", "elsewhere", 99);
    music.related.mockResolvedValueOnce([hit("h0"), hit("ancient"), hit("elsewhere")]);
    autoplay.onEvent(started);
    await flush();
    // h0 is inside the window, so it is skipped; "ancient" fell out of it, so it may play again.
    expect((music.enqueueTracks.mock.calls[0]?.[1] as TrackInfo[])[0]!.url).toBe(yt("ancient"));
  });

  it("queues nothing when every candidate was played recently", async () => {
    const { autoplay, music, db } = setup();
    for (const id of ["r1", "r2"]) db.addHistory({ guildId: G, title: id, url: yt(id), durationMs: 1, thumbnailUrl: "", requestedBy: "u1", playedAt: 1 });
    autoplay.onEvent(started);
    await flush();
    expect(music.enqueueTracks).not.toHaveBeenCalled();
  });

  it("does not add when the queue filled up while Related was running", async () => {
    const { autoplay, music, snap } = setup();
    music.related.mockImplementationOnce(async () => {
      snap.upcoming = [track("someone-added-this")];
      return [hit("r1")];
    });
    autoplay.onEvent(started);
    await flush();
    expect(music.enqueueTracks).not.toHaveBeenCalled();
  });
});

describe("Autoplay: suppression", () => {
  it("clearing or stopping suppresses it, even for events the action itself causes", async () => {
    const { autoplay, music } = setup();
    autoplay.suppress(G); // called before ClearQueue/Stop
    autoplay.onEvent(changed);
    autoplay.onEvent(started);
    await flush();
    expect(music.getQueue).not.toHaveBeenCalled();
    expect(autoplay.isSuppressed(G)).toBe(true);
  });

  it("stays suppressed until a user adds a track, then re-checks the queue at once", async () => {
    const { autoplay, music } = setup();
    autoplay.suppress(G);
    autoplay.onEvent(started);
    await flush();
    expect(music.enqueueTracks).not.toHaveBeenCalled();

    // The user's play started a track on an idle player: its TrackStarted arrived while suppressed.
    autoplay.userAdded(G);
    await flush();
    expect(autoplay.isSuppressed(G)).toBe(false);
    expect(music.enqueueTracks).toHaveBeenCalledTimes(1);
  });

  it("userAdded is a no-op for a guild that was not suppressed", async () => {
    const { autoplay, music } = setup();
    autoplay.userAdded(G);
    await flush();
    expect(music.getQueue).not.toHaveBeenCalled();
  });

  it("suppression is per guild", async () => {
    const { autoplay, music, settings } = setup();
    settings.setGuild("g2", { autoplay: true });
    autoplay.suppress("g2");
    autoplay.onEvent(started);
    await flush();
    expect(music.enqueueTracks).toHaveBeenCalledTimes(1);
  });
});

describe("Autoplay: robustness", () => {
  it("runs one request at a time per guild", async () => {
    const { autoplay, music } = setup();
    let release!: () => void;
    music.related.mockImplementationOnce(() => new Promise<SearchHit[]>((r) => (release = () => r([hit("r1")]))));
    autoplay.onEvent(started);
    await flush();
    autoplay.onEvent(changed);
    autoplay.onEvent(started);
    await flush();
    expect(music.related).toHaveBeenCalledTimes(1); // the later events found one in flight
    release();
    await flush();
    expect(music.enqueueTracks).toHaveBeenCalledTimes(1);
  });

  it("a failure is swallowed, and the next event tries again", async () => {
    const { autoplay, music } = setup();
    music.related.mockRejectedValueOnce(new Error("yt-dlp exploded"));
    autoplay.onEvent(started);
    await flush();
    expect(music.enqueueTracks).not.toHaveBeenCalled();
    autoplay.onEvent(changed);
    await flush();
    expect(music.enqueueTracks).toHaveBeenCalledTimes(1);
  });

  it("an enqueue failure is swallowed too", async () => {
    const { autoplay, music } = setup();
    music.enqueueTracks.mockRejectedValueOnce(new Error("queue full"));
    autoplay.onEvent(started);
    await flush();
    await expect(autoplay.maybe(G)).resolves.toBeUndefined();
  });
});

describe("Autoplay: with the radio", () => {
  it("stays quiet while the radio is on, and tells the radio about stops", async () => {
    const db = new Database(":memory:");
    const settings = new Settings(db);
    settings.setGuild(G, { autoplay: true });
    const music = {
      getQueue: vi.fn(async (): Promise<QueueSnapshot> => ({ current: track("cur"), upcoming: [], paused: false, positionMs: 0, loopMode: "LOOP_OFF", volume: 100 })),
      related: vi.fn(async (): Promise<SearchHit[]> => [hit("r1")]),
      enqueueTracks: vi.fn(async (_g: string, tracks: TrackInfo[]) => ({ track: tracks[0]!, position: 1, added: tracks.length, skipped: 0, playlistTitle: "" })),
    };
    let radioOn = true;
    const onSuppress = vi.fn();
    const autoplay = new Autoplay({ music, db, settings, log, radioOn: () => radioOn, onSuppress });
    autoplay.onEvent(started);
    await flush();
    expect(music.getQueue).not.toHaveBeenCalled();
    radioOn = false;
    autoplay.onEvent(started);
    await flush();
    expect(music.enqueueTracks).toHaveBeenCalledTimes(1);
    autoplay.suppress(G);
    expect(onSuppress).toHaveBeenCalledWith(G);
  });
});
