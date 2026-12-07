import { djRestricted, isDj } from "../dj.js";
import { messages, type Locale } from "../messages.js";
import type { Settings } from "../settings.js";
import type { GuildDirectory } from "./directory.js";
import type { WebListener } from "./types.js";

/**
 * Resolve the current listeners in the bot's voice channel for a guild.
 * Uses the directory's cached member lookups (no privileged intents) and matches `bot/src/dj.ts` rules.
 */
export async function resolveListeners(
  guildId: string,
  directory: Pick<GuildDirectory, "botChannelHumans" | "member">,
  settings: Pick<Settings, "getGuild">,
  webUserIds: ReadonlySet<string>,
  locale: Locale,
): Promise<WebListener[]> {
  const uniqueIds = [...new Set(directory.botChannelHumans(guildId))];
  if (uniqueIds.length === 0) return [];

  const gs = settings.getGuild(guildId);
  const restricted = djRestricted(gs);
  const fallbackName = messages(locale).unknownUser;

  const listeners = await Promise.all(
    uniqueIds.map(async (id): Promise<WebListener> => {
      const member = await directory.member(guildId, id).catch(() => null);
      const dj =
        restricted &&
        isDj({
          djEnabled: gs.djEnabled,
          djRoleId: gs.djRoleId,
          hasRole: !!gs.djRoleId && !!member?.roleIds?.includes(gs.djRoleId),
          manageGuild: !!member?.manageGuild,
          aloneWithBot: uniqueIds.length === 1 && uniqueIds[0] === id,
        });
      return {
        id,
        name: member?.name ?? fallbackName,
        avatarUrl: member?.avatarUrl,
        dj,
        inWeb: webUserIds.has(id),
      };
    }),
  );

  listeners.sort((a, b) => {
    if (a.dj !== b.dj) return a.dj ? -1 : 1;
    if (a.inWeb !== b.inWeb) return a.inWeb ? -1 : 1;
    const byName = a.name.localeCompare(b.name, locale);
    if (byName !== 0) return byName;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });

  return listeners;
}
