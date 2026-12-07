import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import {
  CaretLeftIcon,
  CopyIcon,
  DotsThreeIcon,
  GlobeIcon,
  LinkSimpleIcon,
  MagnifyingGlassIcon,
  PencilSimpleIcon,
  PlayIcon,
  PlaylistIcon,
  PlusIcon,
  QueueIcon,
  ShuffleIcon,
  TrashIcon,
  WarningIcon,
  XIcon,
} from '@phosphor-icons/react'
import { useDragAndDrop } from 'react-aria-components'
import type { PlaylistDetail, PlaylistLimits, PlaylistTrack } from '@/api/client.ts'
import { playlistOps } from '@/hooks/playlistOps.ts'
import { LikeButton } from '@/hooks/LikeButton.tsx'
import { usePlaylist, usePlaylists } from '@/hooks/usePlaylists.ts'
import { useQueueing } from '@/hooks/useQueueing.ts'
import { msg } from '@/i18n/index.ts'
import type { PlaylistSearchTarget } from '@/lib/searchTarget.ts'
import { dropToMove, moveItem, stepToMove, type Move } from '@/lib/listMove.ts'
import { formatDate } from '@/lib/time.ts'
import { toTrackInput } from '@/lib/trackInput.ts'
import { sharedLine } from '@/lib/sharedLine.ts'
import { cn } from '@/lib/utils.ts'
import {
  Button,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  Menu,
  PlaylistCover,
  PlaylistDialog,
  Skeleton,
  showToast,
  toast,
  TrackDropIndicator,
  TrackList,
  TrackRow,
  type MenuItemDef,
} from '@/ui/index.ts'
import { playlistMeta } from '@/lib/playlistMeta.ts'
import { PlaylistUrlDialog } from './PlaylistUrlDialog.tsx'
import { ShareDialog } from './ShareDialog.tsx'
import type { PlaylistHost, Placement } from './types.ts'

/** How long the "removed" toast (and so its Undo) stays, unless hovered or focused. */
export const REMOVE_UNDO_MS = 5000
/** How many animation frames to wait for the list to render before moving focus anyway. */
const FOCUS_RETRY_FRAMES = 10
/** The drag payload type: only this list understands it. */
const DRAG_TYPE = 'application/x-dcdj-playlist-row'

export interface PlaylistDetailPageProps {
  playlistId: string
  host: PlaylistHost
  /** Back to the playlists page (also where a deleted playlist goes). */
  onBack: () => void
  /** Opens a playlist's page (a copy). */
  onOpen: (playlistId: string) => void
  /** Opens the search palette in playlist mode, adding to this playlist (the empty state's button and the page menu's item). */
  onSearch: (target: PlaylistSearchTarget) => void
}

/** The playlist's page: header with the queueing buttons, then its songs (drag or Ctrl+Up/Down to reorder). */
export function PlaylistDetailPage({ playlistId, host, onBack, onOpen, onSearch }: PlaylistDetailPageProps) {
  const pl = usePlaylist(playlistId)
  const { data: view } = usePlaylists()

  if (pl.status === 'not-found') {
    return (
      <ErrorState
        title={msg.playlists.notFoundTitle}
        description={msg.playlists.notFoundDescription}
        action={
          <Button variant="primary" onPress={onBack}>
            {msg.playlists.backToList}
          </Button>
        }
      />
    )
  }
  if (!pl.data) {
    if (pl.status === 'error') return <ErrorState title={msg.playlists.loadFailed} description={pl.error} onRetry={pl.reload} />
    return (
      <div aria-busy="true" aria-label={msg.common.loading} className="flex flex-col gap-4">
        <div className="flex gap-6">
          <Skeleton className="size-40" />
          <div className="flex flex-1 flex-col gap-2 pt-2">
            <Skeleton className="h-7 w-1/3" />
            <Skeleton className="h-4 w-1/5" />
          </div>
        </div>
        <Skeleton className="h-14" />
        <Skeleton className="h-14" />
      </div>
    )
  }
  return <Loaded key={pl.data.id} playlist={pl.data} limits={view?.limits} host={host} onBack={onBack} onOpen={onOpen} onSearch={onSearch} />
}

/** Rows only: a drop indicator is also a `row` while something is being dragged. */
const rowsOf = (container: HTMLElement | null) => (container ? Array.from(container.querySelectorAll<HTMLElement>('[role="row"]:not(.drop-indicator)')) : [])

type Dialog = 'edit' | 'delete' | 'url' | 'share' | null

function Loaded({ playlist, limits, host, onBack, onOpen, onSearch }: Omit<PlaylistDetailPageProps, 'playlistId'> & { playlist: PlaylistDetail; limits?: PlaylistLimits }) {
  const queueing = useQueueing(host)
  const { blocked } = queueing
  const empty = playlist.tracks.length === 0
  const queueOff = blocked || empty
  const djOff = queueOff || host.djLocked
  const [dialog, setDialog] = useState<Dialog>(null)
  const [deleting, setDeleting] = useState(false)
  const [removing, setRemoving] = useState<ReadonlySet<string>>(new Set())
  const containerRef = useRef<HTMLDivElement>(null)

  // ---- the order on screen: the server's, unless a reorder is waiting to be confirmed ----
  const [local, setLocal] = useState<PlaylistTrack[] | null>(null)
  const tracks = local ?? playlist.tracks
  const latest = useRef(tracks)
  useLayoutEffect(() => {
    latest.current = tracks
  })
  /** Moves go to the server one after another, so each `to` means what it meant when it was made. */
  const chain = useRef<Promise<void>>(Promise.resolve())
  const inFlight = useRef(0)
  const failed = useRef(false)
  const focusFrame = useRef(0)
  useEffect(() => () => cancelAnimationFrame(focusFrame.current), [])

  /** After a keyboard move the row is at its new index once the DOM says so (its title sits there). */
  function refocusRow(index: number, title: string, tries = FOCUS_RETRY_FRAMES) {
    const row = rowsOf(containerRef.current)[index]
    if (!row?.textContent?.includes(title) && tries > 0) {
      focusFrame.current = requestAnimationFrame(() => refocusRow(index, title, tries - 1))
      return
    }
    if (row && !row.contains(document.activeElement)) row.focus()
  }

  /** Reorder: show it now, tell the server, and when the last move is done read the server's order back (also what undoes a refused one). */
  function reorder(move: Move, focus: boolean) {
    const before = latest.current
    const moved = before[move.from - 1]
    if (!moved) return
    const after = moveItem(before, move.from - 1, move.to - 1)
    latest.current = after // a second key press can arrive before React has rendered this one
    setLocal(after)
    if (focus) refocusRow(move.to - 1, moved.title)
    inFlight.current++
    chain.current = chain.current.then(async () => {
      // After a refused move the ones queued behind it were made for an order that never happened: skip them.
      if (!failed.current && !(await playlistOps.moveTrack(playlist.id, moved.id, move.to))) failed.current = true
      if (--inFlight.current > 0) return
      failed.current = false
      await playlistOps.refresh(playlist.id)
      setLocal(null)
    })
  }

  const { dragAndDropHooks } = useDragAndDrop({
    getItems: (keys) => [...keys].map((key) => ({ [DRAG_TYPE]: String(key) })),
    renderDropIndicator: (target) => <TrackDropIndicator target={target} />,
    onReorder: (e) => {
      const { target } = e
      if (target.dropPosition === 'on') return
      const list = latest.current
      const from = list.findIndex((t) => t.id === [...e.keys][0])
      const to = list.findIndex((t) => t.id === target.key)
      const move = dropToMove(list.length, from, to, target.dropPosition)
      if (move) reorder(move, false)
    },
  })

  // Capture phase: the list moves focus on a bare arrow key and would also take Ctrl+arrow, and treats Alt+Enter as Enter.
  function onKeyDownCapture(e: KeyboardEvent<HTMLElement>) {
    if (e.nativeEvent.isComposing || !(e.target instanceof Element)) return
    if (e.key === 'Enter' && e.altKey && !e.ctrlKey && !e.metaKey) {
      // Only on the row itself, not on its buttons. Alt+Enter plays next, Alt+Shift+Enter plays now.
      if (e.target.getAttribute('role') !== 'row') return
      e.preventDefault()
      e.stopPropagation()
      const track = latest.current[rowsOf(containerRef.current).indexOf(e.target as HTMLElement)]
      if (track) void queueing.add(playlist.id, { trackId: track.id, placement: e.shiftKey ? 'now' : 'next' })
      return
    }
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      const row = e.target.closest('[role="row"]')
      const index = row ? rowsOf(containerRef.current).indexOf(row as HTMLElement) : -1
      if (index < 0) return
      // Ours either way: neither the list's navigation nor a global shortcut should also act on it.
      e.preventDefault()
      e.stopPropagation()
      const move = stepToMove(latest.current.length, index, e.key === 'ArrowUp' ? -1 : 1)
      if (move) reorder(move, true)
    }
  }

  // ---- remove, with undo ----
  async function remove(track: PlaylistTrack) {
    if (removing.has(track.id) || inFlight.current > 0) return
    const index = latest.current.findIndex((t) => t.id === track.id)
    const focusIndex = containerRef.current?.contains(document.activeElement) ? index : null
    setRemoving((s) => new Set(s).add(track.id))
    const ok = await playlistOps.removeTrack(playlist.id, track.id)
    setRemoving((s) => {
      const next = new Set(s)
      next.delete(track.id)
      return next
    })
    if (!ok) return
    showToast({ message: msg.playlists.removed, tone: 'success', action: { label: msg.playlists.undo, onAction: () => void undoRemove(track, index + 1) } }, REMOVE_UNDO_MS)
    if (focusIndex !== null) refocusAfterRemoval(focusIndex, playlist.tracks.length - 1)
  }

  async function undoRemove(track: PlaylistTrack, position: number) {
    if (await playlistOps.restoreTrack(playlist.id, track, position)) toast.success(msg.playlists.restored)
  }

  /** The removed row's neighbour takes focus (or the page when it was the last), once the list shows one row fewer. */
  function refocusAfterRemoval(index: number, count: number, tries = FOCUS_RETRY_FRAMES) {
    const rows = rowsOf(containerRef.current)
    if (rows.length !== count && tries > 0) {
      focusFrame.current = requestAnimationFrame(() => refocusAfterRemoval(index, count, tries - 1))
      return
    }
    rows[Math.min(index, rows.length - 1)]?.focus()
  }

  // ---- header actions ----
  async function confirmDelete() {
    setDeleting(true)
    const ok = await playlistOps.remove(playlist.id)
    setDeleting(false)
    if (ok) {
      setDialog(null)
      toast.success(msg.playlists.deleted(playlist.name))
      onBack()
    }
  }

  async function duplicate() {
    const copy = await playlistOps.duplicate(playlist.id)
    if (copy) showToast({ message: msg.playlists.duplicated(copy.name), tone: 'success', action: { label: msg.playlists.open, onAction: () => onOpen(copy.id) } })
  }

  const place = (placement: Placement) => void queueing.add(playlist.id, placement === 'end' ? {} : { placement })
  const searchAndAdd = () => onSearch({ kind: 'playlist', id: playlist.id, name: playlist.name })
  const headerMenu: MenuItemDef[] = [
    { id: 'next', label: msg.playlists.playNext, icon: <QueueIcon aria-hidden />, isDisabled: djOff, onAction: () => place('next') },
    { id: 'now', label: msg.playlists.playNow, icon: <PlayIcon aria-hidden />, isDisabled: djOff, onAction: () => place('now') },
    { id: 'search', label: msg.playlists.searchAndAdd, icon: <MagnifyingGlassIcon aria-hidden />, separatorBefore: true, onAction: searchAndAdd },
    { id: 'url', label: msg.playlists.addFromUrl, icon: <LinkSimpleIcon aria-hidden />, onAction: () => setDialog('url') },
    { id: 'share', label: msg.playlists.share, icon: <GlobeIcon aria-hidden />, separatorBefore: true, onAction: () => setDialog('share') },
    { id: 'edit', label: msg.playlists.edit, icon: <PencilSimpleIcon aria-hidden />, onAction: () => setDialog('edit') },
    { id: 'duplicate', label: msg.playlists.duplicate, icon: <CopyIcon aria-hidden />, onAction: () => void duplicate() },
    { id: 'delete', label: msg.playlists.delete, icon: <TrashIcon aria-hidden />, tone: 'danger', onAction: () => setDialog('delete') },
  ]

  const room = limits ? Math.max(0, limits.maxPlaylistSize - playlist.trackCount) : 0
  const reveal = cn(
    'opacity-0 group-data-hovered:opacity-100 group-data-focus-visible:opacity-100 group-focus-within:opacity-100',
    'data-focus-visible:opacity-100 pointer-coarse:opacity-100',
  )
  return (
    <div className="flex flex-col gap-6 pb-6">
      <div className="flex flex-col gap-3">
        <div>
          <Button variant="ghost" size="sm" onPress={onBack} className="-ml-2">
            <CaretLeftIcon aria-hidden className="size-4" />
            {msg.playlists.title}
          </Button>
        </div>
        <header className="flex gap-6 max-sm:flex-col">
          <PlaylistCover covers={playlist.covers} className="size-40" />
          <div className="flex min-w-0 flex-1 flex-col justify-end gap-3">
            <div className="flex min-w-0 flex-col gap-1">
              <h2 className="truncate text-2xl font-semibold text-text" title={playlist.name}>
                {playlist.name}
              </h2>
              {playlist.description ? <p className="line-clamp-3 text-md whitespace-pre-line text-text-muted">{playlist.description}</p> : null}
              <p className="text-sm text-text-muted tabular-nums">{playlistMeta(playlist.trackCount, playlist.durationMs)}</p>
              {playlist.sharedGuildIds.length > 0 ? (
                <p className="flex min-w-0 items-center gap-1.5 text-sm text-text-muted">
                  <GlobeIcon aria-hidden className="size-4 shrink-0" />
                  <span className="truncate">{sharedLine(playlist.sharedGuildIds, host.guilds)}</span>
                </p>
              ) : null}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="primary" isDisabled={queueOff} onPress={() => place('end')}>
                <PlusIcon aria-hidden className="size-4" />
                {msg.playlists.addToQueue}
              </Button>
              <Button isDisabled={queueOff} onPress={() => void queueing.add(playlist.id, { shuffle: true })}>
                <ShuffleIcon aria-hidden className="size-4" />
                {msg.playlists.shuffleAdd}
              </Button>
              <Menu
                aria-label={msg.playlists.pageMenu}
                placement="bottom start"
                items={headerMenu}
                trigger={
                  <Button iconOnly variant="secondary" aria-label={msg.playlists.pageMenu}>
                    <DotsThreeIcon aria-hidden weight="bold" />
                  </Button>
                }
              />
              {blocked ? (
                <p className="flex min-w-0 items-center gap-2 text-sm text-text">
                  <WarningIcon aria-hidden className="size-4 shrink-0 text-warning" />
                  <span className="truncate">{host.blockedReason}</span>
                </p>
              ) : null}
            </div>
          </div>
        </header>
      </div>

      {empty ? (
        <EmptyState
          icon={<PlaylistIcon />}
          title={msg.playlists.emptyPlaylistTitle}
          description={msg.playlists.emptyPlaylistDescription}
          action={
            <Button variant="primary" onPress={searchAndAdd}>
              <MagnifyingGlassIcon aria-hidden className="size-4" />
              {msg.playlists.searchSongs}
            </Button>
          }
        />
      ) : (
        <div ref={containerRef} role="presentation" onKeyDownCapture={onKeyDownCapture}>
          <TrackList aria-label={msg.playlists.trackListLabel(playlist.name)} dragAndDropHooks={dragAndDropHooks}>
            {tracks.map((t, i) => {
              const menu: MenuItemDef[] = [
                { id: 'end', label: msg.playlists.addToQueue, icon: <PlusIcon aria-hidden />, isDisabled: blocked, onAction: () => void queueing.add(playlist.id, { trackId: t.id }) },
                { id: 'next', label: msg.playlists.playNext, icon: <QueueIcon aria-hidden />, shortcut: 'Alt+↵', isDisabled: blocked || host.djLocked, onAction: () => void queueing.add(playlist.id, { trackId: t.id, placement: 'next' }) },
                { id: 'now', label: msg.playlists.playNow, icon: <PlayIcon aria-hidden />, shortcut: 'Alt+Shift+↵', isDisabled: blocked || host.djLocked, onAction: () => void queueing.add(playlist.id, { trackId: t.id, placement: 'now' }) },
                { id: 'remove', label: msg.playlists.removeFromPlaylist, icon: <XIcon aria-hidden />, separatorBefore: true, onAction: () => void remove(t) },
              ]
              return (
                <TrackRow
                  key={t.id}
                  id={t.id}
                  leading={<span className="w-6 shrink-0 text-right text-sm text-text-subtle tabular-nums">{i + 1}</span>}
                  dragHandle={{ label: msg.playlists.dragHandle(t.title) }}
                  title={t.title}
                  cover={t.thumbnailUrl || undefined}
                  durationMs={t.durationMs}
                  meta={<span className="w-28 shrink-0 text-right text-xs text-text-subtle tabular-nums max-md:hidden">{formatDate(t.addedAt)}</span>}
                  isPending={queueing.pending.has(t.id) || removing.has(t.id)}
                  onAction={blocked ? undefined : () => void queueing.add(playlist.id, { trackId: t.id })}
                  trailing={
                    <>
                      <LikeButton track={toTrackInput(t)} reveal />
                      <Menu
                        aria-label={msg.playlists.rowMenu(t.title)}
                        placement="bottom end"
                        items={menu}
                        trigger={
                          <Button iconOnly size="sm" variant="ghost" aria-label={msg.playlists.rowMenu(t.title)} className={cn(reveal, 'aria-expanded:opacity-100')}>
                            <DotsThreeIcon aria-hidden weight="bold" />
                          </Button>
                        }
                      />
                      <Button iconOnly size="sm" variant="ghost" aria-label={msg.playlists.remove(t.title)} isPending={removing.has(t.id)} onPress={() => void remove(t)} className={cn(reveal, 'data-pending:opacity-100')}>
                        <XIcon aria-hidden />
                      </Button>
                    </>
                  }
                />
              )
            })}
          </TrackList>
        </div>
      )}

      <PlaylistDialog
        isOpen={dialog === 'edit'}
        onOpenChange={(open) => !open && setDialog(null)}
        title={msg.playlists.dialog.editTitle}
        confirmLabel={msg.playlists.dialog.save}
        initialName={playlist.name}
        initialDescription={playlist.description}
        onSubmit={async ({ name, description }) => (await playlistOps.update(playlist.id, { name, description })) !== undefined}
      />
      <ShareDialog isOpen={dialog === 'share'} onOpenChange={(open) => !open && setDialog(null)} playlist={playlist} guilds={host.guilds} />
      <PlaylistUrlDialog
        isOpen={dialog === 'url'}
        onOpenChange={(open) => !open && setDialog(null)}
        mode="add"
        room={room}
        spotifyEnabled={host.spotifyEnabled}
        onSubmit={async (url) => {
          const done = await playlistOps.addTracks(playlist.id, { url })
          if (!done) return false
          toast.success(msg.playlists.addedFromUrl(playlist.name, done.added, done.skipped + done.duplicates))
          return true
        }}
      />
      <ConfirmDialog
        isOpen={dialog === 'delete'}
        onOpenChange={(open) => !open && setDialog(null)}
        title={msg.playlists.deleteTitle(playlist.name)}
        description={msg.playlists.deleteDescription(playlist.trackCount)}
        confirmLabel={msg.playlists.deleteConfirm}
        tone="danger"
        isPending={deleting}
        onConfirm={() => void confirmDelete()}
      />
    </div>
  )
}
