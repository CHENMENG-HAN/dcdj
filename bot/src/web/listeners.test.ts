import type { AddressInfo } from "node:net";
import { pino } from "pino";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Database } from "../database.js";
import type { QueueSnapshot } from "../musicClient.js";
import { Settings } from "../settings.js";
import { DEV_GUILD, DEV_USER, FAKE_AIKO, FAKE_MARCUS, startFakeBackend } from "./fakeBackend.js";
import { GuildHub } from "./hub.js";
import { resolveListeners } from "./listeners.js";
import { GUILD, makeServer, ROLE_DJ, sessionCookie, STRANGER, USER, VC_BOT } from "./testkit.js";
import type { WebPlayerState } from "./types.js";

const log = pino({ level: "silent" });
const snap = (): QueueSnapshot => ({ upcoming: [], paused: false, positionMs: 0, loopMode: "LOOP_OFF", volume: 100 });
const baseState = (): WebPlayerState => ({
  current: null,
  positionMs: 0,
  paused: false,
  loop: "off",
  volume: 100,
  autoplay: false,
  queue: [],
  listeners: [],
  resumable: null,
});
const settle = () => new Promise((r) => setTimeout(r, 0));

describe("resolveListeners", () => {
  function setup() {
    const db = new Database(":memory:");
    const settings = new Settings(db);
    return { db, settings };
  }

  it("returns empty when nobody is in the bot's voice channel", async () => {
    const { settings } = setup();
    const member = vi.fn();
    const out = await resolveListeners("g1", { botChannelHumans: () => [], member }, settings, new Set(["u1"]), "en");
    expect(out).toEqual([]);
    expect(member).not.toHaveBeenCalled();
  });

  it("sets dj=false for everyone when DJ mode is off or no DJ role is chosen", async () => {
    const { settings } = setup();
    const dir = {
      botChannelHumans: () => ["u1", "u2"],
      member: async (_g: string, id: string) => ({ id, name: id === "u1" ? "Alice" : "Bob", roleIds: [ROLE_DJ], manageGuild: true }),
    };

    expect(await resolveListeners("g1", dir, settings, new Set(["u2"]), "en")).toEqual([
      { id: "u2", name: "Bob", avatarUrl: undefined, dj: false, inWeb: true },
      { id: "u1", name: "Alice", avatarUrl: undefined, dj: false, inWeb: false },
    ]);

    settings.setGuild("g1", { djEnabled: true, djRoleId: null });
    expect((await resolveListeners("g1", dir, settings, new Set(), "en")).every((l) => !l.dj)).toBe(true);
  });

  it("computes dj matching bot/src/dj.ts rules (role, Manage Server, or alone with bot) and sorts deterministically", async () => {
    const { settings } = setup();
    settings.setGuild("g1", { djEnabled: true, djRoleId: ROLE_DJ });

    // Alone with the bot counts as DJ even without the role or Manage Server.
    const alone = await resolveListeners(
      "g1",
      {
        botChannelHumans: () => ["u1"],
        member: async () => ({ id: "u1", name: "Solo", roleIds: [], manageGuild: false }),
      },
      settings,
      new Set(),
      "en",
    );
    expect(alone).toEqual([{ id: "u1", name: "Solo", avatarUrl: undefined, dj: true, inWeb: false }]);

    // Multiple humans: DJ role or Manage Server gets dj=true; duplicates are collapsed; null member uses fallback name.
    const dir = {
      botChannelHumans: () => ["u4", "u3", "u2", "u1", "u4", "u5"],
      member: async (_g: string, id: string) => {
        if (id === "u1") return { id, name: "Zed", avatarUrl: "https://cdn.example/z.png", roleIds: [ROLE_DJ], manageGuild: false };
        if (id === "u2") return { id, name: "Amy", roleIds: [], manageGuild: true };
        if (id === "u3") return { id, name: "Cara", roleIds: [], manageGuild: false };
        if (id === "u4") return { id, name: "Ben", roleIds: [], manageGuild: false };
        return null;
      },
    };
    const out = await resolveListeners("g1", dir, settings, new Set(["u2", "u3"]), "en");
    expect(out).toEqual([
      { id: "u2", name: "Amy", avatarUrl: undefined, dj: true, inWeb: true },
      { id: "u1", name: "Zed", avatarUrl: "https://cdn.example/z.png", dj: true, inWeb: false },
      { id: "u3", name: "Cara", avatarUrl: undefined, dj: false, inWeb: true },
      { id: "u4", name: "Ben", avatarUrl: undefined, dj: false, inWeb: false },
      { id: "u5", name: "Unknown user", avatarUrl: undefined, dj: false, inWeb: false },
    ]);
  });
});

describe("GuildHub listeners", () => {
  it("tracks distinct viewerIds and broadcasts listeners on viewer join/leave without calling getQueue", async () => {
    const getQueue = vi.fn(async () => snap());
    const buildListeners = vi.fn(async (_g: string, webIds: ReadonlySet<string>) =>
      [...webIds].sort().map((id) => ({ id, name: id, dj: false, inWeb: true })),
    );
    const hub = new GuildHub({ getQueue }, async () => baseState(), log, { maxPerUser: 6, tickMs: 60_000 }, buildListeners);

    const u1a = vi.fn();
    const u1b = vi.fn();
    const u2 = vi.fn();

    const off1a = hub.subscribe("g", "u1", u1a);
    await settle();
    expect(hub.viewerIds("g")).toEqual(new Set(["u1"]));
    expect(u1a).not.toHaveBeenCalled(); // first viewer receives initial state on connect

    const off1b = hub.subscribe("g", "u1", u1b);
    await settle();
    expect(hub.viewerIds("g")).toEqual(new Set(["u1"]));
    expect(u1a).not.toHaveBeenCalled(); // same user's second tab does not change viewerIds

    const off2 = hub.subscribe("g", "u2", u2);
    await settle();
    expect(hub.viewerIds("g")).toEqual(new Set(["u1", "u2"]));
    expect(u1a).toHaveBeenCalledWith("listeners", {
      listeners: [
        { id: "u1", name: "u1", dj: false, inWeb: true },
        { id: "u2", name: "u2", dj: false, inWeb: true },
      ],
    });

    u1a.mockClear();
    u2.mockClear();
    off1a(); // u1 still has u1b open
    await settle();
    expect(hub.viewerIds("g")).toEqual(new Set(["u1", "u2"]));
    expect(u2).not.toHaveBeenCalled();

    off1b(); // u1's last stream closes while u2 is still watching
    await settle();
    expect(hub.viewerIds("g")).toEqual(new Set(["u2"]));
    expect(u2).toHaveBeenCalledWith("listeners", {
      listeners: [{ id: "u2", name: "u2", dj: false, inWeb: true }],
    });

    off2(); // last viewer leaves: no broadcast
    await settle();
    expect(hub.viewerIds("g")).toEqual(new Set());
    expect(getQueue).not.toHaveBeenCalled();
  });

  it("coalesces bursts of pokeAccess / refreshListeners and skips getQueue", async () => {
    const getQueue = vi.fn(async () => snap());
    let release!: () => void;
    const buildListeners = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise((r) => {
            release = () => r([{ id: "u1", name: "One", dj: false, inWeb: true }]);
          }),
      )
      .mockResolvedValue([{ id: "u1", name: "One", dj: true, inWeb: true }]);

    const hub = new GuildHub({ getQueue }, async () => baseState(), log, { maxPerUser: 6, tickMs: 60_000 }, buildListeners);
    const send = vi.fn();
    hub.subscribe("g", "u1", send);

    for (let i = 0; i < 10; i++) hub.pokeAccess("g");
    await settle();
    expect(buildListeners).toHaveBeenCalledTimes(1);
    release();
    await settle();
    await settle();
    expect(buildListeners).toHaveBeenCalledTimes(2);
    expect(send.mock.calls.filter(([e]) => e === "listeners")).toHaveLength(2);
    expect(getQueue).not.toHaveBeenCalled();
  });

  it("populates state.listeners inside snapshot", async () => {
    const hub = new GuildHub(
      { getQueue: async () => snap() },
      async () => baseState(),
      log,
      { maxPerUser: 6, tickMs: 60_000 },
      async (_g, webIds) => [{ id: "u1", name: "One", dj: false, inWeb: webIds.has("u1") }],
    );
    hub.subscribe("g", "u1", vi.fn());
    const s = await hub.snapshot("g");
    expect(s.listeners).toEqual([{ id: "u1", name: "One", dj: false, inWeb: true }]);
  });
});

describe("HTTP & SSE listeners integration", () => {
  const cleanups: (() => Promise<void>)[] = [];
  afterEach(async () => {
    for (const fn of cleanups.splice(0).reverse()) await fn();
  });

  it("returns state.listeners on GET /api/g/:guildId and broadcasts listeners SSE events on pokeAccess", async () => {
    const ctx = await makeServer();
    ctx.directory.botChannels.set(GUILD, VC_BOT);
    ctx.directory.botHumans.set(GUILD, [USER, STRANGER]);
    ctx.directory.members.get(GUILD)!.add(STRANGER);
    ctx.directory.userChannels.set(`${GUILD}:${USER}`, VC_BOT);
    ctx.settings.setGuild(GUILD, { djEnabled: true, djRoleId: ROLE_DJ });
    ctx.directory.roleIds.set(`${GUILD}:${USER}`, [ROLE_DJ]);

    const hub = new GuildHub(
      ctx.music,
      async () => baseState(),
      log,
      { maxPerUser: 6, tickMs: 60_000 },
      (g, webIds) => resolveListeners(g, ctx.directory, ctx.settings, webIds, "en"),
    );
    const wired = await makeServer({
      directory: ctx.directory,
      music: ctx.music,
      settings: ctx.settings,
      hub,
    });
    cleanups.push(async () => {
      hub.stop();
      await wired.app.close();
      await ctx.app.close();
    });

    const initial = await wired.app.inject({ method: "GET", url: `/api/g/${GUILD}`, headers: { cookie: sessionCookie() } });
    expect(initial.statusCode).toBe(200);
    expect(initial.json().state.listeners).toEqual([
      { id: USER, name: `user-${USER.slice(-2)}`, dj: true, inWeb: false },
      { id: STRANGER, name: `user-${STRANGER.slice(-2)}`, dj: false, inWeb: false },
    ]);

    await wired.app.listen({ port: 0, host: "127.0.0.1" });
    const base = `http://127.0.0.1:${(wired.app.server.address() as AddressInfo).port}`;
    const abort = new AbortController();
    cleanups.push(async () => abort.abort());
    const res = await fetch(`${base}/api/g/${GUILD}/events`, { headers: { cookie: sessionCookie() }, signal: abort.signal });
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    const nextEvent = async (): Promise<{ event: string; data: unknown }> => {
      for (;;) {
        const sep = buffer.indexOf("\n\n");
        if (sep >= 0) {
          const block = buffer.slice(0, sep);
          buffer = buffer.slice(sep + 2);
          const event = /^event: (.*)$/m.exec(block)?.[1];
          const data = /^data: (.*)$/m.exec(block)?.[1];
          if (event && data) return { event, data: JSON.parse(data) };
          continue;
        }
        const { value, done } = await reader.read();
        if (done) throw new Error("ended");
        buffer += decoder.decode(value, { stream: true });
      }
    };

    const first = await nextEvent();
    expect(first.event).toBe("state");
    expect((first.data as { state: WebPlayerState }).state.listeners).toEqual([
      { id: USER, name: `user-${USER.slice(-2)}`, dj: true, inWeb: true },
      { id: STRANGER, name: `user-${STRANGER.slice(-2)}`, dj: false, inWeb: false },
    ]);

    ctx.music.getQueue.mockClear();
    ctx.directory.roleIds.set(`${GUILD}:${STRANGER}`, [ROLE_DJ]);
    hub.pokeAccess(GUILD);

    const events = [await nextEvent(), await nextEvent()];
    expect(events.find((e) => e.event === "listeners")?.data).toEqual({
      listeners: [
        { id: USER, name: `user-${USER.slice(-2)}`, dj: true, inWeb: true },
        { id: STRANGER, name: `user-${STRANGER.slice(-2)}`, dj: true, inWeb: false },
      ],
    });
    expect(ctx.music.getQueue).not.toHaveBeenCalled();
  });

  it("fakeBackend /dev/perms?others=2 returns Dev User, Aiko and Marcus with avatars", async () => {
    const b = await startFakeBackend({ port: 0, publicUrl: "http://localhost:5173", log, voice: "same" });
    cleanups.push(() => b.close());
    await b.app.inject({ method: "GET", url: "/dev/perms?others=2" });
    const list = await resolveListeners(DEV_GUILD, b.directory, b.settings, new Set([DEV_USER.id]), "zh-TW");
    expect(list).toEqual([
      { id: DEV_USER.id, name: DEV_USER.name, avatarUrl: undefined, dj: false, inWeb: true },
      { id: FAKE_AIKO.id, name: FAKE_AIKO.name, avatarUrl: FAKE_AIKO.avatarUrl, dj: false, inWeb: false },
      { id: FAKE_MARCUS.id, name: FAKE_MARCUS.name, avatarUrl: FAKE_MARCUS.avatarUrl, dj: false, inWeb: false },
    ]);
  });
});
