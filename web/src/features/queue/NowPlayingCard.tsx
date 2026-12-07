import { DotsThreeIcon } from '@phosphor-icons/react'
import { useAddToPlaylist } from '@/hooks/useAddToPlaylist.tsx'
import { LikeButton } from '@/hooks/LikeButton.tsx'
import { msg } from '@/i18n/index.ts'
import { formatTime } from '@/lib/format.ts'
import { queueRequestedBy } from '@/lib/requester.ts'
import type { Track } from '@/types.ts'
import { toTrackInput } from '@/lib/trackInput.ts'
import { Button, Cover, Equalizer, Menu } from '@/ui/index.ts'
import { remainingMs } from './queueMath.ts'

export interface NowPlayingCardProps {
  current: Track
  /** The first upcoming track, if any. */
  next?: Track
  /** Projected position, so the countdown follows the player. */
  positionMs: number
  paused: boolean
}

/** The track playing now, with how long until the next one starts. No progress bar: the player bar has it. */
export function NowPlayingCard({ current, next, positionMs, paused }: NowPlayingCardProps) {
  const left = remainingMs(current.durationMs, positionMs)
  const time = left === null ? null : formatTime(left)
  const playlists = useAddToPlaylist()
  const firstLine = time === null ? msg.queue.durationUnknown : next ? msg.queue.nextIn(time) : msg.queue.remaining(time)

  return (
    <section aria-label={msg.queue.nowPlaying} className="flex items-center gap-4 rounded-lg border border-border bg-surface-1 p-4">
      <Cover src={current.thumbnailUrl} className="size-18" />
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-2 text-sm font-medium text-accent-text">
          <Equalizer playing={!paused} />
          {paused ? msg.queue.paused : msg.queue.nowPlaying}
        </p>
        <h2 className="truncate text-lg font-semibold text-text" title={current.title}>
          {current.title}
        </h2>
        <p className="truncate text-sm text-text-muted">
          {[current.channel, queueRequestedBy(current.requestedBy)].filter(Boolean).join(' · ')}
        </p>
      </div>
      <div className="flex w-1/3 max-w-72 min-w-0 shrink-0 flex-col items-end gap-0.5 text-right max-md:hidden">
        <p className="text-md text-text tabular-nums">{firstLine}</p>
        <p className="w-full truncate text-sm text-text-subtle" title={next?.title}>
          {next ? next.title : msg.queue.nothingNext}
        </p>
      </div>
      {/* Adding to a playlist and liking need no control of the player, so both work for a viewer who may only look. */}
      <LikeButton track={toTrackInput(current)} size="md" />
      <Menu
        aria-label={msg.queue.nowPlayingMenu}
        placement="bottom end"
        items={[playlists.item([toTrackInput(current)])]}
        onOpenChange={playlists.onMenuOpen}
        trigger={
          <Button iconOnly variant="ghost" aria-label={msg.queue.nowPlayingMenu}>
            <DotsThreeIcon aria-hidden weight="bold" />
          </Button>
        }
      />
      {playlists.dialog}
    </section>
  )
}
