import { useState } from 'react'
import type { PlayResult, PlaylistPlayOptions } from '@/api/client.ts'
import { addedMessage } from '@/lib/addedMessage.ts'
import { toast } from '@/ui/index.ts'

/** What a page lends the queueing of a playlist: how to queue, and whether the viewer may. */
export interface QueueingHost {
  /** Queues a playlist, or one of its songs (`trackId`). Resolves undefined when it failed (already toasted). */
  play: (playlistId: string, opts?: PlaylistPlayOptions) => Promise<PlayResult | undefined>
  /** Why queueing is off (permission, connection), or null. */
  blockedReason: string | null
  /** DJ mode is on and the viewer is not a DJ: adding at the end still works, play next and play now do not. */
  djLocked: boolean
}

/** Adding a playlist (or a song of it) to the queue: one at a time per key, with the same toast as search. */
export function useQueueing(host: QueueingHost) {
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set())
  const blocked = host.blockedReason !== null

  /** `key` names what is in flight (a track id, or the whole playlist). */
  async function add(playlistId: string, opts: PlaylistPlayOptions = {}, key: string = opts.trackId ?? playlistId) {
    if (blocked || pending.has(key)) return
    // Play next and play now belong to DJs while DJ mode is on: quietly nothing for anyone else (the menu already says so).
    if (host.djLocked && opts.placement && opts.placement !== 'end') return
    setPending((p) => new Set(p).add(key))
    try {
      const result = await host.play(playlistId, opts)
      if (result) toast.success(addedMessage(result, opts.placement))
    } finally {
      setPending((p) => {
        const next = new Set(p)
        next.delete(key)
        return next
      })
    }
  }

  return { add, pending, blocked }
}
