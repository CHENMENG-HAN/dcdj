import { msg } from '@/i18n/index.ts'
import type { Guild } from '@/types.ts'

/** "Shared to: A, B, C and 2 more": the first three servers by name (those the viewer's list does not know count towards the total). */
export function sharedLine(ids: readonly string[], guilds: readonly Guild[]): string {
  const names = ids.flatMap((id) => guilds.find((g) => g.id === id)?.name ?? []).slice(0, 3)
  return msg.playlists.sharedTo(names, ids.length)
}
