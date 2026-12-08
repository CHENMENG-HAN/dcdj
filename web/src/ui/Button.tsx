import type { ReactNode } from 'react'
import { Button as AriaButton, type ButtonProps as AriaButtonProps } from 'react-aria-components'
import { CircleNotchIcon } from '@phosphor-icons/react'
import { cn } from '@/lib/utils.ts'
import { focusRing } from './styles.ts'
import { Tooltip } from './Tooltip.tsx'

/**
 * `glass` and `hero` are the quiz theater's frosted pill and glowing call to action (DESIGN.md "Music quiz");
 * `floating` is the full-screen overlays' translucent top-bar button (the player's 收合, the quiz's back and leaderboard).
 */
export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'glass' | 'hero' | 'floating'
export type ButtonSize = 'sm' | 'md' | 'lg' | 'xl'

const variants: Record<ButtonVariant, string> = {
  primary: 'bg-accent text-on-accent data-hovered:bg-accent-hover data-pressed:bg-accent-hover data-pressed:brightness-90',
  secondary:
    'border border-border-strong bg-surface-2 text-text data-hovered:bg-surface-3 data-pressed:bg-surface-3 data-pressed:brightness-95',
  ghost: 'text-text-muted data-hovered:bg-surface-2 data-hovered:text-text data-pressed:bg-surface-3 data-pressed:text-text',
  danger:
    'border border-border-strong text-danger data-hovered:bg-surface-2 data-pressed:bg-surface-3',
  glass:
    'rounded-full border border-border-strong bg-surface-1/70 text-text backdrop-blur-lg data-hovered:bg-surface-2/85 data-pressed:bg-surface-3/85',
  floating:
    'border border-border-strong bg-surface-1/70 text-text backdrop-blur data-hovered:bg-surface-2/80 data-pressed:bg-surface-3/80',
  hero: 'rounded-md bg-accent text-on-accent shadow-glow-accent data-hovered:bg-accent-hover data-pressed:brightness-90 data-disabled:shadow-none',
}

// Heights: sm 28, md 32, lg 40, xl 48. Icon-only buttons are square.
const sizes: Record<ButtonSize, { text: string; icon: string }> = {
  sm: { text: 'h-7 gap-1.5 px-2.5 text-sm', icon: 'size-7' },
  md: { text: 'h-8 gap-2 px-3 text-md', icon: 'size-8' },
  lg: { text: 'h-10 gap-2 px-4 text-md', icon: 'size-10' },
  xl: { text: 'h-12 gap-2 px-6 text-lg', icon: 'size-12' },
}

type BaseProps = Omit<AriaButtonProps, 'className' | 'children'> & {
  variant?: ButtonVariant
  size?: ButtonSize
  className?: string
  children?: ReactNode
}

export type ButtonProps = BaseProps &
  (
    | { iconOnly?: false; shortcut?: never }
    // An icon-only button has no visible text, so it must be named; the name doubles as the tooltip.
    | { iconOnly: true; 'aria-label': string; shortcut?: string }
  )

export function Button(props: ButtonProps) {
  const { variant = 'secondary', size = 'md', className, children, iconOnly, shortcut, ...rest } = props
  const button = (
    <AriaButton
      {...rest}
      className={cn(
        'relative inline-flex shrink-0 items-center justify-center rounded-sm font-medium whitespace-nowrap select-none transition-colors',
        'data-disabled:opacity-40 data-pending:cursor-progress',
        focusRing,
        variants[variant],
        iconOnly ? sizes[size].icon : sizes[size].text,
        className,
      )}
    >
      {(renderProps) => (
        <>
          {renderProps.isPending ? <CircleNotchIcon aria-hidden className="size-4 shrink-0 animate-spin" /> : null}
          {/* An icon-only button has no room for both: the spinner replaces the icon. */}
          {iconOnly && renderProps.isPending ? null : children}
        </>
      )}
    </AriaButton>
  )
  return iconOnly ? (
    <Tooltip content={props['aria-label']} shortcut={shortcut}>
      {button}
    </Tooltip>
  ) : (
    button
  )
}
