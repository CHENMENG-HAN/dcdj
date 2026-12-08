import type { Scheme } from '@/lib/color.ts'

/** The viewer's choice: follow the operating system, or force one mode (DESIGN.md "Design tokens"). */
export type ThemePreference = 'system' | 'light' | 'dark'

export const THEME_KEY = 'dcdj:theme'
export const THEME_PREFERENCES: readonly ThemePreference[] = ['system', 'light', 'dark']
const LIGHT_QUERY = '(prefers-color-scheme: light)'

/** Anything that is not a known preference (a stale or hand-edited value) means "system". */
export function parsePreference(value: unknown): ThemePreference {
  return value === 'light' || value === 'dark' ? value : 'system'
}

/** The scheme actually shown: an explicit choice wins, otherwise the system's. */
export function effectiveScheme(preference: ThemePreference, systemIsLight: boolean): Scheme {
  if (preference === 'system') return systemIsLight ? 'light' : 'dark'
  return preference
}

// localStorage can be missing or throw (private windows, blocked site data): every access is guarded.
export function readPreference(): ThemePreference {
  try {
    return parsePreference(window.localStorage.getItem(THEME_KEY))
  } catch {
    return 'system'
  }
}

export function writePreference(preference: ThemePreference): void {
  try {
    if (preference === 'system') window.localStorage.removeItem(THEME_KEY)
    else window.localStorage.setItem(THEME_KEY, preference)
  } catch {
    // not remembered across visits; it still applies for this one
  }
}

/** Reflect the preference on <html>: `data-theme` forces a mode, no attribute follows the system. */
export function applyPreference(preference: ThemePreference, root: HTMLElement = document.documentElement): void {
  if (preference === 'system') root.removeAttribute('data-theme')
  else root.setAttribute('data-theme', preference)
}

export function systemIsLight(): boolean {
  try {
    return window.matchMedia(LIGHT_QUERY).matches
  } catch {
    return false
  }
}

/**
 * Subscribe to changes of the operating system's scheme.
 * Returns the unsubscribe function.
 */
export function watchSystemScheme(onChange: () => void): () => void {
  const mql = window.matchMedia(LIGHT_QUERY)
  mql.addEventListener('change', onChange)
  return () => mql.removeEventListener('change', onChange)
}

type Listener = () => void

/**
 * The preference as an external store (for useSyncExternalStore). The value lives in memory as well
 * as in localStorage, so choosing a mode still works when storage is unavailable. Other tabs'
 * changes arrive through the `storage` event.
 */
export const themeStore = {
  value: undefined as ThemePreference | undefined,
  listeners: new Set<Listener>(),

  get(): ThemePreference {
    return (this.value ??= readPreference())
  },

  set(preference: ThemePreference): void {
    this.value = preference
    writePreference(preference)
    applyPreference(preference)
    this.emit()
  },

  /** Re-read storage (another tab changed it) and apply. */
  reload(): void {
    this.value = readPreference()
    applyPreference(this.value)
    this.emit()
  },

  emit(): void {
    for (const l of [...this.listeners]) l()
  },

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener)
    const onStorage = (e: StorageEvent) => {
      if (e.key === THEME_KEY || e.key === null) this.reload()
    }
    window.addEventListener('storage', onStorage)
    return () => {
      this.listeners.delete(listener)
      window.removeEventListener('storage', onStorage)
    }
  },
}
