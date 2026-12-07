import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GUILD, makeServer, sessionCookie, STRANGER, USER, VC_BOT, VC_OTHER } from "./testkit.js";

type Ctx = Awaited<ReturnType<typeof makeServer>>;
const open: AbortController[] = [];
const servers: Ctx[] = [];

afterEach(async () => {
  open.splice(0).forEach((c) => c.abort());
  for (const s of servers.splice(0)) {
    s.hub.stop();
    await s.app.close();
  }
});

async function start(over: Parameters<typeof makeServer>[0] = {}) {
  const ctx = await makeServer(over);
  servers.push(ctx);
  await ctx.app.listen({ port: 0, host: "127.0.0.1" });
  const base = `http://127.0.0.1:${(ctx.app.server.address() as AddressInfo).port}`;
  return { ctx, base };
}

/** Opens a stream and returns a reader that yields parsed SSE events. */
async function connect(base: string, cookie = sessionCookie()) {
  const abort = new AbortController();
  open.push(abort);
  const res = await fetch(`${base}/api/g/${GUILD}/events`, { headers: { cookie }, signal: abort.signal });
  const reader = res.body?.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  async function next(): Promise<{ event: string; data: unknown }> {
    for (;;) {
      const sep = buffer.indexOf("\n\n");
      if (sep >= 0) {
        const block = buffer.slice(0, sep);
        buffer = buffer.slice(sep + 2);
        const event = /^event: (.*)$/m.exec(block)?.[1];
        const data = /^data: (.*)$/m.exec(block)?.[1];
        if (event && data) return { event, data: JSON.parse(data) };
        continue; // comment / retry lines
      }
      const { value, done } = await reader!.read();
      if (done) throw new Error("stream ended");
      buffer += decoder.decode(value, { stream: true });
    }
  }
  return { res, next, abort };
}

describe("live stream authorization", () => {
  it("rejects anonymous viewers", async () => {
    const { base } = await start();
    const res = await fetch(`${base}/api/g/${GUILD}/events`);
    expect(res.status).toBe(401);
  });

  it("answers non-members like an unknown guild", async () => {
    const { base } = await start();
    const res = await fetch(`${base}/api/g/${GUILD}/events`, { headers: { cookie: sessionCookie({ uid: STRANGER }) } });
    expect(res.status).toBe(404);
  });
});

describe("live stream", () => {
  it("sends the current state first, with SSE headers", async () => {
    const { base } = await start();
    const { res, next } = await connect(base);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    expect(res.headers.get("cache-control")).toContain("no-cache");
    const first = await next();
    expect(first.event).toBe("state");
    expect(first.data).toMatchObject({ block: "join-voice", state: { current: null, volume: 100 } });
  });

  it("pushes updates when the music server reports a change", async () => {
    const { ctx, base } = await start();
    const { next } = await connect(base);
    await next(); // initial state
    ctx.hub.onMusicEvent({ seq: 1, guildId: GUILD });
    const update = await next();
    expect(update.event).toBe("state");
  });

  it("computes the block reason for each viewer separately, on every state push", async () => {
    const { ctx, base } = await start();
    ctx.directory.members.get(GUILD)!.add(STRANGER);
    ctx.directory.userChannels.set(`${GUILD}:${USER}`, VC_BOT);
    ctx.directory.botChannels.set(GUILD, VC_BOT); // USER is with the bot, STRANGER is not in voice

    const controller = await connect(base, sessionCookie({ uid: USER }));
    const listener = await connect(base, sessionCookie({ uid: STRANGER }));
    expect((await controller.next()).data).toMatchObject({ block: null });
    expect((await listener.next()).data).toMatchObject({ block: "join-voice" });

    ctx.hub.onMusicEvent({ seq: 1, guildId: GUILD });
    // The hub broadcasts one message; each stream adds its own viewer's permissions.
    expect((await controller.next()).data).toMatchObject({ block: null });
    expect((await listener.next()).data).toMatchObject({ block: "join-voice" });
  });

  it("pushes an access update when a viewer's voice state changes, without any music event", async () => {
    const { ctx, base } = await start();
    ctx.directory.botChannels.set(GUILD, VC_BOT);
    const c = await connect(base);
    expect((await c.next()).data).toMatchObject({ block: "join-voice" });

    ctx.directory.userChannels.set(`${GUILD}:${USER}`, VC_BOT); // the user joins the bot's channel
    ctx.hub.pokeAccess(GUILD);
    const update = await c.next();
    expect(update).toEqual({ event: "access", data: { block: null, dj: true } });

    ctx.directory.userChannels.set(`${GUILD}:${USER}`, VC_OTHER); // ...then wanders off
    ctx.hub.pokeAccess(GUILD);
    expect((await c.next()).data).toEqual({ block: "other-channel", dj: true });
  });

  it("tells a viewer who left the server and ends their stream", async () => {
    const { ctx, base } = await start();
    const c = await connect(base);
    await c.next();
    ctx.directory.members.get(GUILD)!.delete(USER);
    ctx.hub.pokeAccess(GUILD);
    expect(await c.next()).toEqual({ event: "notice", data: { kind: "revoked" } });
    await expect.poll(() => ctx.hub.streamsFor(USER), { timeout: 2000 }).toBe(0);
    await expect(c.next()).rejects.toThrow(); // the stream is closed
  });

  it("at the limit, replaces the oldest stream: it gets a final notice and ends, the new one is accepted", async () => {
    const { ctx, base } = await start({ hubOptions: { maxPerUser: 3, tickMs: 60_000 } });
    const streams = [];
    for (let i = 0; i < 3; i++) {
      const c = await connect(base);
      await c.next();
      streams.push(c);
    }
    expect(ctx.hub.streamsFor(USER)).toBe(3);
    const fourth = await connect(base);
    expect(fourth.res.status).toBe(200);
    expect((await fourth.next()).event).toBe("state");
    expect(await streams[0]!.next()).toEqual({ event: "notice", data: { kind: "replaced" } });
    await expect(streams[0]!.next()).rejects.toThrow(); // ended
    expect(ctx.hub.streamsFor(USER)).toBe(3);
    // the evicted stream's disconnect must not free another slot
    streams[0]!.abort.abort();
    await new Promise((r) => setTimeout(r, 50));
    expect(ctx.hub.streamsFor(USER)).toBe(3);
  });

  it("clears the heartbeat when a stream is evicted", async () => {
    const clear = vi.spyOn(globalThis, "clearInterval");
    try {
      const { ctx, base } = await start({ hubOptions: { maxPerUser: 1, tickMs: 60_000 } });
      const first = await connect(base);
      await first.next();
      const before = clear.mock.calls.length;
      const second = await connect(base);
      await second.next();
      await first.next(); // the replaced notice
      await expect.poll(() => clear.mock.calls.length, { timeout: 2000 }).toBeGreaterThan(before);
      expect(ctx.hub.streamsFor(USER)).toBe(1);
    } finally {
      clear.mockRestore();
    }
  });

  it("frees the slot when the client disconnects", async () => {
    const { ctx, base } = await start();
    const c = await connect(base);
    await c.next();
    expect(ctx.hub.streamsFor(USER)).toBe(1);
    c.abort.abort();
    await expect.poll(() => ctx.hub.streamsFor(USER), { timeout: 2000 }).toBe(0);
  });
});
