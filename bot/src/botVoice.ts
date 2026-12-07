/** What the bot reads of a discord.js Guild to find out where it sits in voice. */
export interface VoiceCacheGuild {
  id?: string;
  client?: { user?: { id: string } | null };
  voiceStates?: { cache: { get(userId: string): { channelId: string | null } | undefined } };
  members: { me: { voice: { channelId: string | null } } | null };
}

/**
 * The voice channel Discord's cache puts the bot in. Reads the guild's voice-state cache by the
 * bot's user id first: `guild.members.me` is null whenever the bot's own GuildMember is not cached
 * (only the Guilds and GuildVoiceStates intents are used), which would hide a voice state that is
 * there. `members.me.voice` stays as the second source.
 */
export function cachedBotChannel(guild: VoiceCacheGuild): string | null {
  const botId = guild.client?.user?.id;
  const fromStates = botId ? guild.voiceStates?.cache.get(botId)?.channelId : undefined;
  return fromStates ?? guild.members.me?.voice.channelId ?? null;
}

/**
 * The one answer to "which voice channel is the bot in for this guild": Discord's cache, else the
 * channel the bot itself joined and handed to the music server (`VoiceHandoff.joinedChannel`).
 * Every control path (slash commands, buttons, DJ facts, play flow, web access) goes through this
 * so they cannot disagree.
 */
export function botVoiceChannel(guild: VoiceCacheGuild, joined: string | null | undefined): string | null {
  return cachedBotChannel(guild) ?? joined ?? null;
}
