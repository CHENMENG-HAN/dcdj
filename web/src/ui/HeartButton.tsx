import { HeartIcon } from '@phosphor-icons/react'
import { Button as AriaButton } from 'react-aria-components'
import { msg } from '@/i18n/index.ts'
import { cn } from '@/lib/utils.ts'
import { focusRing } from './styles.ts'
import { Tooltip } from './Tooltip.tsx'

export interface HeartButtonProps {
  liked: boolean
  /** Song title used in the accessible name and tooltip. */
  title: string
  onPress: () => void
  /** Compact (28px) for rows/cards, or md (32px) for player controls. */
  size?: 'sm' | 'md'
  /** Hide until row/card hover or focus when not liked; liked state stays visible. */
  reveal?: boolean
  className?: string
}

/** One-click toggle to like or unlike a song, always with a tooltip and aria-pressed state. */
export function HeartButton({ liked, title, onPress, size = 'sm', reveal = false, className }: HeartButtonProps) {
  const label = liked ? msg.favorites.unlike(title) : msg.favorites.like(title)
  return (
    <Tooltip content={label}>
      <AriaButton
        aria-label={label}
        aria-pressed={liked}
        onPress={onPress}
        className={cn(
          'inline-flex shrink-0 items-center justify-center rounded-full transition-colors select-none',
          focusRing,
          size === 'sm' ? 'size-7 text-md' : 'size-8 text-lg',
          liked
            ? 'text-accent-text data-hovered:bg-surface-2 data-pressed:bg-surface-3'
            : 'text-text-muted data-hovered:bg-surface-2 data-hovered:text-text data-pressed:bg-surface-3',
          reveal && !liked && 'opacity-0 group-hover:opacity-100 group-data-hovered:opacity-100 group-data-focus-visible:opacity-100 group-focus-within:opacity-100 data-focus-visible:opacity-100 pointer-coarse:opacity-100',
          className,
        )}
      >
        <HeartIcon aria-hidden weight={liked ? 'fill' : 'regular'} />
      </AriaButton>
    </Tooltip>
  )
}
