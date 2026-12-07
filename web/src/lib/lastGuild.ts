import type { Guild } from '@/types.ts'

const KEY = 'dcdj:last-guild'

// localStorage can be missing or throw (private windows, blocked site data): every access is guarded.
export function readLastGuild(): string | null {
  try {
    return window.localStorage.getItem(KEY)
  } catch {
    return null
  }
}

export function rememberGuild(guildId: string): void {
  try {
    window.localStorage.setItem(KEY, guildId)
  } catch {
    // not remembered; the picker will simply show next time
  }
}

export function forgetLastGuild(): void {
  try {
    window.localStorage.removeItem(KEY)
  } catch {
    // nothing to forget
  }
}

/** The guild to open straight away after login, or null when the picker should be shown. */
export function entryGuild(guilds: readonly Guild[], last: string | null): string | null {
  return last && guilds.some((g) => g.id === last) ? last : null
}
