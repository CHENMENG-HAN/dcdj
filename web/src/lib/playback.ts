import type { LoopMode } from '@/types.ts'

/**
 * The server pushes the playback position only when something changes (plus a small correction
 * every 15 s). Between pushes the UI advances the clock itself, so the progress bar moves
 * smoothly without any traffic.
 *
 * `receivedAt` is the browser's own clock at the moment the position arrived; using it (instead
 * of the server's timestamp) keeps this correct even when the two clocks disagree.
 */
export interface PositionAnchor {
  positionMs: number
  paused: boolean
  /** 0 = unknown length (never clamps). */
  durationMs: number
  /** Browser time (ms) when `positionMs` was received. */
  receivedAt: number
}

export function projectPosition(a: PositionAnchor, now: number): number {
  const elapsed = a.paused ? 0 : Math.max(0, now - a.receivedAt)
  const position = a.positionMs + elapsed
  return a.durationMs > 0 ? Math.min(position, a.durationMs) : position
}

export const SEEK_STEP_MS = 10_000

const LOOP_ORDER: readonly LoopMode[] = ['off', 'track', 'queue']

/** off -> track -> queue -> off. */
export function nextLoop(mode: LoopMode): LoopMode {
  return LOOP_ORDER[(LOOP_ORDER.indexOf(mode) + 1) % LOOP_ORDER.length]!
}

/** Where a relative seek lands, kept inside the track (`durationMs` 0 = unknown, no upper bound). */
export function seekTarget(positionMs: number, deltaMs: number, durationMs: number): number {
  const target = Math.max(0, positionMs + deltaMs)
  return durationMs > 0 ? Math.min(target, durationMs) : target
}
