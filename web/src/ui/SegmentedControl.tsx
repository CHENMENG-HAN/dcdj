import { ToggleButton, ToggleButtonGroup } from 'react-aria-components'
import { cn } from '@/lib/utils.ts'
import { focusRing } from './styles.ts'

export interface SegmentedOption {
  id: string
  label: string
}

export interface SegmentedControlProps {
  'aria-label'?: string
  'aria-labelledby'?: string
  options: readonly SegmentedOption[]
  value: string
  onChange: (id: string) => void
  isDisabled?: boolean
  className?: string
}

/** A few mutually exclusive choices side by side (a radio group; one is always selected). */
export function SegmentedControl({ options, value, onChange, isDisabled, className, ...aria }: SegmentedControlProps) {
  return (
    <ToggleButtonGroup
      {...aria}
      selectionMode="single"
      disallowEmptySelection
      selectedKeys={[value]}
      isDisabled={isDisabled}
      onSelectionChange={(keys) => {
        const next = [...keys][0]
        if (typeof next === 'string' && next !== value) onChange(next)
      }}
      className={cn('flex gap-0.5 rounded-md border border-border bg-surface-1 p-0.5 data-disabled:opacity-40', className)}
    >
      {options.map((o) => (
        <ToggleButton
          key={o.id}
          id={o.id}
          className={cn(
            'flex h-7 items-center rounded-sm px-3 text-sm whitespace-nowrap text-text-muted transition-colors',
            'data-hovered:text-text data-selected:bg-surface-3 data-selected:text-text',
            focusRing,
          )}
        >
          {o.label}
        </ToggleButton>
      ))}
    </ToggleButtonGroup>
  )
}
