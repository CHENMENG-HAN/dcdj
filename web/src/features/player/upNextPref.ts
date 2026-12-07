const KEY = 'dcdj:up-next-open'

// localStorage can be missing or throw (private windows, blocked site data): every access is guarded.
/** Whether the viewer left the full-screen player's up-next panel open. Collapsed by default: only a stored `true` opens it. */
export function readUpNextOpen(): boolean {
  try {
    return window.localStorage.getItem(KEY) === 'true'
  } catch {
    return false
  }
}

const listeners = new Set<() => void>()
/** The settings page shows this choice, so it needs to hear about a change made elsewhere (the server's copy arriving). */
export const subscribeUpNextOpen = (listener: () => void): (() => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

export function rememberUpNextOpen(open: boolean): void {
  try {
    window.localStorage.setItem(KEY, String(open))
  } catch {
    // not remembered; the next full-screen open starts collapsed
  }
  for (const l of [...listeners]) l()
}
