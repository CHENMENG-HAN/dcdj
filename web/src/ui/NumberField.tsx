import { Group, Input, NumberField as AriaNumberField } from 'react-aria-components'
import { cn } from '@/lib/utils.ts'

export interface NumberFieldProps {
  'aria-label'?: string
  'aria-labelledby'?: string
  'aria-describedby'?: string
  /** `NaN` while the box is empty. */
  value: number
  onChange: (value: number) => void
  /** Unit shown inside the box after the number (e.g. seconds). */
  suffix?: string
  isInvalid?: boolean
  isDisabled?: boolean
  className?: string
}

/**
 * A number box. It does not clamp: the host knows the allowed range and reports a value outside it with `isInvalid`
 * and a message, so the person sees what is wrong instead of the number silently changing.
 */
export function NumberField({ suffix, isInvalid, className, ...props }: NumberFieldProps) {
  return (
    <AriaNumberField {...props} isInvalid={isInvalid} formatOptions={{ useGrouping: false, maximumFractionDigits: 0 }} className={cn('min-w-0', className)}>
      <Group
        className={cn(
          'flex h-8 items-center gap-2 rounded-sm border bg-surface-2 px-3 transition-colors',
          'data-focus-within:border-accent-text data-disabled:opacity-40',
          isInvalid ? 'border-danger' : 'border-border-strong',
        )}
      >
        <Input className="min-w-0 flex-1 bg-transparent text-md text-text tabular-nums outline-hidden" />
        {suffix ? <span className="shrink-0 text-sm text-text-subtle">{suffix}</span> : null}
      </Group>
    </AriaNumberField>
  )
}
