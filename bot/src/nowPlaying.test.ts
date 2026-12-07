import type { Client } from "discord.js";
import { pino } from "pino";
import { describe, expect, it, vi } from "vitest";
import { NowPlaying } from "./nowPlaying.js";

const log = pino({ level: "silent" });

describe("NowPlaying.onEvent", () => {
  it("ignores queue changes, so enqueueing never edits the Discord message", async () => {
    const touched = vi.fn();
    // Any property access on the client means NowPlaying tried to talk to Discord.
    const client = new Proxy({}, { get: (_t, prop) => (touched(String(prop)), undefined) }) as unknown as Client;
    const np = new NowPlaying(client, log);
    np.setChannel("g", "c");

    await np.onEvent({ seq: 1, guildId: "g", queueChanged: {} });

    expect(touched).not.toHaveBeenCalled();
  });
});
