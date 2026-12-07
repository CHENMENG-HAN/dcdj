import { describe, expect, it } from "vitest";
import { botVoiceChannel, cachedBotChannel, type VoiceCacheGuild } from "./botVoice.js";

const BOT = "100";
const guild = (over: Partial<VoiceCacheGuild> = {}): VoiceCacheGuild => ({
  id: "1",
  client: { user: { id: BOT } },
  voiceStates: { cache: new Map<string, { channelId: string | null }>() },
  members: { me: null },
  ...over,
});

describe("botVoiceChannel", () => {
  it("regression: finds the voice state even when the bot's own GuildMember is not cached", () => {
    // Only the Guilds + GuildVoiceStates intents: `guild.members.me` is null until a member payload
    // happens to be cached, while the voice-state cache already knows where the bot is.
    const g = guild({ voiceStates: { cache: new Map([[BOT, { channelId: "vc1" }]]) }, members: { me: null } });
    expect(cachedBotChannel(g)).toBe("vc1");
  });

  it("falls back to members.me.voice, then to the channel the bot joined itself", () => {
    expect(cachedBotChannel(guild({ members: { me: { voice: { channelId: "vc2" } } } }))).toBe("vc2");
    expect(botVoiceChannel(guild(), "vc3")).toBe("vc3");
  });

  it("prefers Discord's cache over the fallback", () => {
    expect(botVoiceChannel(guild({ members: { me: { voice: { channelId: "vc2" } } } }), "vc3")).toBe("vc2");
  });

  it("is null when nothing knows", () => {
    expect(botVoiceChannel(guild(), null)).toBeNull();
    const none = guild({ voiceStates: { cache: new Map([[BOT, { channelId: null }]]) }, members: { me: { voice: { channelId: null } } } });
    expect(botVoiceChannel(none, undefined)).toBeNull();
  });
});
