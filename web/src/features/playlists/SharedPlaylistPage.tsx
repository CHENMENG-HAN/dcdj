import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { CaretLeftIcon, CopyIcon, DotsThreeIcon, PlayIcon, PlaylistIcon, PlusIcon, QueueIcon, ShuffleIcon, WarningIcon } from '@phosphor-icons/react'
import type { PlaylistTrack, SharedPlaylistDetail } from '@/api/client.ts'
import { playlistOps } from '@/hooks/playlistOps.ts'
import { useAddToPlaylist } from '@/hooks/useAddToPlaylist.tsx'
import { LikeButton } from '@/hooks/LikeButton.tsx'
import { useQueueing } from '@/hooks/useQueueing.ts'
import { useSharedPlaylist } from '@/hooks/useShared.ts'
import { msg } from '@/i18n/index.ts'
import { playlistMeta } from '@/lib/playlistMeta.ts'
import { formatDate } from '@/lib/time.ts'
import { toTrackInput } from '@/lib/trackInput.ts'
import { cn } from '@/lib/utils.ts'
import { Button, EmptyState, ErrorState, FavoritesCover, Menu, PlaylistCover, Requester, Skeleton, showToast, TrackList, TrackRow, type MenuItemDef } from '@/ui/index.ts'
import type { PlaylistHost, Placement } from './types.ts'

export interface SharedPlaylistPageProps {
  playlistId: string
  host: PlaylistHost
  /** Back to the playlists page. */
  onBack: () => void
  /** Opens one of the viewer's own playlists: a copy that was just made, or this one when it turns out to be the viewer's. `replace` swaps the current history entry. */
  onOpenOwn: (playlistId: string, options?: { replace?: boolean }) => void
  /** Opens the viewer's own favorites page when `mine && kind === 'favorites'`. */
  onOpenFavorites?: (options?: { replace?: boolean }) => void
}

/** A playlist somebody shared to this server (docs/features/playlists-and-favorites.md): the owner's page without anything that edits it. */
export function SharedPlaylistPage({ playlistId, host, onBack, onOpenOwn, onOpenFavorites }: SharedPlaylistPageProps) {
  const pl = useSharedPlaylist(host.guildId, playlistId)
  const mine = pl.data?.mine === true
  const isFav = pl.data?.kind === 'favorites'

  // The viewer's own playlist (or favorites) has its own, editable page.
  useEffect(() => {
    if (!mine) return
    if (isFav && onOpenFavorites) onOpenFavorites({ replace: true })
    else onOpenOwn(playlistId, { replace: true })
  }, [mine, isFav, playlistId, onOpenOwn, onOpenFavorites])

  if (pl.status === 'not-found') {
    return (
      <ErrorState
        title={msg.playlists.notFoundTitle}
        description={msg.playlists.sharedNotFoundDescription}
        action={
          <Button variant="primary" onPress={onBack}>
            {msg.playlists.backToList}
          </Button>
        }
      />
    )
  }
  if (!pl.data || mine) {
    if (pl.status === 'error') return <ErrorState title={msg.playlists.sharedLoadFailed} description={pl.error} onRetry={pl.reload} />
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
  return <Loaded key={pl.data.id} playlist={pl.data} host={host} onBack={onBack} onOpenOwn={onOpenOwn} />
}

/** Rows only: a drop indicator is also a `row` while something is being dragged. */
const rowsOf = (container: HTMLElement | null) => (container ? Array.from(container.querySelectorAll<HTMLElement>('[role="row"]')) : [])

/** Adding to the queue needs control of the player; "add to playlist" does not. */
function RowMenu({ track, blocked, djLocked, onAdd }: { track: PlaylistTrack; blocked: boolean; djLocked: boolean; onAdd: (placement: Placement) => void }) {
  const playlists = useAddToPlaylist()
  const items: MenuItemDef[] = [
    { id: 'end', label: msg.playlists.addToQueue, icon: <PlusIcon aria-hidden />, isDisabled: blocked, onAction: () => onAdd('end') },
    { id: 'next', label: msg.playlists.playNext, icon: <QueueIcon aria-hidden />, shortcut: 'Alt+↵', isDisabled: blocked || djLocked, onAction: () => onAdd('next') },
    { id: 'now', label: msg.playlists.playNow, icon: <PlayIcon aria-hidden />, shortcut: 'Alt+Shift+↵', isDisabled: blocked || djLocked, onAction: () => onAdd('now') },
    playlists.item([{ title: track.title, url: track.url, durationMs: track.durationMs, thumbnailUrl: track.thumbnailUrl }], { separatorBefore: true }),
  ]
  return (
    <>
      <Menu
        aria-label={msg.playlists.rowMenu(track.title)}
        placement="bottom end"
        items={items}
        onOpenChange={playlists.onMenuOpen}
        trigger={
          <Button
            iconOnly
            size="sm"
            variant="ghost"
            aria-label={msg.playlists.rowMenu(track.title)}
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

function Loaded({ playlist, host, onBack, onOpenOwn }: Omit<SharedPlaylistPageProps, 'playlistId'> & { playlist: SharedPlaylistDetail }) {
  const queueing = useQueueing(host)
  const { blocked } = queueing
  const empty = playlist.tracks.length === 0
  const queueOff = blocked || empty
  const djOff = queueOff || host.djLocked
  const containerRef = useRef<HTMLDivElement>(null)
  const [copying, setCopying] = useState(false)

  // Capture phase: the list treats Alt+Enter as Enter. Only on the row itself, not on its buttons.
  function onKeyDownCapture(e: KeyboardEvent<HTMLElement>) {
    if (e.key !== 'Enter' || !e.altKey || e.ctrlKey || e.metaKey || e.nativeEvent.isComposing) return
    if (!(e.target instanceof Element) || e.target.getAttribute('role') !== 'row') return
    e.preventDefault()
    e.stopPropagation()
    const track = playlist.tracks[rowsOf(containerRef.current).indexOf(e.target as HTMLElement)]
    if (track) void queueing.add(playlist.id, { trackId: track.id, placement: e.shiftKey ? 'now' : 'next' })
  }

  async function copy() {
    if (copying) return
    setCopying(true)
    try {
      const made = await playlistOps.copyShared(host.guildId, playlist.id)
      if (made) showToast({ message: msg.playlists.copied(made.skipped), tone: 'success', action: { label: msg.playlists.open, onAction: () => onOpenOwn(made.id) } })
    } finally {
      setCopying(false)
    }
  }

  const isFav = playlist.kind === 'favorites'
  const displayName = isFav ? msg.favorites.title : playlist.name

  const place = (placement: Placement) => void queueing.add(playlist.id, placement === 'end' ? {} : { placement })
  const headerMenu: MenuItemDef[] = [
    { id: 'next', label: msg.playlists.playNext, icon: <QueueIcon aria-hidden />, isDisabled: djOff, onAction: () => place('next') },
    { id: 'now', label: msg.playlists.playNow, icon: <PlayIcon aria-hidden />, isDisabled: djOff, onAction: () => place('now') },
    { id: 'copy', label: msg.playlists.copyToMine, icon: <CopyIcon aria-hidden />, separatorBefore: true, isDisabled: copying, onAction: () => void copy() },
  ]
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
          {isFav ? <FavoritesCover className="size-40 text-5xl" /> : <PlaylistCover covers={playlist.covers} className="size-40" />}
          <div className="flex min-w-0 flex-1 flex-col justify-end gap-3">
            <div className="flex min-w-0 flex-col gap-1">
              <h2 className="truncate text-2xl font-semibold text-text" title={displayName}>
                {displayName}
              </h2>
              {playlist.description ? <p className="line-clamp-3 text-md whitespace-pre-line text-text-muted">{playlist.description}</p> : null}
              <Requester member={playlist.owner} />
              <p className="text-sm text-text-muted tabular-nums">{playlistMeta(playlist.trackCount, playlist.durationMs)}</p>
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
        <EmptyState icon={<PlaylistIcon />} title={msg.playlists.emptyPlaylistTitle} />
      ) : (
        <div ref={containerRef} role="presentation" onKeyDownCapture={onKeyDownCapture}>
          <TrackList aria-label={msg.playlists.trackListLabel(displayName)}>
            {playlist.tracks.map((t, i) => (
              <TrackRow
                key={t.id}
                id={t.id}
                leading={<span className="w-6 shrink-0 text-right text-sm text-text-subtle tabular-nums">{i + 1}</span>}
                title={t.title}
                cover={t.thumbnailUrl || undefined}
                durationMs={t.durationMs}
                meta={<span className="w-28 shrink-0 text-right text-xs text-text-subtle tabular-nums max-md:hidden">{formatDate(t.addedAt)}</span>}
                isPending={queueing.pending.has(t.id)}
                onAction={blocked ? undefined : () => void queueing.add(playlist.id, { trackId: t.id })}
                trailing={
                  <>
                    <LikeButton track={toTrackInput(t)} reveal />
                    <RowMenu track={t} blocked={blocked} djLocked={host.djLocked} onAdd={(placement) => void queueing.add(playlist.id, { trackId: t.id, ...(placement === 'end' ? {} : { placement }) })} />
                  </>
                }
              />
            ))}
          </TrackList>
        </div>
      )}
    </div>
  )
}
