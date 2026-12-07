import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { ArrowLineUpIcon, DotsThreeIcon, ListBulletsIcon, MagnifyingGlassIcon, PlayIcon, XIcon } from '@phosphor-icons/react'
import { useDragAndDrop } from 'react-aria-components'
import { useAddToPlaylist } from '@/hooks/useAddToPlaylist.tsx'
import { LikeButton } from '@/hooks/LikeButton.tsx'
import { msg } from '@/i18n/index.ts'
import { toTrackInput } from '@/lib/trackInput.ts'
import { playerRequestedBy } from '@/lib/requester.ts'
import { cn } from '@/lib/utils.ts'
import type { Track } from '@/types.ts'
import { Button, DisabledReason, EmptyState, Menu, type MenuItemDef, Requester, TrackDropIndicator, TrackList, TrackRow } from '@/ui/index.ts'
import { classifyIncoming, dropToMove, findRemovePosition, moveItem, rowKeys, stepToMove, type Move } from './queueMath.ts'

/** If the server accepted a removal or a move but never pushes the new queue, stop waiting after this long. */
const SETTLE_MS = 3000
/** How many animation frames to wait for the list to render the new queue before moving focus anyway. */
const FOCUS_RETRY_FRAMES = 10
/** The drag payload type: only this list understands it, so a row cannot be dropped into a text field. */
const DRAG_TYPE = 'application/x-dcdj-queue-row'

export interface QueueListProps {
  /** The upcoming tracks (not the one playing). */
  queue: readonly Track[]
  /** The viewer cannot control playback: removing and reordering are disabled, the list still shows. */
  disabled: boolean
  /** Remove by 1-based position; resolves truthy once the server accepted it. */
  onRemove: (position: number, trackId: string) => unknown
  /**
   * Move the track at 1-based position `from` so it ends up at `to`; resolves truthy once the server
   * accepted it. Without it the list cannot be reordered (no handles, no Ctrl+Up/Down).
   */
  onMove?: (from: number, to: number, trackId: string) => unknown
  /**
   * Starts the track at 1-based position now (the current one is skipped); resolves truthy once the server accepted it.
   * Without it the row menu has no "Play now".
   */
  onJump?: (position: number, trackId: string) => unknown
  /**
   * DJ mode: whether the viewer may remove, move or play this track now. Rows they may not touch have their remove button,
   * menu and drag handle off, with the reason on hover. Without it every track is allowed.
   */
  canManage?: (track: Track) => boolean
  /** `page` has the index and requester columns; `compact` is for the full-screen player's panel. */
  variant?: 'page' | 'compact'
  /** Shows this row as having a removal in flight (gallery and tests); the list tracks its own otherwise. */
  pendingIndex?: number
  /** Opens search from the empty state. Without it the empty state has no button. */
  onSearch?: () => void
  'aria-label': string
}

type Phase = 'idle' | 'sending' | 'sent'

interface Item {
  key: string
  track: Track
}

/** A reorder shown before the server confirms it. See `classifyIncoming` for how it settles. */
interface LocalOrder {
  base: readonly Track[]
  steps: readonly (readonly Track[])[]
  items: readonly Item[]
}

const toItems = (queue: readonly Track[]): Item[] => {
  const keys = rowKeys(queue)
  return queue.map((track, i) => ({ key: keys[i]!, track }))
}

/** Rows only: a drop indicator is also a `row` while something is being dragged. */
const rowsOf = (container: HTMLElement | null) =>
  container ? Array.from(container.querySelectorAll<HTMLElement>('[role="row"]:not(.drop-indicator)')) : []

/**
 * The row's "more" button. Move to top is left out for the first row. The playback items are off while the viewer cannot
 * control playback (or the track is somebody else's in DJ mode); "Add to playlist" needs no such right, so the button stays.
 */
function RowMenu({ track, disabled, onTop, onNow }: { track: Track; disabled: boolean; onTop?: () => void; onNow?: () => void }) {
  const playlists = useAddToPlaylist()
  const items: MenuItemDef[] = []
  if (onTop) items.push({ id: 'top', label: msg.queue.moveToTop, icon: <ArrowLineUpIcon aria-hidden />, isDisabled: disabled, onAction: onTop })
  if (onNow) items.push({ id: 'now', label: msg.queue.playNow, icon: <PlayIcon aria-hidden />, isDisabled: disabled, onAction: onNow })
  items.push(playlists.item([toTrackInput(track)], { separatorBefore: items.length > 0 }))
  return (
    <>
      <Menu
        aria-label={msg.queue.rowMenu(track.title)}
        placement="bottom end"
        items={items}
        onOpenChange={playlists.onMenuOpen}
        trigger={
          <Button
            iconOnly
            size="sm"
            variant="ghost"
            aria-label={msg.queue.rowMenu(track.title)}
            className={cn(
              'opacity-0 group-data-hovered:opacity-100 group-data-focus-visible:opacity-100 group-focus-within:opacity-100',
              'aria-expanded:opacity-100 data-focus-visible:opacity-100 pointer-coarse:opacity-100',
            )}
          >
            <DotsThreeIcon aria-hidden weight="bold" />
          </Button>
        }
      />
      {playlists.dialog}
    </>
  )
}

/**
 * The up-next list: rows with a remove button, Delete/Backspace on the focused row, and focus that
 * stays put after a removal. A removed row stays (dimmed, with a spinner) until the server's next
 * state arrives without it.
 *
 * Reordering (drag a row or its handle, or Ctrl+Up / Ctrl+Down on a row) is the one optimistic
 * thing: the list reorders at once and keeps that order until the server's queue arrives, so a
 * drop does not snap back and jump. The server's queue always wins over the local order: it replaces
 * it unless it is exactly the move(s) we sent; a failed move reverts to the server's order.
 */
export function QueueList({ queue, disabled, onRemove, onMove, onJump, canManage, variant = 'page', pendingIndex, onSearch, 'aria-label': ariaLabel }: QueueListProps) {
  const compact = variant === 'compact'
  const allowed = (track: Track) => canManage?.(track) ?? true
  const containerRef = useRef<HTMLDivElement>(null)
  const emptyRef = useRef<HTMLDivElement>(null)
  const [pendingKey, setPendingKey] = useState<string | null>(null)

  // ---- the rendered order: the server's, unless a local reorder is waiting to be confirmed ----
  const [local, setLocal] = useState<LocalOrder | null>(null)
  const [seenQueue, setSeenQueue] = useState(queue)
  let currentLocal = local
  if (queue !== seenQueue) {
    // A new server queue arrived. Derived during render, so there is no frame that still shows the old local order.
    setSeenQueue(queue)
    if (local) {
      const incoming = classifyIncoming(local.base, local.steps, queue)
      currentLocal =
        incoming.kind === 'unchanged'
          ? local
          : incoming.kind === 'echo' && incoming.rest.length > 0
            ? { ...local, base: queue, steps: incoming.rest }
            : null
      if (currentLocal !== local) setLocal(currentLocal)
    }
  }
  const serverItems = useMemo(() => toItems(queue), [queue])
  const items: readonly Item[] = currentLocal ? currentLocal.items : serverItems

  // What the handlers read, so a handler from an older render never acts on an older list.
  const latestQueue = useRef(queue)
  const latestItems = useRef(items)
  const phase = useRef<Phase>('idle')
  const queueAtPress = useRef<readonly Track[]>(queue)
  const focusIndex = useRef<number | null>(null)
  const settleTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const focusFrame = useRef(0)
  const movesInFlight = useRef(0)
  const moveSettleTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useLayoutEffect(() => {
    latestItems.current = items
  })

  // React Aria builds its collection one pass behind the render, and restores focus to a row of its
  // own choosing when the focused one disappears. So wait until the DOM shows the new list, then
  // take focus back to where the user was.
  function moveFocus(index: number, tries = FOCUS_RETRY_FRAMES) {
    const rows = rowsOf(containerRef.current)
    const count = rows.length
    if (count !== latestItems.current.length && tries > 0) {
      focusFrame.current = requestAnimationFrame(() => moveFocus(index, tries - 1))
      return
    }
    if (count > 0) rows[Math.min(index, count - 1)]!.focus()
    else emptyRef.current?.focus()
  }

  // After a keyboard move the row is at its new index once the DOM says so (its title sits there).
  function refocusRow(index: number, title: string, tries = FOCUS_RETRY_FRAMES) {
    const row = rowsOf(containerRef.current)[index]
    if (!row?.textContent?.includes(title) && tries > 0) {
      focusFrame.current = requestAnimationFrame(() => refocusRow(index, title, tries - 1))
      return
    }
    if (row && !row.contains(document.activeElement)) row.focus()
  }

  function settle() {
    clearTimeout(settleTimer.current)
    phase.current = 'idle'
    setPendingKey(null)
    if (focusIndex.current !== null) moveFocus(focusIndex.current)
    focusIndex.current = null
  }

  useEffect(() => {
    latestQueue.current = queue
    // The server's next state arrived after it accepted the removal: the row is gone.
    if (phase.current === 'sent' && queue !== queueAtPress.current) settle()
  }, [queue]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(
    () => () => {
      clearTimeout(settleTimer.current)
      clearTimeout(moveSettleTimer.current)
      cancelAnimationFrame(focusFrame.current)
    },
    [],
  )

  async function remove(index: number) {
    if (disabled || phase.current !== 'idle' || movesInFlight.current > 0) return
    const track = latestItems.current[index]?.track
    if (!track || !allowed(track)) return
    cancelAnimationFrame(focusFrame.current)
    phase.current = 'sending'
    queueAtPress.current = latestQueue.current
    focusIndex.current = containerRef.current?.contains(document.activeElement) ? index : null

    // The backend wants a position, so ask again where this exact track is now (in what is on screen:
    // a confirmed local reorder is already the server's order).
    const position = findRemovePosition(
      latestItems.current.map((i) => i.track),
      track.id,
      index,
    )
    if (position === null) {
      phase.current = 'idle'
      focusIndex.current = null
      return
    }
    setPendingKey(latestItems.current[index]!.key)

    const ok = await onRemove(position, track.id)
    if (!ok) {
      // The hook already showed the error; nothing changed.
      phase.current = 'idle'
      focusIndex.current = null
      setPendingKey(null)
    } else if (latestQueue.current !== queueAtPress.current) {
      settle() // the new state beat the response
    } else {
      phase.current = 'sent'
      settleTimer.current = setTimeout(() => {
        focusIndex.current = null
        settle()
      }, SETTLE_MS)
    }
  }

  /** Reorder: show it now, tell the server, revert if it refuses. `move` is relative to what is on screen. */
  async function reorder(move: Move, focus: boolean) {
    if (disabled || !onMove || phase.current !== 'idle') return
    const before = latestItems.current
    const moved = before[move.from - 1]
    if (!moved || !allowed(moved.track)) return
    const after = moveItem(before, move.from - 1, move.to - 1)
    // Set it on the ref too: a second key press can arrive before React has rendered this one.
    latestItems.current = after
    setLocal((prev) => ({
      base: prev ? prev.base : latestQueue.current,
      steps: [...(prev?.steps ?? []), after.map((i) => i.track)],
      items: after,
    }))
    if (focus) refocusRow(move.to - 1, moved.track.title)

    clearTimeout(moveSettleTimer.current)
    movesInFlight.current++
    const ok = await onMove(move.from, move.to, moved.track.id)
    movesInFlight.current--
    if (!ok) {
      // The hook already showed the error: back to what the server says.
      setLocal(null)
    } else if (movesInFlight.current === 0) {
      // Accepted. Its queue normally arrives within a moment and replaces the local order; if it never does, stop pretending.
      moveSettleTimer.current = setTimeout(() => setLocal(null), SETTLE_MS)
    }
  }

  /** Row menu: "Play now" asks where the track is on screen right now, like remove does. */
  function jump(index: number) {
    if (disabled || !onJump) return
    const list = latestItems.current.map((i) => i.track)
    const track = list[index]
    if (!track || !allowed(track)) return
    const position = findRemovePosition(list, track.id, index)
    if (position !== null) void onJump(position, track.id)
  }

  const { dragAndDropHooks } = useDragAndDrop({
    isDisabled: disabled,
    getItems: (keys) => [...keys].map((key) => ({ [DRAG_TYPE]: String(key) })),
    renderDropIndicator: (target) => <TrackDropIndicator target={target} />,
    onReorder: (e) => {
      const { target } = e
      if (target.dropPosition === 'on') return
      const list = latestItems.current
      const from = list.findIndex((i) => i.key === [...e.keys][0])
      const to = list.findIndex((i) => i.key === target.key)
      const move = dropToMove(list.length, from, to, target.dropPosition)
      if (move) void reorder(move, false)
    },
  })

  function onKeyDown(e: KeyboardEvent<HTMLElement>) {
    if (e.key !== 'Delete' && e.key !== 'Backspace') return
    if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || !(e.target instanceof Element)) return
    const row = e.target.closest('[role="row"]')
    const rows = rowsOf(containerRef.current)
    const index = row ? rows.indexOf(row as HTMLElement) : -1
    if (index < 0) return
    e.preventDefault()
    void remove(index)
  }

  // Capture phase: the list itself moves focus on a bare arrow key and would also take Ctrl+arrow.
  function onKeyDownCapture(e: KeyboardEvent<HTMLElement>) {
    if (!onMove || (!e.ctrlKey && !e.metaKey) || e.altKey || e.shiftKey) return
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
    if (!(e.target instanceof Element)) return
    const row = e.target.closest('[role="row"]')
    const index = row ? rowsOf(containerRef.current).indexOf(row as HTMLElement) : -1
    if (index < 0) return
    // Ours either way: neither the list's navigation nor a global shortcut should also act on it.
    e.preventDefault()
    e.stopPropagation()
    const move = stepToMove(latestItems.current.length, index, e.key === 'ArrowUp' ? -1 : 1)
    if (move) void reorder(move, true)
  }

  if (queue.length === 0) {
    return (
      <div ref={emptyRef} tabIndex={-1} className="outline-hidden">
        {compact ? (
          <p className="px-2 py-4 text-md text-text-muted">{msg.player.upNextEmpty}</p>
        ) : (
          <EmptyState
            icon={<ListBulletsIcon />}
            title={msg.queue.emptyTitle}
            description={msg.queue.emptyDescription}
            action={
              onSearch ? (
                <Button variant="primary" onPress={onSearch}>
                  <MagnifyingGlassIcon aria-hidden className="size-4" />
                  {msg.queue.emptyAction}
                </Button>
              ) : undefined
            }
          />
        )}
      </div>
    )
  }

  // Key events bubble up from the focused row (or its button); the list itself does not take onKeyDown.
  return (
    <div ref={containerRef} role="presentation" onKeyDown={onKeyDown} onKeyDownCapture={onKeyDownCapture}>
      <TrackList aria-label={ariaLabel} dragAndDropHooks={onMove ? dragAndDropHooks : undefined}>
        {items.map(({ key, track: t }, i) => {
          const pending = key === pendingKey || i === pendingIndex
          const locked = !allowed(t)
          return (
            <TrackRow
              key={key}
              id={key}
              leading={
                compact ? undefined : (
                  <span className="w-6 shrink-0 text-right text-sm text-text-subtle tabular-nums">{i + 1}</span>
                )
              }
              dragHandle={onMove ? { label: msg.queue.dragHandle(t.title), disabled: disabled || locked } : undefined}
              title={t.title}
              subtitle={compact ? [t.channel, playerRequestedBy(t.requestedBy)].filter(Boolean).join(' · ') : t.channel}
              cover={t.thumbnailUrl}
              durationMs={t.durationMs}
              meta={compact ? undefined : <Requester member={t.requestedBy} className="w-40 shrink-0 max-md:hidden" />}
              isPending={pending}
              trailing={
                <>
                <LikeButton track={toTrackInput(t)} reveal />
                <RowMenu
                  track={t}
                  disabled={disabled || locked}
                  onTop={onMove && i > 0 ? () => void reorder({ from: i + 1, to: 1 }, false) : undefined}
                  onNow={onJump ? () => jump(i) : undefined}
                />
                <DisabledReason reason={locked && !disabled ? msg.dj.othersTracks : null} className="items-center gap-1">
                <Button
                  iconOnly
                  size="sm"
                  variant="ghost"
                  aria-label={msg.queue.remove(t.title)}
                  isDisabled={disabled || locked}
                  isPending={pending}
                  onPress={() => void remove(i)}
                  className={cn(
                    'opacity-0 group-data-hovered:opacity-100 group-data-focus-visible:opacity-100 group-focus-within:opacity-100',
                    'data-focus-visible:opacity-100 data-pending:opacity-100 pointer-coarse:opacity-100',
                  )}
                >
                  <XIcon aria-hidden />
                </Button>
                </DisabledReason>
                </>
              }
            />
          )
        })}
      </TrackList>
    </div>
  )
}
