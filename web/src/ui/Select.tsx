import type { ReactNode } from 'react'
import { Button as AriaButton, ListBox, ListBoxItem, Popover, Select as AriaSelect, SelectValue } from 'react-aria-components'
import { CaretUpDownIcon, CheckIcon } from '@phosphor-icons/react'
import { cn } from '@/lib/utils.ts'
import { focusRing, focusRingInset } from './styles.ts'

export interface SelectOption {
  id: string
  label: string
  /** Before the label, in the list and in the button (a colour dot, an icon). */
  leading?: ReactNode
}

export interface SelectProps {
  'aria-label'?: string
  'aria-labelledby'?: string
  'aria-describedby'?: string
  options: readonly SelectOption[]
  value: string
  onChange: (id: string) => void
  isDisabled?: boolean
  placeholder?: string
  className?: string
}

/** Drop-down list of choices: a 32px button that opens a popover list (React Aria Select). */
export function Select({ options, value, onChange, isDisabled, placeholder, className, ...aria }: SelectProps) {
  return (
    <AriaSelect
      {...aria}
      selectedKey={value}
      onSelectionChange={(key) => key !== null && onChange(String(key))}
      isDisabled={isDisabled}
      placeholder={placeholder}
      className={cn('group min-w-0', className)}
    >
      <AriaButton
        className={cn(
          'flex h-8 w-full items-center gap-2 rounded-sm border border-border-strong bg-surface-2 px-3 text-md text-text transition-colors',
          'data-hovered:bg-surface-3 data-pressed:bg-surface-3 data-disabled:opacity-40',
          focusRing,
        )}
      >
        <SelectValue className="flex min-w-0 flex-1 items-center gap-2 truncate text-left data-placeholder:text-text-subtle" />
        <CaretUpDownIcon aria-hidden className="size-4 shrink-0 text-text-muted" />
      </AriaButton>
      <Popover offset={4} className="animate-ui-in z-(--z-popover) min-w-(--trigger-width) rounded-lg bg-overlay p-1 shadow-popover">
        <ListBox className="max-h-72 overflow-y-auto outline-hidden">
          {options.map((o) => (
            <ListBoxItem
              key={o.id}
              id={o.id}
              textValue={o.label}
              className={cn(
                'flex h-8 cursor-default items-center gap-2 rounded-sm px-2 text-md text-text select-none',
                'data-focused:bg-surface-2 data-pressed:bg-surface-3',
                focusRingInset,
              )}
            >
              {({ isSelected }) => (
                <>
                  {o.leading}
                  <span className="min-w-0 flex-1 truncate">{o.label}</span>
                  {isSelected ? <CheckIcon aria-hidden className="size-4 shrink-0 text-accent-text" /> : null}
                </>
              )}
            </ListBoxItem>
          ))}
        </ListBox>
      </Popover>
    </AriaSelect>
  )
}
