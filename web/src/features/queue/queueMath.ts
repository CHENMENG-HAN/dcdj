import { msg } from '@/i18n/index.ts'
import { dropToMove, moveItem, stepToMove, type Move } from '@/lib/listMove.ts'
import type { Track } from '@/types.ts'

/**
 * The backend removes by position (1-based within the upcoming queue), and the queue can change
 * between the press and the request (a track finished, someone else removed one). So the UI
 * remembers which track the user meant and looks its position up again right before sending.
 *
 * Returns the 1-based position of the track with `trackId` that is nearest to `pressedIndex`
 * (0-based, where it was when the user pressed), or null when it is no longer queued. Several
 * entries may share an id (the same song queued twice): the nearest one wins, the earlier one on a tie.
 */
export function findRemovePosition(queue: readonly Track[], trackId: string, pressedIndex: number): number | null {
  let best = -1
  for (let i = 0; i < queue.length; i++) {
    if (queue[i]!.id !== trackId) continue
    if (best === -1 || Math.abs(i - pressedIndex) < Math.abs(best - pressedIndex)) best = i
  }
  return best === -1 ? null : best + 1
}

/** Total length of the upcoming tracks. Tracks of unknown length (0) add nothing. */
export function totalDurationMs(queue: readonly Track[]): number {
  return queue.reduce((sum, t) => sum + Math.max(0, t.durationMs), 0)
}

/** Whole minutes for the header ("共 12 分鐘"): rounded, but never 0 for a non-empty total. */
export function totalMinutes(ms: number): number {
  return ms > 0 ? Math.max(1, Math.round(ms / 60_000)) : 0
}

/** Time left in the current track, or null when its length is unknown. */
export function remainingMs(durationMs: number, positionMs: number): number | null {
  return durationMs > 0 ? Math.max(0, durationMs - positionMs) : null
}

/**
 * React key and row id of every row. Built from the track id, so a row keeps its key (and its DOM node,
 * and focus) when the list is reordered or an earlier row is removed. The same song queued twice gets
 * `#1`, `#2`... for its later copies, so keys stay unique.
 */
export function rowKeys(queue: readonly Track[]): string[] {
  const seen = new Map<string, number>()
  return queue.map((t) => {
    const n = seen.get(t.id) ?? 0
    seen.set(t.id, n + 1)
    return n === 0 ? t.id : `${t.id}#${n}`
  })
}

/** Whether two queues list the same tracks in the same order (by id). */
export function sameOrder(a: readonly Track[], b: readonly Track[]): boolean {
  return a.length === b.length && a.every((t, i) => t.id === b[i]!.id)
}

/** What an incoming server queue means for a locally reordered list (see QueueList). */
export type Incoming = { kind: 'unchanged' } | { kind: 'echo'; rest: readonly (readonly Track[])[] } | { kind: 'foreign' }

/**
 * A reorder is shown at once and only settles when the server's own queue arrives. `base` is the
 * server queue the first local move started from; `steps` are the orders the local moves expect the
 * server to report, oldest first (several moves can be in flight). An incoming queue is
 * - `unchanged` when it is still `base` (a position tick, a volume change: nothing happened to the queue),
 * - an `echo` when it is one of the steps: the server applied our move(s), `rest` are the steps still to come,
 * - `foreign` otherwise (someone else changed the queue, a track ended): the server wins.
 */
export function classifyIncoming(base: readonly Track[], steps: readonly (readonly Track[])[], incoming: readonly Track[]): Incoming {
  if (sameOrder(incoming, base)) return { kind: 'unchanged' }
  const at = steps.findIndex((step) => sameOrder(step, incoming))
  return at >= 0 ? { kind: 'echo', rest: steps.slice(at + 1) } : { kind: 'foreign' }
}

// The reorder arithmetic is shared with the playlist page (lib/listMove).
export { dropToMove, moveItem, stepToMove, type Move }

/** "接下來 N 首 · 共 M 分鐘", or null when nothing is queued. Shown under the page title. */
export function queueMeta(queue: readonly Track[]): string | null {
  return queue.length > 0 ? msg.queue.meta(queue.length, totalMinutes(totalDurationMs(queue))) : null
}
