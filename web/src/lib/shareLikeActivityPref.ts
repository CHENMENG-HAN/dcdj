const KEY = 'dcdj:share-like-activity'
const DEFAULT = true

let memory: boolean | null = null
const listeners = new Set<() => void>()

/** Whether liking the current track shares a room activity note (defaults to true; storage errors fall back to memory). */
export function readShareLikeActivity(): boolean {
  try {
    const raw = window.localStorage.getItem(KEY)
    if (raw === 'false') return false
    if (raw === 'true') return true
    return memory ?? DEFAULT
  } catch {
    return memory ?? DEFAULT
  }
}

export function subscribeShareLikeActivity(listener: () => void): () => void {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

export function rememberShareLikeActivity(enabled: boolean): void {
  memory = enabled
  try {
    window.localStorage.setItem(KEY, String(enabled))
  } catch {
    // not remembered across visits; memory still keeps the current choice
  }
  for (const l of [...listeners]) l()
}

export function resetShareLikeActivityStore(): void {
  memory = null
  try {
    window.localStorage.removeItem(KEY)
  } catch {
    // ignore
  }
  for (const l of [...listeners]) l()
}
