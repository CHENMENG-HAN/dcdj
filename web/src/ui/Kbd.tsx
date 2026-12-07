import type { ComponentProps } from 'react'
import { cn } from '@/lib/utils.ts'

/** A keyboard shortcut label, e.g. <Kbd>/</Kbd> or <Kbd>Ctrl+K</Kbd>. */
export function Kbd({ className, ...props }: ComponentProps<'kbd'>) {
  return (
    <kbd
      className={cn(
        'inline-flex h-5 min-w-5 items-center justify-center rounded-xs border border-border-strong px-1 font-sans text-xs text-text-subtle tabular-nums',
        className,
      )}
      {...props}
    />
  )
}
