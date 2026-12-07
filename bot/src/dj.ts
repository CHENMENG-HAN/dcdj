import { PermissionFlagsBits, type GuildMember } from "discord.js";
import { isBotRequester } from "./messages.js";
import type { GuildSettings } from "./settings.js";

/** Everything the DJ rule depends on, gathered per request (Discord command, button or web call). */
export interface DjFacts {
  djEnabled: boolean;
  djRoleId: string | null;
  hasRole: boolean;
  manageGuild: boolean;
  /** The member is the only non-bot member in the bot's voice channel. */
  aloneWithBot: boolean;
}

/** The DJ restriction only applies when it is switched on AND a role is chosen. */
export const djRestricted = (s: Pick<GuildSettings, "djEnabled" | "djRoleId">): boolean => s.djEnabled && !!s.djRoleId;

/** A DJ may do everything; with the restriction off everybody counts as one. */
export function isDj(f: DjFacts): boolean {
  if (!djRestricted(f)) return true;
  return f.hasRole || f.manageGuild || f.aloneWithBot;
}

/** Tracks a non-DJ may skip, remove, move or jump: their own, and the ones autoplay or the radio added. */
export const ownsTrack = (userId: string, requestedBy: string): boolean => requestedBy === userId || isBotRequester(requestedBy);

/** Facts for a Discord member (slash commands and buttons) from the bot's own caches. */
export function djFactsFromMember(s: Pick<GuildSettings, "djEnabled" | "djRoleId">, member: GuildMember, botChannelId: string | null): DjFacts {
  const channel = member.voice.channel;
  const humans = channel ? [...channel.members.values()].filter((m) => !m.user.bot).length : 0;
  return {
    djEnabled: s.djEnabled,
    djRoleId: s.djRoleId,
    hasRole: s.djRoleId ? member.roles.cache.has(s.djRoleId) : false,
    manageGuild: member.permissions.has(PermissionFlagsBits.ManageGuild),
    aloneWithBot: !!botChannelId && member.voice.channelId === botChannelId && humans === 1,
  };
}

/** What the web layer can look up about a member. */
export interface DjDirectory {
  member(guildId: string, userId: string): Promise<{ roleIds?: string[]; manageGuild?: boolean } | null>;
  userChannelId(guildId: string, userId: string): string | null;
  botChannelId(guildId: string): string | null;
  /** Ids of the non-bot members in the bot's voice channel (empty when the bot is not in one). */
  botChannelHumans(guildId: string): string[];
}

export async function djFactsFromDirectory(s: Pick<GuildSettings, "djEnabled" | "djRoleId">, dir: DjDirectory, guildId: string, userId: string): Promise<DjFacts> {
  const base = { djEnabled: s.djEnabled, djRoleId: s.djRoleId };
  if (!djRestricted(s)) return { ...base, hasRole: false, manageGuild: false, aloneWithBot: false };
  const member = await dir.member(guildId, userId).catch(() => null);
  const botChannel = dir.botChannelId(guildId);
  const humans = botChannel ? dir.botChannelHumans(guildId) : [];
  return {
    ...base,
    hasRole: !!s.djRoleId && !!member?.roleIds?.includes(s.djRoleId),
    manageGuild: !!member?.manageGuild,
    aloneWithBot: !!botChannel && dir.userChannelId(guildId, userId) === botChannel && humans.length === 1 && humans[0] === userId,
  };
}
