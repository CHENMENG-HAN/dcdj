import { useId, type ReactNode } from 'react'
import { WarningIcon } from '@phosphor-icons/react'

export interface SettingRowIds {
  'aria-labelledby': string
  'aria-describedby'?: string
}

export interface SettingRowProps {
  label: string
  description?: string
  /** Receives the ids that name and describe the row, to pass on to the control. */
  /** A warning shown under the description while it applies; announced politely and tied to the control. */
  warning?: string | null
  children: (ids: SettingRowIds) => ReactNode
}

/** One setting: its name and a short explanation on the left, the control on the right (stacked on a narrow screen). */
export function SettingRow({ label, description, warning, children }: SettingRowProps) {
  const labelId = useId()
  const descriptionId = useId()
  const warningId = useId()
  const describedBy = [description ? descriptionId : null, warning ? warningId : null].filter(Boolean).join(' ') || undefined
  return (
    <div className="flex items-center justify-between gap-6 py-4 max-sm:flex-col max-sm:items-start max-sm:gap-3">
      <div className="min-w-0 flex-1">
        <p id={labelId} className="text-md font-medium text-text">
          {label}
        </p>
        {description ? (
          <p id={descriptionId} className="mt-0.5 text-sm text-text-muted">
            {description}
          </p>
        ) : null}
        {warning ? (
          <p id={warningId} role="status" className="mt-1 flex items-center gap-1.5 text-sm text-text">
            <WarningIcon aria-hidden weight="fill" className="size-4 shrink-0 text-warning" />
            {warning}
          </p>
        ) : null}
      </div>
      <div className="flex shrink-0 items-center gap-3 max-sm:w-full">
        {children({ 'aria-labelledby': labelId, 'aria-describedby': describedBy })}
      </div>
    </div>
  )
}

export interface SettingsSectionProps {
  title: string
  description?: string
  children: ReactNode
}

/** A titled group of rows on a bordered card, rows divided by hairlines. */
export function SettingsSection({ title, description, children }: SettingsSectionProps) {
  const headingId = useId()
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-2">
      <div>
        <h2 id={headingId} className="text-lg font-semibold text-text">
          {title}
        </h2>
        {description ? <p className="text-sm text-text-muted">{description}</p> : null}
      </div>
      <div className="divide-y divide-border rounded-lg border border-border bg-surface-1 px-4">{children}</div>
    </section>
  )
}
