import { trackKey } from '@/lib/trackKey.ts'
import type { Track } from '@/types.ts'

export { trackKey }

/** Keys of everything playing or waiting, for the "already queued" badge. */
export function queuedKeys(current: Track | null, queue: readonly Track[]): ReadonlySet<string> {
  const keys = new Set<string>()
  if (current) keys.add(trackKey(current.url))
  for (const t of queue) keys.add(trackKey(t.url))
  return keys
}

export function isQueued(keys: ReadonlySet<string>, url: string): boolean {
  return keys.has(trackKey(url))
}
