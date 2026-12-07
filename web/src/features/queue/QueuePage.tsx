import { useState } from 'react'
import { FloppyDiskIcon, TrashIcon } from '@phosphor-icons/react'
import { msg } from '@/i18n/index.ts'
import { formatMonthDay } from '@/lib/time.ts'
import type { PlayerState, Track } from '@/types.ts'
import { Button, DisabledReason, PlaylistDialog, ResumeBanner } from '@/ui/index.ts'
import { NowPlayingCard } from './NowPlayingCard.tsx'
import { QueueList } from './QueueList.tsx'

export interface QueuePageProps {
  player: PlayerState
  /** The viewer cannot control playback (permission or connection). */
  disabled: boolean
  onRemove: (position: number, trackId: string) => unknown
  /** Reorders the upcoming queue; without it the list is not draggable. */
  onMove?: (from: number, to: number, trackId: string) => unknown
  /** Starts an upcoming track now (row menu "Play now"). */
  onJump?: (position: number, trackId: string) => unknown
  /** Empties the upcoming queue, with no confirmation; the host offers the undo. Without it there is no button. */
  onClear?: () => unknown
  /** Opens search; shown as a button when the queue is empty. */
  onSearch?: () => void
  /** Saves the playing song and the upcoming ones as a new playlist; resolves true when it worked (the dialog closes). Needs no control of the player. Without it there is no button. */
  onSaveAsPlaylist?: (name: string) => Promise<boolean>
  /** DJ mode: which tracks the viewer may remove, move or play now (see QueueList). Without it all of them. */
  canManage?: (track: Track) => boolean
  /** DJ mode is on and the viewer is not a DJ: clearing the queue and the saved queue's buttons are off. */
  djLocked?: boolean
  /** The saved queue's banner (shown while `player.resumable` is set): bring it back / drop it, and why resuming is off. */
  resume?: { blockedReason: string | null; onResume: () => Promise<unknown>; onDiscard: () => Promise<unknown> }
}

/** The queue page (DESIGN.md section 6): the track playing now, then the upcoming ones. */
export function QueuePage({ player, disabled, onRemove, onMove, onJump, onClear, onSearch, onSaveAsPlaylist, canManage, djLocked = false, resume }: QueuePageProps) {
  const { current, queue } = player
  const [saving, setSaving] = useState(false)
  /** When the dialog was opened: the day in the name it suggests. */
  const [openedAt, setOpenedAt] = useState(() => new Date())
  return (
    <div className="flex flex-col gap-6 pb-6">
      {resume && player.resumable ? <ResumeBanner resumable={player.resumable} blockedReason={resume.blockedReason} djLocked={djLocked} onResume={resume.onResume} onDiscard={resume.onDiscard} /> : null}
      {current ? <NowPlayingCard current={current} next={queue[0]} positionMs={player.positionMs} paused={player.paused} /> : null}
      <section aria-labelledby="queue-up-next" className="flex flex-col gap-2">
        <div className="flex min-h-7 items-center justify-between gap-2">
          <h2 id="queue-up-next" className="text-sm font-medium text-text-muted">
            {msg.queue.upNext}
          </h2>
          <div className="flex items-center gap-1">
            {onSaveAsPlaylist && (current || queue.length > 0) ? (
              <Button
                size="sm"
                variant="ghost"
                onPress={() => {
                  setOpenedAt(new Date())
                  setSaving(true)
                }}
              >
                <FloppyDiskIcon aria-hidden className="size-4" />
                {msg.playlists.saveQueue}
              </Button>
            ) : null}
            {onClear && queue.length > 0 ? (
              <DisabledReason reason={djLocked && !disabled ? msg.dj.only : null}>
                <Button size="sm" variant="ghost" isDisabled={disabled || djLocked} onPress={() => void onClear()}>
                  <TrashIcon aria-hidden className="size-4" />
                  {msg.queue.clear}
                </Button>
              </DisabledReason>
            ) : null}
          </div>
        </div>
        <QueueList queue={queue} disabled={disabled} onRemove={onRemove} onMove={onMove} onJump={onJump} canManage={canManage} onSearch={onSearch} aria-label={msg.queue.upNext} />
      </section>
      {onSaveAsPlaylist ? (
        <PlaylistDialog
          isOpen={saving}
          onOpenChange={setSaving}
          title={msg.playlists.dialog.saveQueueTitle}
          confirmLabel={msg.playlists.dialog.create}
          initialName={msg.playlists.queueName(formatMonthDay(openedAt))}
          onSubmit={({ name }) => onSaveAsPlaylist(name)}
        />
      ) : null}
    </div>
  )
}
