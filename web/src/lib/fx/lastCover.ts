import { useSyncExternalStore } from 'react'

/**
 * The cover of the track that was playing last, kept in memory only so the settings previews (a page of their own,
 * outside any server's console) can show the viewer's real music. Set by the server console while a track plays.
 */
let last: string | undefined
const listeners = new Set<() => void>()

export function rememberLastCover(src: string | undefined): void {
  if (!src || src === last) return
  last = src
  for (const l of [...listeners]) l()
}

export function useLastCover(): string | undefined {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    () => last,
    () => undefined,
  )
}

/** Test seam. */
export function clearLastCover(): void {
  last = undefined
}
