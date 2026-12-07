import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { DotsThreeIcon, GlobeIcon, HeartIcon, MagnifyingGlassIcon, PlayIcon, PlusIcon, QueueIcon, ShuffleIcon, WarningIcon } from '@phosphor-icons/react'
import type { FavoriteTrack, PlaylistPlayOptions, PlayResult } from '@/api/client.ts'
import { useAddToPlaylist } from '@/hooks/useAddToPlaylist.tsx'
import { useFavorites } from '@/hooks/useFavorites.ts'
import { useQueueing } from '@/hooks/useQueueing.ts'
import { msg } from '@/i18n/index.ts'
import { loadFavorites } from '@/lib/favoritesStore.ts'
import { playlistMeta } from '@/lib/playlistMeta.ts'
import { sharedLine } from '@/lib/sharedLine.ts'
import { formatDate } from '@/lib/time.ts'
import { toTrackInput } from '@/lib/trackInput.ts'
import { cn } from '@/lib/utils.ts'
import type { Placement } from '@/api/client.ts'
import type { Guild } from '@/types.ts'
import { Button, EmptyState, ErrorState, FavoritesCover, HeartButton, Menu, ShareDialog, Skeleton, TrackList, TrackRow, type MenuItemDef } from '@/ui/index.ts'

export interface FavoritesPageProps {
  play: (opts?: PlaylistPlayOptions) => Promise<PlayResult | undefined>
  blockedReason: string | null
  djLocked: boolean
  onSearch: () => void
  guilds?: readonly Guild[]
}

const FOCUS_RETRY_FRAMES = 6
const rowsOf = (container: HTMLElement | null) => (container ? Array.from(container.querySelectorAll<HTMLElement>('[role="row"]')) : [])

export function FavoritesPage({ play, blockedReason, djLocked, onSearch, guilds }: FavoritesPageProps) {
  const { status, data, error, reload, unlike, setShares } = useFavorites()
  const addToPlaylist = useAddToPlaylist()
  const queueing = useQueueing({
    play: (_id, opts) => play(opts),
    blockedReason,
    djLocked,
  })
  const [shareOpen, setShareOpen] = useState(false)
  const containerRef = useRef<HTMLDivElement>(null)
  const focusFrame = useRef(0)

  useEffect(() => {
    if (status === 'ready') void loadFavorites()
    return () => cancelAnimationFrame(focusFrame.current)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  if ((status === 'idle' || status === 'loading') && !data) {
    return (
      <div aria-busy="true" aria-label={msg.common.loading} className="flex flex-col gap-6">
        <div className="flex gap-6 max-sm:flex-col">
          <Skeleton className="size-40 shrink-0" />
          <div className="flex flex-1 flex-col justify-end gap-3">
            <Skeleton className="h-7 w-48" />
            <Skeleton className="h-4 w-32" />
            <Skeleton className="h-9 w-56" />
          </div>
        </div>
        <div className="flex flex-col gap-2">
          <Skeleton className="h-14" />
          <Skeleton className="h-14" />
          <Skeleton className="h-14" />
        </div>
      </div>
    )
  }

  if (status === 'error' && !data) {
    return <ErrorState title={msg.favorites.loadFailed} description={error} onRetry={reload} />
  }

  const tracks = data?.tracks ?? []
  const trackCount = data?.trackCount ?? tracks.length
  const durationMs = data?.durationMs ?? 0
  const { blocked } = queueing
  const empty = tracks.length === 0
  const queueOff = blocked || empty
  const djOff = queueOff || djLocked

  const place = (placement: Placement) => void queueing.add('favorites', placement === 'end' ? {} : { placement })

  const headerMenu: MenuItemDef[] = [
    { id: 'next', label: msg.favorites.playNext, icon: <QueueIcon aria-hidden />, isDisabled: djOff, onAction: () => place('next') },
    { id: 'now', label: msg.favorites.playNow, icon: <PlayIcon aria-hidden />, isDisabled: djOff, onAction: () => place('now') },
    ...(guilds ? [{ id: 'share', label: msg.playlists.share, icon: <GlobeIcon aria-hidden />, separatorBefore: true, onAction: () => setShareOpen(true) }] : []),
  ]

  function refocusAfterRemoval(index: number, count: number, tries = FOCUS_RETRY_FRAMES) {
    const rows = rowsOf(containerRef.current)
    if (rows.length !== count && tries > 0) {
      focusFrame.current = requestAnimationFrame(() => refocusAfterRemoval(index, count, tries - 1))
      return
    }
    rows[Math.min(index, rows.length - 1)]?.focus()
  }

  async function removeTrack(track: FavoriteTrack, index: number) {
    const focusInside = containerRef.current?.contains(document.activeElement) ?? false
    const ok = await unlike(track.url, { undo: toTrackInput(track) })
    if (ok && focusInside) refocusAfterRemoval(index, tracks.length - 1)
  }

  function onKeyDownCapture(e: KeyboardEvent<HTMLDivElement>) {
    if (e.nativeEvent.isComposing || e.key !== 'Enter' || !e.altKey || e.ctrlKey || e.metaKey || blocked || djLocked) return
    if (!(e.target instanceof Element) || e.target.getAttribute('role') !== 'row') return
    const index = rowsOf(containerRef.current).indexOf(e.target as HTMLElement)
    const track = index >= 0 ? tracks[index] : undefined
    if (!track) return
    e.preventDefault()
    e.stopPropagation()
    void queueing.add('favorites', { trackId: track.id, placement: e.shiftKey ? 'now' : 'next' }, track.id)
  }

  const reveal = cn(
    'opacity-0 group-data-hovered:opacity-100 group-data-focus-visible:opacity-100 group-focus-within:opacity-100',
    'data-focus-visible:opacity-100 pointer-coarse:opacity-100',
  )

  return (
    <div className="flex flex-col gap-6 pb-6">
      <header className="flex gap-6 max-sm:flex-col">
        <FavoritesCover className="size-40 text-5xl" />
        <div className="flex min-w-0 flex-1 flex-col justify-end gap-3">
          <div className="flex min-w-0 flex-col gap-1">
            <h2 className="truncate text-2xl font-semibold text-text">{msg.favorites.title}</h2>
            <p className="text-sm text-text-muted tabular-nums">{playlistMeta(trackCount, durationMs)}</p>
            {(data?.sharedGuildIds?.length ?? 0) > 0 && guilds ? (
              <p className="flex min-w-0 items-center gap-1.5 text-sm text-text-muted">
                <GlobeIcon aria-hidden className="size-4 shrink-0" />
                <span className="truncate">{sharedLine(data!.sharedGuildIds!, guilds)}</span>
              </p>
            ) : null}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="primary" isDisabled={queueOff} onPress={() => place('end')}>
              <PlusIcon aria-hidden className="size-4" />
              {msg.favorites.addToQueue}
            </Button>
            <Button isDisabled={queueOff} onPress={() => void queueing.add('favorites', { shuffle: true })}>
              <ShuffleIcon aria-hidden className="size-4" />
              {msg.favorites.shuffleAdd}
            </Button>
            <Menu
              aria-label={msg.favorites.pageMenu}
              placement="bottom start"
              items={headerMenu}
              trigger={
                <Button iconOnly variant="secondary" aria-label={msg.favorites.pageMenu}>
                  <DotsThreeIcon aria-hidden weight="bold" />
                </Button>
              }
            />
            {blocked ? (
              <p className="flex min-w-0 items-center gap-2 text-sm text-text">
                <WarningIcon aria-hidden className="size-4 shrink-0 text-warning" />
                <span className="truncate">{blockedReason}</span>
              </p>
            ) : null}
          </div>
        </div>
      </header>

      {empty ? (
        <EmptyState
          icon={<HeartIcon />}
          title={msg.favorites.emptyTitle}
          description={msg.favorites.emptyDescription}
          action={
            <Button variant="primary" onPress={onSearch}>
              <MagnifyingGlassIcon aria-hidden className="size-4" />
              {msg.favorites.searchSongs}
            </Button>
          }
        />
      ) : (
        <div ref={containerRef} role="presentation" onKeyDownCapture={onKeyDownCapture}>
          <TrackList aria-label={msg.favorites.trackListLabel}>
            {tracks.map((t, i) => {
              const input = toTrackInput(t)
              const menu: MenuItemDef[] = [
                { id: 'end', label: msg.favorites.addToQueue, icon: <PlusIcon aria-hidden />, isDisabled: blocked, onAction: () => void queueing.add('favorites', { trackId: t.id }, t.id) },
                { id: 'next', label: msg.favorites.playNext, icon: <QueueIcon aria-hidden />, shortcut: 'Alt+↵', isDisabled: blocked || djLocked, onAction: () => void queueing.add('favorites', { trackId: t.id, placement: 'next' }, t.id) },
                { id: 'now', label: msg.favorites.playNow, icon: <PlayIcon aria-hidden />, shortcut: 'Alt+Shift+↵', isDisabled: blocked || djLocked, onAction: () => void queueing.add('favorites', { trackId: t.id, placement: 'now' }, t.id) },
                addToPlaylist.item([input], { separatorBefore: true }),
                { id: 'unlike', label: msg.favorites.unlikeAction, icon: <HeartIcon aria-hidden />, separatorBefore: true, onAction: () => void removeTrack(t, i) },
              ]
              return (
                <TrackRow
                  key={t.id}
                  id={t.id}
                  leading={<span className="w-6 shrink-0 text-right text-sm text-text-subtle tabular-nums">{i + 1}</span>}
                  title={t.title}
                  cover={t.thumbnailUrl || undefined}
                  durationMs={t.durationMs}
                  meta={<span className="w-28 shrink-0 text-right text-xs text-text-subtle tabular-nums max-md:hidden">{formatDate(t.likedAt)}</span>}
                  isPending={queueing.pending.has(t.id)}
                  onAction={blocked ? undefined : () => void queueing.add('favorites', { trackId: t.id }, t.id)}
                  trailing={
                    <>
                      <HeartButton liked title={t.title} onPress={() => void removeTrack(t, i)} />
                      <Menu
                        aria-label={msg.favorites.rowMenu(t.title)}
                        placement="bottom end"
                        items={menu}
                        onOpenChange={addToPlaylist.onMenuOpen}
                        trigger={
                          <Button iconOnly size="sm" variant="ghost" aria-label={msg.favorites.rowMenu(t.title)} className={cn(reveal, 'aria-expanded:opacity-100')}>
                            <DotsThreeIcon aria-hidden weight="bold" />
                          </Button>
                        }
                      />
                    </>
                  }
                />
              )
            })}
          </TrackList>
          {addToPlaylist.dialog}
        </div>
      )}
      {guilds ? (
        <ShareDialog
          isOpen={shareOpen}
          onOpenChange={setShareOpen}
          playlist={{ id: 'favorites', name: msg.favorites.title, sharedGuildIds: data?.sharedGuildIds ?? [] }}
          guilds={guilds}
          onSave={setShares}
        />
      ) : null}
    </div>
  )
}
