import { Children, useCallback, useId, useLayoutEffect, useRef, useState, type DragEvent as ReactDragEvent, type FocusEvent, type KeyboardEvent, type ReactNode } from 'react'
import { CaretLeftIcon, CaretRightIcon, DotsSixVerticalIcon, EyeSlashIcon } from '@phosphor-icons/react'
import { Button as AriaButton } from 'react-aria-components'
import { msg } from '@/i18n/index.ts'
import { cn } from '@/lib/utils.ts'
import { Button } from './Button.tsx'
import { focusRing } from './styles.ts'

export interface CardRowReorder {
  /** Accessible label for the drag handle button (also handles ArrowUp/ArrowDown keyboard reordering). */
  dragLabel: string
  /** Accessible label for the hide section button. */
  hideLabel: string
  canMoveUp: boolean
  canMoveDown: boolean
  isDragging?: boolean
  dropPosition?: 'before' | 'after' | null
  onMoveUp: () => void
  onMoveDown: () => void
  onHide: () => void
  onDragStart?: (e: ReactDragEvent<HTMLButtonElement>) => void
  onDragEnd?: () => void
  onDragOver?: (e: globalThis.DragEvent) => void
  onDragLeave?: () => void
  onDrop?: (e: globalThis.DragEvent) => void
}

export interface CardRowProps {
  /** The row's heading; it also names the row's `section` and list. */
  title: string
  /** The "see all" button at the end of the heading: where the row's full page is. Omitted when there is none. */
  action?: { label: string; /** Longer name for assistive technology, for when several rows say the same `label`. */ ariaLabel?: string; onPress: () => void }
  /** Optional reordering & visibility controls for the home page's rows (M19). */
  reorder?: CardRowReorder
  /** The cards: each child becomes one item of the row. */
  children: ReactNode
}

/** How much of the visible width one arrow press scrolls. */
const PAGE_FRACTION = 0.8

/**
 * A heading and a row of cards that scrolls sideways (docs/features/charts-and-history.md): `overflow-x: auto` with scroll-snap, so
 * touch and the wheel just work. Two ghost arrows at the ends scroll by most of a screen and disable at the ends; they
 * are for the pointer (hover or focus on the row shows them, a touch screen swipes instead) and are not in the Tab order:
 * the keyboard Tabs from card to card and the browser scrolls the focused card into view. Only the row scrolls, never the page.
 */
export function CardRow({ title, action, reorder, children }: CardRowProps) {
  const headingId = useId()
  const sectionRef = useRef<HTMLElement>(null)
  const scroller = useRef<HTMLUListElement>(null)
  const [edges, setEdges] = useState({ start: true, end: true })
  const items = Children.toArray(children)

  useLayoutEffect(() => {
    const el = sectionRef.current
    if (!el || !reorder) return
    const { onDragOver, onDragLeave, onDrop } = reorder
    if (onDragOver) el.addEventListener('dragover', onDragOver)
    if (onDragLeave) el.addEventListener('dragleave', onDragLeave)
    if (onDrop) el.addEventListener('drop', onDrop)
    return () => {
      if (onDragOver) el.removeEventListener('dragover', onDragOver)
      if (onDragLeave) el.removeEventListener('dragleave', onDragLeave)
      if (onDrop) el.removeEventListener('drop', onDrop)
    }
  }, [reorder])

  const measure = useCallback(() => {
    const el = scroller.current
    if (!el) return
    const start = el.scrollLeft <= 1
    const end = el.scrollLeft + el.clientWidth >= el.scrollWidth - 1
    setEdges((prev) => (prev.start === start && prev.end === end ? prev : { start, end }))
  }, [])

  // Measure after every render (cards come and go) and whenever the row is resized.
  useLayoutEffect(() => {
    measure()
  })
  useLayoutEffect(() => {
    const el = scroller.current
    if (!el) return
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [measure])

  function scrollBy(direction: -1 | 1) {
    const el = scroller.current
    if (!el) return
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    el.scrollBy?.({ left: direction * el.clientWidth * PAGE_FRACTION, behavior: reduced ? 'auto' : 'smooth' })
  }

  /** A card that takes focus is brought fully into view: the browser leaves one that is only partly visible where it is. */
  function onFocusCapture(e: FocusEvent<HTMLUListElement>) {
    const item = e.target instanceof Element ? e.target.closest('li') : null
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    item?.scrollIntoView({ inline: 'nearest', block: 'nearest', behavior: reduced ? 'auto' : 'smooth' })
  }

  function onHandleKeyDown(e: KeyboardEvent<HTMLButtonElement>) {
    if (!reorder || e.altKey || e.shiftKey || e.nativeEvent.isComposing) return
    const btn = e.currentTarget
    if (e.key === 'ArrowUp') {
      e.preventDefault()
      e.stopPropagation()
      if (reorder.canMoveUp) {
        reorder.onMoveUp()
        btn.focus()
      }
    } else if (e.key === 'ArrowDown') {
      e.preventDefault()
      e.stopPropagation()
      if (reorder.canMoveDown) {
        reorder.onMoveDown()
        btn.focus()
      }
    }
  }

  const arrow = 'absolute top-20 z-10 hidden size-9 -translate-y-1/2 items-center justify-center rounded-full bg-overlay/90 text-lg text-text shadow-popover backdrop-blur-sm transition-opacity pointer-fine:flex'
  const reveal = 'opacity-0 group-hover/row:opacity-100 group-focus-within/row:opacity-100 data-disabled:pointer-events-none data-disabled:opacity-0'
  const headerControlReveal = 'opacity-0 group-hover/row:opacity-100 group-focus-within/row:opacity-100 focus-visible:opacity-100 data-focus-visible:opacity-100 pointer-coarse:opacity-100'
  return (
    <section
      ref={sectionRef}
      aria-labelledby={headingId}
      className={cn(
        'group/row flex min-w-0 flex-col gap-1 transition-opacity',
        reorder?.isDragging && 'opacity-50',
        reorder?.dropPosition === 'before' && 'border-t-2 border-accent pt-1',
        reorder?.dropPosition === 'after' && 'border-b-2 border-accent pb-1',
      )}
    >
      <div className="flex min-h-8 items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          {reorder ? (
            <button
              type="button"
              draggable
              aria-label={reorder.dragLabel}
              onDragStart={reorder.onDragStart}
              onDragEnd={reorder.onDragEnd}
              onKeyDown={onHandleKeyDown}
              className={cn(
                'flex size-7 shrink-0 cursor-grab items-center justify-center rounded-md text-text-muted transition-opacity hover:bg-surface-2 hover:text-text active:cursor-grabbing',
                headerControlReveal,
                reorder.isDragging && 'opacity-100',
                focusRing,
              )}
            >
              <DotsSixVerticalIcon aria-hidden weight="bold" className="size-4" />
            </button>
          ) : null}
          <h2 id={headingId} className="truncate text-lg font-semibold text-text">
            {title}
          </h2>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {reorder ? (
            <Button
              iconOnly
              size="sm"
              variant="ghost"
              aria-label={reorder.hideLabel}
              onPress={reorder.onHide}
              className={headerControlReveal}
            >
              <EyeSlashIcon aria-hidden className="size-4" />
            </Button>
          ) : null}
          {action ? (
            <Button size="sm" variant="ghost" aria-label={action.ariaLabel} onPress={action.onPress}>
              {action.label}
            </Button>
          ) : null}
        </div>
      </div>
      <div className="relative min-w-0">
        <ul
          ref={scroller}
          aria-labelledby={headingId}
          onScroll={measure}
          onFocusCapture={onFocusCapture}
          // The scrollbar is hidden: the arrows, the wheel and touch do the scrolling.
          className="flex snap-x snap-proximity gap-2 overflow-x-auto overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {items.map((item, i) => (
            <li key={(item as { key?: string | null }).key ?? i} className="w-40 shrink-0 snap-start">
              {item}
            </li>
          ))}
        </ul>
        <AriaButton aria-label={msg.common.scrollPrev} excludeFromTabOrder isDisabled={edges.start} onPress={() => scrollBy(-1)} className={cn(arrow, reveal, 'left-0', focusRing)}>
          <CaretLeftIcon aria-hidden weight="bold" />
        </AriaButton>
        <AriaButton aria-label={msg.common.scrollNext} excludeFromTabOrder isDisabled={edges.end} onPress={() => scrollBy(1)} className={cn(arrow, reveal, 'right-0', focusRing)}>
          <CaretRightIcon aria-hidden weight="bold" />
        </AriaButton>
      </div>
    </section>
  )
}
