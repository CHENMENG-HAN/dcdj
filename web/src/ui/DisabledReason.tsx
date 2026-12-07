import type { ReactNode } from 'react'
import { Focusable } from 'react-aria-components'
import { cn } from '@/lib/utils.ts'
import { focusRing } from './styles.ts'
import { Tooltip } from './Tooltip.tsx'

export interface DisabledReasonProps {
  /** Why the control inside is off. Without it the children are rendered as they are, with no wrapper. */
  reason?: string | null
  /** Layout classes for the wrapper (it is `inline-flex`), e.g. a width the control should fill. */
  className?: string
  children: ReactNode
}

/**
 * Explains a disabled control. A disabled button gets no hover or focus, so it cannot carry a tooltip of its own: this
 * wraps it in a focusable group named by the reason, with the reason as its tooltip (hover and keyboard focus both
 * show it, and a screen reader reads it as the group's name). Only wrap what is disabled for this reason.
 */
export function DisabledReason({ reason, className, children }: DisabledReasonProps) {
  if (!reason) return <>{children}</>
  return (
    <Tooltip content={reason}>
      <Focusable>
        {/* A focusable group on purpose: a disabled control cannot take focus, so this is how the reason reaches keyboard and screen reader users. */}
        {/* oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex */}
        <span role="group" aria-label={reason} tabIndex={0} className={cn('inline-flex rounded-md', focusRing, className)}>
          {children}
        </span>
      </Focusable>
    </Tooltip>
  )
}
