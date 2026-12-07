import type { ReactNode } from 'react'
import { DotsSixVerticalIcon } from '@phosphor-icons/react'
import { Button as AriaButton, DropIndicator, GridList, GridListItem, ListBox, ListBoxItem, type DropIndicatorProps, type GridListProps, type ListBoxProps } from 'react-aria-components'
import { msg } from '@/i18n/index.ts'
import { formatTime } from '@/lib/format.ts'
import { cn } from '@/lib/utils.ts'
import { Cover } from './Cover.tsx'
import { focusRing, focusRingInset } from './styles.ts'

export interface TrackRowProps {
  id: string
  /** Before the cover: an index number, a checkbox. */
  leading?: ReactNode
  title: string
  /** Channel or requester. */
  subtitle?: string
  /** Remote artwork URL (see Cover). */
  cover?: string
  /** Length in ms; omitted or 0 shows a placeholder. */
  durationMs?: number
  /** Between the text and the duration: who requested it, badges. */
  meta?: ReactNode
  /** Trailing actions (buttons, badges). Rendered after the duration. */
  trailing?: ReactNode
  /** Called for Enter / click on the row. */
  onAction?: () => void
  isDisabled?: boolean
  /** An action on this row is in flight: dimmed, still focusable. */
  isPending?: boolean
  /** Marked by the page itself (e.g. picked for a bulk add), as opposed to React Aria's own selection. */
  isMarked?: boolean
  /** Wraps the cover, e.g. to add a hover preview. */
  renderCover?: (cover: ReactNode) => ReactNode
  /**
   * TrackList rows only, and only inside a list that has drag and drop hooks: a drag handle at the
   * row start (shown on hover and focus). `label` names it. `disabled` keeps the handle in the tree (React
   * Aria needs it there) but hidden and inert, so a blocked viewer sees no handles.
   */
  dragHandle?: { label: string; disabled?: boolean }
  className?: string
}

const rowClass = (p: Pick<TrackRowProps, 'isPending' | 'isMarked' | 'className'>) =>
  cn(
    'group flex h-14 cursor-default items-center gap-3 rounded-md px-2 select-none',
    'data-hovered:bg-surface-2 data-pressed:bg-surface-3 data-selected:bg-surface-3 data-disabled:opacity-40 data-dragging:opacity-60',
    p.isMarked && 'bg-accent-soft',
    p.isPending && 'opacity-50',
    focusRingInset,
    p.className,
  )

const textValue = (p: Pick<TrackRowProps, 'title' | 'subtitle'>) => (p.subtitle ? `${p.title} - ${p.subtitle}` : p.title)

/** What a row shows, whichever collection it lives in. Single-line text, full text in `title`. */
function RowBody({ leading, title, subtitle, cover, durationMs, meta, trailing, renderCover, dragHandle }: TrackRowProps) {
  const coverEl = <Cover src={cover} className="size-10" />
  return (
    <>
      {dragHandle ? <DragHandle {...dragHandle} /> : null}
      {leading}
      {renderCover ? renderCover(coverEl) : coverEl}
      <div className="min-w-0 flex-1">
        <p className="truncate text-md text-text" title={title}>
          {title}
        </p>
        {subtitle ? (
          <p className="truncate text-sm text-text-muted" title={subtitle}>
            {subtitle}
          </p>
        ) : null}
      </div>
      {meta}
      <span className="shrink-0 text-xs text-text-subtle tabular-nums">{durationMs ? formatTime(durationMs) : msg.track.unknownDuration}</span>
      {trailing ? <div className="flex shrink-0 items-center gap-1">{trailing}</div> : null}
    </>
  )
}

/** The handle React Aria's GridList wants in every draggable row (`slot="drag"`): it is also the keyboard and screen reader way to start a drag. */
function DragHandle({ label, disabled }: NonNullable<TrackRowProps['dragHandle']>) {
  return (
    <AriaButton
      slot="drag"
      aria-label={label}
      isDisabled={disabled}
      hidden={disabled}
      className={cn(
        '-mr-1 -ml-1 flex h-8 w-5 shrink-0 cursor-grab items-center justify-center rounded-xs text-lg text-text-subtle transition-opacity duration-(--dur-fast)',
        'opacity-0 group-data-hovered:opacity-100 group-data-focus-visible:opacity-100 group-focus-within:opacity-100',
        'data-focus-visible:opacity-100 data-hovered:text-text pointer-coarse:opacity-100',
        focusRing,
        disabled && 'hidden',
      )}
    >
      <DotsSixVerticalIcon aria-hidden weight="bold" />
    </AriaButton>
  )
}

/** The line that shows where a dragged row will land: accent, between two rows, no space of its own. */
export function TrackDropIndicator({ target }: Pick<DropIndicatorProps, 'target'>) {
  return (
    <DropIndicator
      target={target}
      className="drop-indicator relative -my-px h-0 outline-hidden data-drop-target:after:absolute data-drop-target:after:inset-x-2 data-drop-target:after:-top-px data-drop-target:after:h-0.5 data-drop-target:after:rounded-full data-drop-target:after:bg-accent"
    />
  )
}

/** One row of a TrackList (the queue). */
export function TrackRow(props: TrackRowProps) {
  return (
    <GridListItem id={props.id} textValue={textValue(props)} onAction={props.onAction} isDisabled={props.isDisabled} className={rowClass(props)}>
      <RowBody {...props} />
    </GridListItem>
  )
}

/** The list that TrackRows live in (React Aria GridList: arrow-key navigation, row focus). */
export function TrackList<T extends object>({ className, ...props }: Omit<GridListProps<T>, 'className'> & { className?: string }) {
  return <GridList {...props} className={cn('flex flex-col gap-0.5 outline-hidden', className)} />
}

/**
 * The same row as an option of a ListBox. GridList cannot take virtual focus (focus staying in an
 * input, as in an Autocomplete), ListBox can: search results use this pair.
 */
export function TrackOption(props: TrackRowProps) {
  return (
    <ListBoxItem id={props.id} textValue={textValue(props)} onAction={props.onAction} isDisabled={props.isDisabled} className={rowClass(props)}>
      <RowBody {...props} />
    </ListBoxItem>
  )
}

export function TrackListBox<T extends object>({ className, ...props }: Omit<ListBoxProps<T>, 'className'> & { className?: string }) {
  return <ListBox {...props} className={cn('flex flex-col gap-0.5 outline-hidden', className)} />
}
