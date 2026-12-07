import { useEffect, useState } from 'react'
import type { LiveRoomActivity } from '@/types.ts'

/** Tracks the actor ID of the most recent live SSE activity for `durationMs` (for pulse/highlight effects). */
export function usePulsingActor(liveActivity: LiveRoomActivity | null | undefined, durationMs: number): string | null {
  const [expiredSeq, setExpiredSeq] = useState<number | null>(null)
  const seq = liveActivity?.seq

  useEffect(() => {
    if (seq === undefined) return
    const id = setTimeout(() => setExpiredSeq(seq), durationMs)
    return () => clearTimeout(id)
  }, [seq, durationMs])

  return liveActivity && liveActivity.seq !== expiredSeq ? liveActivity.activity.actor.id : null
}
