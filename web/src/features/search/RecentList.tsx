import { useId } from 'react'
import { ClockCounterClockwiseIcon, XIcon } from '@phosphor-icons/react'
import { ListBox, ListBoxItem } from 'react-aria-components'
import { msg } from '@/i18n/index.ts'
import { cn } from '@/lib/utils.ts'
import { focusRingInset } from '@/ui/styles.ts'

export interface RecentListProps {
  queries: readonly string[]
  onPick: (query: string) => void
  onRemove: (query: string) => void
}

/** Shown while the input is empty: the last searches, newest first. Choosing one searches it again. */
export function RecentList({ queries, onPick, onRemove }: RecentListProps) {
  const headingId = useId()
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-1">
      <h2 id={headingId} className="px-2 pt-1 text-xs font-medium text-text-subtle">
        {msg.search.recentLabel}
      </h2>
      <ListBox aria-labelledby={headingId} autoFocus="first" className="flex flex-col gap-0.5 outline-hidden">
        {queries.map((q) => (
          <ListBoxItem
            key={q}
            id={q}
            textValue={q}
            onAction={() => onPick(q)}
            className={cn(
              'group flex h-10 cursor-default items-center gap-3 rounded-md px-2 select-none',
              'data-hovered:bg-surface-2 data-pressed:bg-surface-3',
              focusRingInset,
            )}
          >
            <ClockCounterClockwiseIcon aria-hidden className="size-4 shrink-0 text-text-subtle" />
            <span className="min-w-0 flex-1 truncate text-md text-text" title={q}>
              {q}
            </span>
            {/* Mouse only, and not a button: an option may not contain interactive controls. With the keyboard, Delete removes the highlighted search. */}
            <span
              aria-hidden
              title={msg.search.removeRecent(q)}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation()
                onRemove(q)
              }}
              className={cn(
                'flex size-7 shrink-0 items-center justify-center rounded-sm text-text-muted opacity-0 transition-colors',
                'group-data-hovered:opacity-100 hover:bg-surface-3 hover:text-text pointer-coarse:opacity-100',
              )}
            >
              <XIcon className="size-4" />
            </span>
          </ListBoxItem>
        ))}
      </ListBox>
    </section>
  )
}
