import { describe, expect, it } from "vitest";
import { decideAccess } from "./permissions.js";

describe("decideAccess", () => {
  it("gives non-members nothing", () => {
    expect(decideAccess({ isMember: false, userChannelId: "1", botChannelId: "1" })).toEqual({ view: false });
  });

  it("lets a member view but not control while not in a voice channel", () => {
    expect(decideAccess({ isMember: true, userChannelId: null, botChannelId: "1" })).toEqual({ view: true, block: "join-voice" });
    expect(decideAccess({ isMember: true, userChannelId: null, botChannelId: null })).toEqual({ view: true, block: "join-voice" });
  });

  it("blocks a member who is in a different channel than the bot", () => {
    expect(decideAccess({ isMember: true, userChannelId: "2", botChannelId: "1" })).toEqual({ view: true, block: "other-channel" });
  });

  it("allows control from the same channel", () => {
    expect(decideAccess({ isMember: true, userChannelId: "1", botChannelId: "1" })).toEqual({ view: true, block: null });
  });

  it("allows a member in voice to start playback when the bot is idle", () => {
    expect(decideAccess({ isMember: true, userChannelId: "7", botChannelId: null })).toEqual({ view: true, block: null });
  });
});
