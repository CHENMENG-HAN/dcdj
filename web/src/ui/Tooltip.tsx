import type { ReactElement, ReactNode } from 'react'
import { Tooltip as AriaTooltip, TooltipTrigger, type TooltipProps as AriaTooltipProps } from 'react-aria-components'
import { Kbd } from './Kbd.tsx'

export interface TooltipProps {
  content: ReactNode
  /** Shortcut shown after the text, e.g. "Space". */
  shortcut?: string
  /** Hover delay in ms (DESIGN.md: 500). */
  delay?: number
  placement?: AriaTooltipProps['placement']
  isDisabled?: boolean
  /** One focusable React Aria element (Button, Link, ...). */
  children: ReactElement
}

export function Tooltip({ content, shortcut, delay = 500, placement = 'top', isDisabled, children }: TooltipProps) {
  return (
    <TooltipTrigger delay={delay} closeDelay={0} isDisabled={isDisabled}>
      {children}
      <AriaTooltip
        placement={placement}
        offset={8}
        className="animate-ui-in z-(--z-popover) flex max-w-64 items-center gap-2 rounded-sm bg-overlay px-2 py-1 text-xs text-text shadow-popover"
      >
        <span>{content}</span>
        {shortcut ? <Kbd>{shortcut}</Kbd> : null}
      </AriaTooltip>
    </TooltipTrigger>
  )
}
