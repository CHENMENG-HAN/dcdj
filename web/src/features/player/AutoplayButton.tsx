import { SparkleIcon } from '@phosphor-icons/react'
import { msg } from '@/i18n/index.ts'
import { shortcutLabel } from '@/lib/shortcuts.ts'
import { DisabledReason, IconButton } from '@/ui/index.ts'
import type { PlayerViewProps } from './types.ts'

export interface AutoplayButtonProps extends Pick<PlayerViewProps, 'player' | 'disabled' | 'actions' | 'djLocked'> {
  /** Size classes, so the full-screen player can use its bigger buttons. */
  className?: string
}

/**
 * The autoplay toggle: a playback control with the same rules as loop (off without permission, and for a non-DJ while DJ
 * mode restricts). It changes the same server setting as Settings, and its state comes from the server's player state.
 */
export function AutoplayButton({ player, disabled, actions, djLocked = false, className }: AutoplayButtonProps) {
  const on = player.autoplay === true
  const reason = disabled ? null : djLocked ? msg.dj.only : null
  return (
    <DisabledReason reason={reason} className="rounded-full">
      <IconButton
        className={className}
        isDisabled={disabled || djLocked}
        pressed={on}
        aria-label={msg.player.autoplay}
        shortcut={shortcutLabel('autoplay')}
        onPress={() => void actions.setAutoplay(!on)}
      >
        <SparkleIcon aria-hidden weight={on ? 'fill' : 'regular'} />
      </IconButton>
    </DisabledReason>
  )
}
