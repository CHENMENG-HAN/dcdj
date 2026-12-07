import { useEffect, useId, useRef, useState } from 'react'
import { msg } from '@/i18n/index.ts'
import { formatRelative } from '@/lib/time.ts'
import type { Resumable } from '@/types.ts'
import { Button, Cover } from '@/ui/index.ts'

/** How often "12 minutes ago" is recomputed while the banner is open. */
const TICK_MS = 30_000

export interface ResumeBannerProps {
  resumable: Resumable
  /** Why resuming is off right now (the viewer is not in the voice channel, or offline); the discard button still works. */
  blockedReason?: string | null
  /** DJ mode is on and the viewer is not a DJ: both buttons are off, with the reason written in the card. */
  djLocked?: boolean
  /** Brings the saved queue back; resolves when the request is done. */
  onResume: () => Promise<unknown>
  onDiscard: () => Promise<unknown>
}

/**
 * Shown on the queue page while the player is idle and the server still holds a queue it saved (a restart, or the bot
 * left because nobody was listening): what was playing, how long ago, and a choice to bring it back or drop it.
 */
export function ResumeBanner({ resumable, blockedReason = null, djLocked = false, onResume, onDiscard }: ResumeBannerProps) {
  const headingId = useId()
  const [busy, setBusy] = useState<'resume' | 'discard' | null>(null)
  // The state above lags a render behind; a second press in the same tick must still see the first one.
  const running = useRef(false)
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), TICK_MS)
    return () => clearInterval(id)
  }, [])

  async function run(kind: 'resume' | 'discard', action: () => Promise<unknown>) {
    if (running.current) return
    running.current = true
    setBusy(kind)
    try {
      await action()
    } finally {
      running.current = false
      setBusy(null)
    }
  }

  const detail = [resumable.title ? msg.resume.stoppedAt(resumable.title) : null, formatRelative(resumable.savedAt, now)].filter(Boolean).join(' · ')
  return (
    <section aria-labelledby={headingId} className="flex items-center gap-4 rounded-lg border border-border bg-surface-1 p-3">
      <Cover src={resumable.thumbnailUrl ?? undefined} className="size-14 shrink-0 rounded-md" />
      <div className="min-w-0 flex-1">
        <h2 id={headingId} className="truncate text-md font-medium text-text">
          {msg.resume.title(resumable.count)}
        </h2>
        <p className="truncate text-sm text-text-muted" title={detail}>
          {detail}
        </p>
        {blockedReason ? <p className="truncate text-sm text-warning">{blockedReason}</p> : null}
        {djLocked && !blockedReason ? <p className="truncate text-sm text-warning">{msg.dj.only}</p> : null}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <Button variant="ghost" isDisabled={djLocked || (busy !== null && busy !== 'discard')} isPending={busy === 'discard'} onPress={() => void run('discard', onDiscard)}>
          {msg.resume.discard}
        </Button>
        <Button variant="primary" isDisabled={djLocked || blockedReason !== null || (busy !== null && busy !== 'resume')} isPending={busy === 'resume'} onPress={() => void run('resume', onResume)}>
          {msg.resume.resume}
        </Button>
      </div>
    </section>
  )
}
