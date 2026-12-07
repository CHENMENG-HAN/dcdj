import { useEffect, useState, type KeyboardEvent } from 'react'
import { ClockCounterClockwiseIcon, DotsThreeIcon, PlayIcon, PlusIcon, QueueIcon, WarningIcon } from '@phosphor-icons/react'
import { GridListHeader, GridListSection, ToggleButton, ToggleButtonGroup } from 'react-aria-components'
import type { HistoryPage as HistoryPageData, Placement, PlayResult } from '@/api/client.ts'
import { useAddToPlaylist } from '@/hooks/useAddToPlaylist.tsx'
import { LikeButton } from '@/hooks/LikeButton.tsx'
import { msg } from '@/i18n/index.ts'
import { addedMessage } from '@/lib/addedMessage.ts'
import { formatClock, dayLabel, groupByDay } from '@/lib/time.ts'
import { toTrackInput } from '@/lib/trackInput.ts'
import { cn } from '@/lib/utils.ts'
import type { HistoryItem, HistoryScope } from '@/types.ts'
import { Button, EmptyState, ErrorState, Menu, Requester, Skeleton, toast, TrackList, TrackRow } from '@/ui/index.ts'
import { focusRing } from '@/ui/styles.ts'

import { useHistory } from './useHistory.ts'

const SKELETON_ROWS = 6

export interface HistoryPageProps {
  /** One page of the history (the session's `history` action). */
  load: (scope: HistoryScope, before?: string, signal?: AbortSignal) => Promise<HistoryPageData>
  /** Adds an entry again; resolves undefined when it failed (already toasted). */
  play: (entryId: string, placement?: Placement) => Promise<PlayResult | undefined>
  /** Why adding is off (permission, connection), or null. Reading the list always works. */
  blockedReason: string | null
  /** DJ mode is on and the viewer is not a DJ: adding at the end still works, play next and play now do not. */
  djLocked?: boolean
  /** Changes when a new track starts (its id): the list refreshes so the new entry shows up. */
  refreshKey: string | null
}

/** Rows only (a section header is not one). */
const rowsOf = (container: HTMLElement | null) => (container ? Array.from(container.querySelectorAll<HTMLElement>('[role="row"][data-key]')) : [])

/** Adding to the queue needs control of the player (the items go off without it); "Add to playlist" does not, so the button stays. */
function RowMenu({ item, disabled, djLocked, onAdd }: { item: HistoryItem; disabled: boolean; djLocked: boolean; onAdd: (placement: Placement) => void }) {
  const playlists = useAddToPlaylist()
  return (
    <>
      <Menu
        aria-label={msg.history.rowMenu(item.title)}
        placement="bottom end"
        onOpenChange={playlists.onMenuOpen}
        items={[
          { id: 'end', label: msg.history.addToQueue, icon: <PlusIcon aria-hidden />, isDisabled: disabled, onAction: () => onAdd('end') },
          { id: 'next', label: msg.history.playNext, icon: <QueueIcon aria-hidden />, shortcut: 'Alt+↵', isDisabled: disabled || djLocked, onAction: () => onAdd('next') },
          { id: 'now', label: msg.history.playNow, icon: <PlayIcon aria-hidden />, shortcut: 'Alt+Shift+↵', isDisabled: disabled || djLocked, onAction: () => onAdd('now') },
          playlists.item([toTrackInput(item)], { separatorBefore: true }),
        ]}
        trigger={
          <Button
            iconOnly
            size="sm"
            variant="ghost"
            aria-label={msg.history.rowMenu(item.title)}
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

const segment = cn(
  'flex h-7 items-center rounded-sm px-3 text-sm text-text-muted transition-colors',
  'data-hovered:text-text data-selected:bg-surface-3 data-selected:text-text',
  focusRing,
)

/** The history page: who played what and when, newest first, by day; an entry can be added to the queue again. */
export function HistoryPage({ load, play, blockedReason, djLocked = false, refreshKey }: HistoryPageProps) {
  const [scope, setScope] = useState<HistoryScope>('all')
  const h = useHistory(load, scope, refreshKey)
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set())
  const [list, setList] = useState<HTMLDivElement | null>(null)
  const blocked = blockedReason !== null
  // The day headings ("today") follow the clock while the page stays open.
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 60_000)
    return () => clearInterval(id)
  }, [])

  async function add(item: HistoryItem, placement: Placement = 'end') {
    if (blocked || pending.has(item.id)) return
    if (djLocked && placement !== 'end') return
    setPending((p) => new Set(p).add(item.id))
    try {
      const result = await play(item.id, placement)
      if (result) toast.success(addedMessage(result, placement))
    } finally {
      setPending((p) => {
        const next = new Set(p)
        next.delete(item.id)
        return next
      })
    }
  }

  // Rows are a grid list: Enter adds (the row's own action). Alt+Enter and Alt+Shift+Enter are placements, taken here in the
  // capture phase so the list does not also treat them as a plain Enter. Only on the row itself, not on its menu button.
  function onKeyDownCapture(e: KeyboardEvent<HTMLElement>) {
    if (e.key !== 'Enter' || !e.altKey || e.ctrlKey || e.metaKey || e.nativeEvent.isComposing) return
    if (!(e.target instanceof Element) || e.target.getAttribute('role') !== 'row') return
    e.preventDefault()
    e.stopPropagation()
    const index = rowsOf(list).indexOf(e.target as HTMLElement)
    const item = h.items[index]
    if (item) void add(item, e.shiftKey ? 'now' : 'next')
  }

  return (
    <div className="flex max-w-4xl flex-col gap-4 pb-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <ToggleButtonGroup
          aria-label={msg.history.scopeLabel}
          selectionMode="single"
          disallowEmptySelection
          selectedKeys={[scope]}
          onSelectionChange={(keys) => {
            const next = [...keys][0]
            if (next === 'all' || next === 'mine') setScope(next)
          }}
          className="flex gap-0.5 rounded-md border border-border bg-surface-1 p-0.5"
        >
          <ToggleButton id="all" className={segment}>
            {msg.history.all}
          </ToggleButton>
          <ToggleButton id="mine" className={segment}>
            {msg.history.mine}
          </ToggleButton>
        </ToggleButtonGroup>
        {blocked ? (
          <p className="flex min-w-0 items-center gap-2 text-sm text-text">
            <WarningIcon aria-hidden className="size-4 shrink-0 text-warning" />
            <span className="truncate">{blockedReason}</span>
          </p>
        ) : null}
      </div>

      {h.status === 'loading' ? (
        <div aria-busy="true" aria-label={msg.common.loading} className="flex flex-col gap-0.5">
          {Array.from({ length: SKELETON_ROWS }, (_, i) => (
            <div key={i} className="flex h-14 items-center gap-3 px-2">
              <Skeleton className="size-10" />
              <div className="flex flex-1 flex-col gap-1.5">
                <Skeleton className="h-3.5 w-3/5" />
                <Skeleton className="h-3 w-1/4" />
              </div>
              <Skeleton className="h-3 w-10" />
            </div>
          ))}
        </div>
      ) : h.status === 'error' ? (
        <ErrorState title={msg.history.loadFailed} description={h.error} onRetry={h.reload} />
      ) : h.items.length === 0 ? (
        scope === 'all' ? (
          <EmptyState icon={<ClockCounterClockwiseIcon />} title={msg.history.emptyAllTitle} description={msg.history.emptyAllDescription} />
        ) : (
          <EmptyState
            icon={<ClockCounterClockwiseIcon />}
            title={msg.history.emptyMineTitle}
            description={msg.history.emptyMineDescription}
            action={
              <Button onPress={() => setScope('all')}>{msg.history.showAll}</Button>
            }
          />
        )
      ) : (
        <>
          <div ref={setList} role="presentation" onKeyDownCapture={onKeyDownCapture}>
            <TrackList aria-label={msg.history.listLabel} className="gap-3">
              {groupByDay(h.items).map((group) => (
                <GridListSection key={group.key} className="flex flex-col gap-0.5">
                  <GridListHeader className="px-2 pb-1 text-sm font-medium text-text-muted">{dayLabel(group.date, now)}</GridListHeader>
                  {group.items.map((item) => (
                    <TrackRow
                      key={item.id}
                      id={item.id}
                      title={item.title}
                      cover={item.thumbnailUrl}
                      durationMs={item.durationMs}
                      meta={<Requester member={item.requestedBy} className="w-36 shrink-0 max-md:w-24" />}
                      isPending={pending.has(item.id)}
                      onAction={blocked ? undefined : () => void add(item)}
                      trailing={
                        <>
                          <span className="w-16 shrink-0 text-right text-xs text-text-subtle tabular-nums">{formatClock(item.playedAt)}</span>
                          <LikeButton track={toTrackInput(item)} reveal />
                          <RowMenu item={item} disabled={blocked} djLocked={djLocked} onAdd={(placement) => void add(item, placement)} />
                        </>
                      }
                    />
                  ))}
                </GridListSection>
              ))}
            </TrackList>
          </div>
          {h.nextBefore !== null ? (
            <div className="flex justify-center">
              <Button variant="secondary" isPending={h.loadingMore} onPress={() => void h.loadMore()}>
                {msg.history.loadMore}
              </Button>
            </div>
          ) : null}
        </>
      )}
    </div>
  )
}
