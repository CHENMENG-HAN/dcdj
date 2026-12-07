import { PauseIcon, PlayIcon, RepeatIcon, ShuffleIcon, SkipBackIcon, SkipForwardIcon } from '@phosphor-icons/react'
import { msg } from '@/i18n/index.ts'
import { nextLoop } from '@/lib/playback.ts'
import { shortcutLabel } from '@/lib/shortcuts.ts'
import { cn } from '@/lib/utils.ts'
import { DisabledReason, IconButton } from '@/ui/index.ts'
import { AutoplayButton } from './AutoplayButton.tsx'
import type { LoopMode } from '@/types.ts'
import type { PlayerViewProps } from './types.ts'

const loopLabel = (mode: LoopMode): string => ({ off: msg.player.loopOff, track: msg.player.loopTrack, queue: msg.player.loopQueue })[mode]

export interface PlayerControlsProps extends PlayerViewProps {
  /** Bigger buttons for the full-screen player. */
  large?: boolean
  className?: string
}

/** Shuffle, previous, play/pause, skip, loop. Shared by the player bar and the full-screen player. */
export function PlayerControls({ player, disabled, actions, djLocked = false, canSkip = true, large, className }: PlayerControlsProps) {
  const noTrack = disabled || player.current === null
  // Only explain a lock when permission/connection did not already turn everything off.
  const djReason = !disabled && djLocked ? msg.dj.only : null
  const skipReason = !disabled && !canSkip ? msg.dj.othersTracks : null
  const side = large ? 'size-12 text-2xl' : undefined
  const main = large ? 'size-16 text-2xl' : undefined
  return (
    <div className={cn('flex items-center', className)}>
      <div className={cn('relative flex items-center', large ? 'gap-3' : 'gap-1')}>
        {/* Large only: hangs off the left of the row, outside its centering, so play stays centered. In the bar it sits on the right (PlayerBar). */}
        {large ? (
          <div className="absolute top-1/2 right-full mr-3 -translate-y-1/2">
            <AutoplayButton className={side} player={player} disabled={disabled} actions={actions} djLocked={djLocked} />
          </div>
        ) : null}
        <DisabledReason reason={djReason} className="rounded-full">
          <IconButton
            className={side}
            isDisabled={noTrack || djLocked}
            aria-label={msg.player.shuffle}
            shortcut={shortcutLabel('shuffle')}
            onPress={() => void actions.shuffle()}
          >
            <ShuffleIcon aria-hidden />
          </IconButton>
        </DisabledReason>
        <IconButton
          className={side}
          isDisabled={noTrack}
          aria-label={msg.player.previous}
          shortcut={shortcutLabel('previous')}
          onPress={() => void actions.previous()}
        >
          <SkipBackIcon aria-hidden weight="fill" />
        </IconButton>
        <IconButton
          className={main}
          isDisabled={noTrack}
          tone="primary"
          size="lg"
          aria-label={player.paused ? msg.player.play : msg.player.pause}
          shortcut={shortcutLabel('playPause')}
          onPress={() => void actions.togglePause()}
        >
          {player.paused ? <PlayIcon aria-hidden weight="fill" /> : <PauseIcon aria-hidden weight="fill" />}
        </IconButton>
        <DisabledReason reason={skipReason} className="rounded-full">
          <IconButton
            className={side}
            isDisabled={noTrack || !canSkip}
            aria-label={msg.player.next}
            shortcut={shortcutLabel('next')}
            onPress={() => void actions.skip()}
          >
            <SkipForwardIcon aria-hidden weight="fill" />
          </IconButton>
        </DisabledReason>
        <DisabledReason reason={djReason} className="rounded-full">
          <IconButton
            className={side}
            isDisabled={disabled || djLocked}
            pressed={player.loop !== 'off'}
            aria-label={loopLabel(player.loop)}
            shortcut={shortcutLabel('loop')}
            onPress={() => void actions.setLoop(nextLoop(player.loop))}
          >
            <span className="relative flex">
              <RepeatIcon aria-hidden />
              {player.loop === 'track' ? (
                <span aria-hidden className="absolute -right-1 -bottom-1 text-xs leading-none font-semibold">
                  1
                </span>
              ) : null}
            </span>
          </IconButton>
        </DisabledReason>
      </div>
    </div>
  )
}
