import type { Lyrics } from '@/api/client.ts'

/**
 * How far ahead of the reported position a line lights up. Discord's voice path adds a delay between what the bot
 * plays and what the viewer hears, so a little lead makes the line change land on the singing. Tune it on a real
 * server (docs/features/lyrics.md).
 */
export const LEAD_MS = 300
/** After the viewer scrolls by hand, auto-follow waits this long. */
export const FOLLOW_PAUSE_MS = 3000

export type LyricLine = NonNullable<Lyrics['lines']>[number]

/**
 * The active line: the one before the first line that starts after position + LEAD_MS. -1 before the first line.
 * `lines` is sorted by time (the bot guarantees it).
 */
export function activeLineIndex(lines: readonly LyricLine[], positionMs: number): number {
  const at = positionMs + LEAD_MS
  let lo = 0
  let hi = lines.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (lines[mid]!.timeMs > at) hi = mid
    else lo = mid + 1
  }
  return lo - 1
}
