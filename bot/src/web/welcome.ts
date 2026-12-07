import type { Guild, TextChannel } from "discord.js";
import { ChannelType, PermissionFlagsBits } from "discord.js";
import type { Logger } from "pino";
import { messages, resolveLocale } from "../messages.js";

/** A guild counts as "just joined" for this long after the bot was added. */
export const JUST_JOINED_MS = 60_000;

/** Minimal view of a text channel, so the picking rule can be tested without discord.js objects. */
export interface ChannelCandidate {
  id: string;
  isSystemChannel: boolean;
  canSend: boolean;
  position: number;
}

/** Prefer the guild's system channel, otherwise the first channel (by position) the bot can post in. */
export function pickChannel(candidates: ChannelCandidate[]): string | null {
  const usable = candidates.filter((c) => c.canSend);
  return (usable.find((c) => c.isSystemChannel) ?? [...usable].sort((a, b) => a.position - b.position)[0])?.id ?? null;
}

export function isJustJoined(joinedTimestamp: number, now = Date.now()): boolean {
  return now - joinedTimestamp >= 0 && now - joinedTimestamp < JUST_JOINED_MS;
}

export function consoleUrl(publicUrl: string, guildId: string): string {
  return `${publicUrl}/g/${guildId}`;
}

/** Post the console link when the bot is added to a server (not on every restart). */
export async function announceConsole(guild: Guild, publicUrl: string, log: Logger): Promise<void> {
  const me = guild.members.me;
  if (!me) return;
  const candidates: ChannelCandidate[] = [...guild.channels.cache.values()]
    .filter((c): c is TextChannel => c.type === ChannelType.GuildText)
    .map((c) => ({
      id: c.id,
      isSystemChannel: c.id === guild.systemChannelId,
      canSend: c.permissionsFor(me).has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages]),
      position: c.position,
    }));
  const id = pickChannel(candidates);
  if (!id) {
    log.info({ guildId: guild.id }, "no channel to announce the web console in");
    return;
  }
  const channel = guild.channels.cache.get(id);
  if (channel?.type === ChannelType.GuildText) {
    await channel.send(messages(resolveLocale(guild.preferredLocale)).webWelcome(consoleUrl(publicUrl, guild.id))).catch((err: unknown) => log.warn({ err, guildId: guild.id }, "could not post the welcome message"));
  }
}
