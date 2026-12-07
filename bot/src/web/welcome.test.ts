import { describe, expect, it } from "vitest";
import { consoleUrl, isJustJoined, JUST_JOINED_MS, pickChannel, type ChannelCandidate } from "./welcome.js";

const ch = (id: string, over: Partial<ChannelCandidate> = {}): ChannelCandidate => ({ id, isSystemChannel: false, canSend: true, position: 0, ...over });

describe("pickChannel", () => {
  it("prefers the system channel when the bot can post there", () => {
    expect(pickChannel([ch("a", { position: 0 }), ch("sys", { isSystemChannel: true, position: 5 })])).toBe("sys");
  });

  it("skips channels the bot cannot post in, even the system channel", () => {
    expect(pickChannel([ch("sys", { isSystemChannel: true, canSend: false }), ch("b", { position: 2 }), ch("a", { position: 1 })])).toBe("a");
  });

  it("falls back to the first usable channel by position", () => {
    expect(pickChannel([ch("late", { position: 9 }), ch("early", { position: 1 })])).toBe("early");
  });

  it("returns null when there is nowhere to post", () => {
    expect(pickChannel([])).toBeNull();
    expect(pickChannel([ch("a", { canSend: false })])).toBeNull();
  });
});

describe("isJustJoined", () => {
  it("is true only shortly after joining, so restarts do not re-announce", () => {
    const now = 1_000_000;
    expect(isJustJoined(now - 5_000, now)).toBe(true);
    expect(isJustJoined(now - JUST_JOINED_MS, now)).toBe(false);
    expect(isJustJoined(now - 86_400_000, now)).toBe(false);
    expect(isJustJoined(now + 5_000, now)).toBe(false); // clock skew
  });
});

describe("consoleUrl", () => {
  it("points at the guild's page", () => {
    expect(consoleUrl("https://dcdj.example.com", "123")).toBe("https://dcdj.example.com/g/123");
  });
});
