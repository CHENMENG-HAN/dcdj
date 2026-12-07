import type { ReactNode } from 'react'
import { Button as AriaButton, type ButtonProps as AriaButtonProps } from 'react-aria-components'
import { cn } from '@/lib/utils.ts'
import { focusRing } from './styles.ts'
import { Tooltip } from './Tooltip.tsx'

export type IconButtonProps = Omit<AriaButtonProps, 'className' | 'children'> & {
  /** Required: the name is also the tooltip text. */
  'aria-label': string
  /** `primary` is the filled accent play button; `glass` the quiz theater's frosted round button. */
  tone?: 'default' | 'primary' | 'glass'
  /** md = 32px, lg = 40px (the main play button). */
  size?: 'md' | 'lg'
  /** For toggles such as shuffle and loop: shows the accent color and sets aria-pressed. */
  pressed?: boolean
  shortcut?: string
  className?: string
  children: ReactNode
}

/** Round button for player controls. Pass a Phosphor icon; use weight="fill" for play controls. */
export function IconButton({
  tone = 'default',
  size = 'md',
  pressed,
  shortcut,
  className,
  children,
  ...rest
}: IconButtonProps) {
  return (
    <Tooltip content={rest['aria-label']} shortcut={shortcut}>
      <AriaButton
        {...rest}
        aria-pressed={pressed}
        className={cn(
          'inline-flex shrink-0 items-center justify-center rounded-full transition-colors select-none',
          'data-disabled:opacity-40',
          focusRing,
          size === 'lg' ? 'size-10 text-xl' : 'size-8 text-lg',
          tone === 'primary'
            ? 'bg-accent text-on-accent data-hovered:bg-accent-hover data-pressed:bg-accent-hover data-pressed:brightness-90'
            : tone === 'glass'
              ? 'border border-border-strong bg-surface-1/70 text-text backdrop-blur-lg data-hovered:bg-surface-2/85 data-pressed:bg-surface-3/85'
              : cn(
                'data-hovered:bg-surface-2 data-hovered:text-text data-pressed:bg-surface-3',
                pressed ? 'text-accent-text' : 'text-text-muted',
              ),
          className,
        )}
      >
        {children}
      </AriaButton>
    </Tooltip>
  )
}
