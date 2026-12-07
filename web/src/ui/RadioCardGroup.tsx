import type { ReactNode } from 'react'
import { ToggleButton, ToggleButtonGroup } from 'react-aria-components'
import { cn } from '@/lib/utils.ts'
import { focusRing } from './styles.ts'

export interface RadioCardGroupProps {
  'aria-label'?: string
  'aria-labelledby'?: string
  value: string
  onChange: (value: string) => void
  className?: string
  children: ReactNode
}

/** Accessible single-select card group (renders `role="radiogroup"` / `role="radio"` via React Aria). */
export function RadioCardGroup({ value, onChange, className, children, ...aria }: RadioCardGroupProps) {
  return (
    <ToggleButtonGroup
      {...aria}
      selectionMode="single"
      disallowEmptySelection
      selectedKeys={[value]}
      onSelectionChange={(keys) => {
        const next = [...keys][0]
        if (typeof next === 'string' && next !== value) onChange(next)
      }}
      className={className}
    >
      {children}
    </ToggleButtonGroup>
  )
}

/** `glass`: the quiz theater's translucent card with a glow when selected. */
export type RadioCardVariant = 'default' | 'compact' | 'glass'

const VARIANTS: Record<RadioCardVariant, string> = {
  default: 'flex items-start gap-3 rounded-lg border border-border bg-surface-2/60 p-3.5 text-left data-hovered:border-border-strong data-hovered:bg-surface-2 data-selected:border-accent data-selected:bg-accent-soft',
  glass:
    'flex items-center gap-3 rounded-md border border-border bg-surface-2/50 p-3 text-left data-hovered:border-border-strong data-hovered:bg-surface-2/80 data-selected:border-accent data-selected:bg-accent-soft data-selected:shadow-glow-accent',
  compact: 'flex items-center gap-2.5 rounded-md border border-border bg-surface-1 p-2 text-left data-hovered:bg-surface-2 data-selected:border-accent data-selected:bg-accent-soft',
}

export interface RadioCardOptionProps {
  value: string
  'aria-label'?: string
  variant?: RadioCardVariant
  className?: string
  children: ReactNode
}

export function RadioCardOption({ value, variant = 'default', className, children, ...aria }: RadioCardOptionProps) {
  return (
    <ToggleButton
      {...aria}
      id={value}
      className={cn(
        'cursor-pointer transition-colors duration-(--dur-fast) outline-none',
        VARIANTS[variant],
        focusRing,
        className,
      )}
    >
      {children}
    </ToggleButton>
  )
}
