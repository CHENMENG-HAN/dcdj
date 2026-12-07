import type { ReactNode } from 'react'
import { FieldError, Input, Label, Text, TextArea, TextField as AriaTextField } from 'react-aria-components'
import { cn } from '@/lib/utils.ts'

export interface TextFieldProps {
  label: string
  value: string
  onChange: (value: string) => void
  /** A multi-line box. */
  multiline?: boolean
  /** Height of a multi-line box, in lines (default 3). */
  rows?: number
  maxLength?: number
  placeholder?: string
  /** Shown under the box (a hint, or what is wrong while `isInvalid`). */
  description?: string
  isInvalid?: boolean
  autoFocus?: boolean
  name?: string
  /** A decorative icon inside the box, before the text (single-line only). */
  icon?: ReactNode
  /** `lg`: a 40px box for a field that is the focus of its panel. */
  size?: 'md' | 'lg'
  className?: string
}

const box = 'w-full min-w-0 rounded-sm border bg-surface-2 px-3 text-md text-text outline-hidden transition-colors placeholder:text-text-subtle focus:border-accent-text data-disabled:opacity-40'

/** A labelled text box (React Aria TextField): the label is always visible, the hint sits underneath. */
export function TextField({ label, value, onChange, multiline, rows = 3, maxLength, placeholder, description, isInvalid, autoFocus, name, icon, size = 'md', className }: TextFieldProps) {
  return (
    <AriaTextField
      value={value}
      onChange={onChange}
      isInvalid={isInvalid}
      // Forwarded: the host decides which field starts focused.
      // oxlint-disable-next-line jsx-a11y/no-autofocus
      autoFocus={autoFocus}
      name={name}
      className={cn('flex flex-col gap-1.5', className)}
    >
      <Label className="text-sm font-medium text-text-muted">{label}</Label>
      {multiline ? (
        <TextArea maxLength={maxLength} placeholder={placeholder} rows={rows} className={cn(box, 'resize-none py-1.5', isInvalid ? 'border-danger' : 'border-border-strong')} />
      ) : (
        <div className="relative">
          {icon ? (
            <span aria-hidden className="pointer-events-none absolute top-1/2 left-3 flex -translate-y-1/2 text-text-subtle">
              {icon}
            </span>
          ) : null}
          <Input
            maxLength={maxLength}
            placeholder={placeholder}
            className={cn(box, size === 'lg' ? 'h-10' : 'h-8', icon ? 'pl-9' : null, isInvalid ? 'border-danger' : 'border-border-strong')}
          />
        </div>
      )}
      {description ? (
        <Text slot="description" className={cn('text-xs', isInvalid ? 'text-danger' : 'text-text-subtle')}>
          {description}
        </Text>
      ) : null}
      <FieldError className="text-xs text-danger" />
    </AriaTextField>
  )
}
