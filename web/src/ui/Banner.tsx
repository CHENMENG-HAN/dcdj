import type { ReactNode } from 'react'
import { Button as AriaButton } from 'react-aria-components'
import { InfoIcon, WarningIcon } from '@phosphor-icons/react'
import { cn } from '@/lib/utils.ts'
import { focusRing } from './styles.ts'

export interface BannerAction {
  label: string
  onPress: () => void
}

export interface BannerProps {
  tone?: 'warning' | 'info'
  children: ReactNode
  /**
   * Optional trailing action, e.g. retry. The banner draws it itself as a compact text link so it
   * fits the 28px strip; a regular Button would fill the whole height and look bolted on.
   */
  action?: BannerAction
  className?: string
}

/** A 28px strip: permission hints and connection state. Announced politely by screen readers. */
export function Banner({ tone = 'warning', children, action, className }: BannerProps) {
  const Icon = tone === 'warning' ? WarningIcon : InfoIcon
  return (
    <div
      role="status"
      className={cn(
        'flex h-7 items-center gap-2 px-4 text-sm text-text',
        tone === 'warning' ? 'bg-warning/12' : 'bg-accent-soft',
        className,
      )}
    >
      <Icon aria-hidden weight="fill" className={cn('size-4 shrink-0', tone === 'warning' ? 'text-warning' : 'text-accent-text')} />
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {action ? (
        <AriaButton
          onPress={action.onPress}
          className={cn(
            '-mr-2 h-5 shrink-0 rounded-xs px-2 text-sm font-medium text-accent-text transition-colors data-hovered:bg-surface-2 data-pressed:bg-surface-3',
            focusRing,
          )}
        >
          {action.label}
        </AriaButton>
      ) : null}
    </div>
  )
}
