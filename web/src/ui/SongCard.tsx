import type { ReactNode } from 'react'
import { Button as AriaButton } from 'react-aria-components'
import { cn } from '@/lib/utils.ts'
import { Cover } from './Cover.tsx'
import { focusRing } from './styles.ts'

export interface SongCardProps {
  title: string
  /** Remote artwork URL (see Cover). */
  cover?: string
  /** Under the title: who requested it, a count. */
  subtitle?: ReactNode
  /** A last, muted line (when it was played). */
  detail?: string
  /** Pressing the card (click, Enter, Space). Omitted, the card is inert (`aria-disabled`): still shown, readable and focusable. */
  onPress?: () => void
  /** An action on this card is in flight: dimmed, still focusable. */
  isPending?: boolean
  /** Extra button (such as a heart toggle) shown left of the menu in the top-right corner. */
  extra?: ReactNode
  /** The "more" menu: a `Menu` whose trigger is revealed on hover and focus. It sits in the card's top-right corner, outside the card's own button. */
  menu?: ReactNode
  /** Sizes the card inside a card row (a fixed width). */
  className?: string
}

/** A song as a card for a row of cards (docs/features/charts-and-history.md): cover, one-line title, requester. The whole card is one button. */
export function SongCard({ title, cover, subtitle, detail, onPress, isPending, extra, menu, className }: SongCardProps) {
  return (
    <div className={cn('group relative', className)}>
      <AriaButton
        onPress={onPress}
        // Not `isDisabled`: an inert card stays focusable and readable (like a history row that cannot be added).
        aria-disabled={onPress === undefined || undefined}
        className={cn(
          'flex w-full flex-col gap-2 rounded-lg p-2 text-left transition-colors',
          'data-hovered:bg-surface-2 data-pressed:bg-surface-3 aria-disabled:cursor-default aria-disabled:data-hovered:bg-transparent aria-disabled:data-pressed:bg-transparent',
          isPending && 'opacity-50',
          focusRing,
        )}
      >
        <Cover src={cover} className="aspect-square size-auto w-full" />
        <span className="flex min-w-0 flex-col">
          <span className="truncate text-md font-medium text-text" title={title}>
            {title}
          </span>
          {subtitle}
          {detail ? <span className="truncate text-xs text-text-subtle tabular-nums">{detail}</span> : null}
        </span>
      </AriaButton>
      {extra || menu ? (
        <div className="absolute top-3 right-3 flex items-center gap-1">
          {extra}
          {menu}
        </div>
      ) : null}
    </div>
  )
}
