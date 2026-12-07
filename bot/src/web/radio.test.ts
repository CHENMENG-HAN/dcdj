import { describe, expect, it, vi } from "vitest";
import { messages } from "../messages.js";
import type { QueueSnapshot } from "../musicClient.js";
import { toWebState } from "./adapter.js";
import type { StartOutcome } from "../radio/radio.js";
import type { WebRadioStation } from "./types.js";
import { GUILD, makeServer, POST_HEADERS, ROLE_DJ, sessionCookie, STRANGER, USER, VC_BOT } from "./testkit.js";

const API = `/api/g/${GUILD}/radio`;
const station: WebRadioStation = { id: "lofi", name: { en: "Lo-fi", "zh-TW": "Lo-fi" }, colors: ["#000000", "#ffffff"], icon: "Coffee", available: true };

async function setup(outcome: StartOutcome = { ok: true }) {
  const radio = {
    stations: vi.fn(() => [station]),
    start: vi.fn(async (..._args: unknown[]) => outcome),
    turnOff: vi.fn(async (_guildId: string) => undefined),
    station: vi.fn((_id: string) => undefined),
  };
  const ctx = await makeServer({ radio });
  ctx.directory.userChannels.set(`${GUILD}:${USER}`, VC_BOT);
  ctx.directory.botChannels.set(GUILD, VC_BOT);
  ctx.directory.botHumans.set(GUILD, [USER, STRANGER]);
  return { ...ctx, radio };
}

const put = (ctx: Awaited<ReturnType<typeof setup>>, payload: unknown, extra: Record<string, string> = {}) =>
  ctx.app.inject({ method: "PUT", url: API, headers: { ...POST_HEADERS(), ...extra }, payload: JSON.stringify(payload) });

describe("radio endpoints", () => {
  it("lists the stations to signed-in users only", async () => {
    const ctx = await setup();
    expect((await ctx.app.inject({ method: "GET", url: "/api/radio/stations" })).statusCode).toBe(401);
    const res = await ctx.app.inject({ method: "GET", url: "/api/radio/stations", headers: { cookie: sessionCookie() } });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ stations: [station] });
  });

  it("starts a station for a member in the bot's voice channel", async () => {
    const ctx = await setup();
    const res = await put(ctx, { stationId: "lofi" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ stationId: "lofi" });
    expect(ctx.radio.start).toHaveBeenCalledWith(GUILD, "lofi", { userId: USER, userChannelId: VC_BOT, botChannelId: VC_BOT });
  });

  it.each([
    [{ ok: false, reason: "unknown" } as const, 404, "radio_unknown"],
    [{ ok: false, reason: "unavailable" } as const, 409, "radio_unavailable"],
    [{ ok: false, reason: "join-failed" } as const, 503, "join_failed"],
  ])("maps %o to %i", async (outcome, code, error) => {
    const ctx = await setup(outcome);
    const res = await put(ctx, { stationId: "lofi" });
    expect(res.statusCode).toBe(code);
    expect(res.json().error).toBe(error);
  });

  it("validates the body strictly", async () => {
    const ctx = await setup();
    for (const body of [{}, { stationId: "Lo Fi" }, { stationId: "lofi", extra: 1 }, { stationId: 3 }]) {
      expect((await put(ctx, body)).statusCode, JSON.stringify(body)).toBe(400);
    }
    expect(ctx.radio.start).not.toHaveBeenCalled();
  });

  it("needs the caller in a voice channel", async () => {
    const ctx = await setup();
    ctx.directory.userChannels.delete(`${GUILD}:${USER}`);
    ctx.directory.botChannels.delete(GUILD);
    const res = await put(ctx, { stationId: "lofi" });
    expect(res.statusCode).toBe(403);
    expect(ctx.radio.start).not.toHaveBeenCalled();
  });

  it("is DJ-only while DJ mode restricts, for starting and stopping", async () => {
    const ctx = await setup();
    ctx.settings.setGuild(GUILD, { djEnabled: true, djRoleId: ROLE_DJ });
    const res = await put(ctx, { stationId: "lofi" }, { "accept-language": "zh-TW" });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual({ error: "dj_required", message: messages("zh-TW").djRequired });
    expect((await ctx.app.inject({ method: "DELETE", url: API, headers: { cookie: sessionCookie(), origin: POST_HEADERS().origin } })).statusCode).toBe(403);
    expect(ctx.radio.start).not.toHaveBeenCalled();
    expect(ctx.radio.turnOff).not.toHaveBeenCalled();
  });

  it("turns the radio off", async () => {
    const ctx = await setup();
    const res = await ctx.app.inject({ method: "DELETE", url: API, headers: { cookie: sessionCookie(), origin: POST_HEADERS().origin } });
    expect(res.statusCode).toBe(204);
    expect(ctx.radio.turnOff).toHaveBeenCalledWith(GUILD);
  });

  it("refuses cross-site requests", async () => {
    const ctx = await setup();
    const res = await put(ctx, { stationId: "lofi" }, { origin: "https://evil.example" });
    expect(res.statusCode).toBe(403);
    expect(ctx.radio.start).not.toHaveBeenCalled();
  });
});

describe("radio in the player state", () => {
  const dir = { member: async (_g: string, id: string) => ({ id, name: id }) };
  const snap: QueueSnapshot = {
    current: { id: "1", title: "T", url: "https://y/1", durationMs: 1, requestedBy: "radio:jazz", thumbnailUrl: "", channel: "Blue Note" },
    upcoming: [{ id: "2", title: "Old", url: "https://y/2", durationMs: 1, requestedBy: "radio", thumbnailUrl: "" }],
    paused: false,
    positionMs: 0,
    loopMode: "LOOP_OFF",
    volume: 100,
  };

  it("names radio tracks after their station in the viewer's language, says which station plays, and passes the channel on", async () => {
    const names = (id: string) => (id === "jazz" ? { en: "Chill & Jazz", "zh-TW": "Chill／爵士" } : undefined);
    const zh = await toWebState(GUILD, snap, dir, "zh-TW", null, false, [], "jazz", names);
    expect(zh.radio).toEqual({ stationId: "jazz" });
    expect(zh.current?.requestedBy).toEqual({ id: "radio:jazz", name: "Chill／爵士" });
    expect(zh.current?.channel).toBe("Blue Note");
    expect(zh.queue[0]?.requestedBy).toEqual({ id: "radio", name: "電台" }); // an entry from before stations were named
    const off = await toWebState(GUILD, snap, dir, "en");
    expect(off.radio).toBeNull();
    expect(off.current?.requestedBy).toEqual({ id: "radio:jazz", name: "Radio" }); // no names given
  });
});
