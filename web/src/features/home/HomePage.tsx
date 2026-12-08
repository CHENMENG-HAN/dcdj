import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react'
import { ArrowCounterClockwiseIcon, DotsThreeIcon, EyeIcon, HouseIcon, PlayIcon, PlusIcon, QueueIcon, WarningIcon } from '@phosphor-icons/react'
import type { HomeView, Placement, PlaylistPlayOptions, PlayResult } from '@/api/client.ts'
import { useAddToPlaylist } from '@/hooks/useAddToPlaylist.tsx'
import { LikeButton } from '@/hooks/LikeButton.tsx'
import { useFavorites } from '@/hooks/useFavorites.ts'
import { useQueueing, type QueueingHost } from '@/hooks/useQueueing.ts'
import { useRadioStations } from '@/hooks/useRadioStations.ts'
import { useRemote } from '@/hooks/useRemote.ts'
import { msg } from '@/i18n/index.ts'
import { addedMessage } from '@/lib/addedMessage.ts'
import {
  DEFAULT_HOME_SECTIONS,
  dropSectionInOrder,
  isDefaultHomeSections,
  isHomeSectionId,
  moveSectionInOrder,
  readHomeSections,
  rememberHomeSections,
  subscribeHomeSections,
  type HomeSectionId,
} from '@/lib/homeSectionsPref.ts'
import { pushPrefs } from '@/lib/prefsSync.ts'
import { queueRequestedBy } from '@/lib/requester.ts'
import { formatRelative } from '@/lib/time.ts'
import { toTrackInput } from '@/lib/trackInput.ts'
import { cn } from '@/lib/utils.ts'
import type { ChartTrack, Guild, HistoryItem, Resumable, Track } from '@/types.ts'
import { Button, CardRow, Cover, EmptyState, ErrorState, FavoritesCover, Menu, PlaylistCard, RadioCard, Requester, ResumeBanner, ShareDialog, Skeleton, SongCard, toast, type CardRowReorder } from '@/ui/index.ts'

export interface HomePageProps {
  /** The home page's rows (the session's `home` action). */
  load: (signal: AbortSignal) => Promise<HomeView>
  /** Changes when a new track starts (its id): the rows are fetched again, silently, so "recently played" is current. */
  refreshKey: string | null
  /** Queues playlists; the permission and DJ state decide what is on. */
  host: QueueingHost & { guilds?: readonly Guild[] }
  /** Adds a history entry again; resolves undefined when it failed (already toasted). */
  playHistory: (entryId: string, placement?: Placement) => Promise<PlayResult | undefined>
  /** Adds a ranked song again by its url; resolves undefined when it failed (already toasted). */
  playChart: (url: string, placement?: Placement) => Promise<PlayResult | undefined>
  /** Queues a liked song (from the favorites row); optional for callers/tests without it. */
  playFavorites?: (opts?: PlaylistPlayOptions) => Promise<PlayResult | undefined>
  /** The track playing now, for the compact card at the top. */
  current: Track | null
  paused: boolean
  /** A saved queue the viewer can bring back: replaces the now-playing card (same banner as the queue page). */
  resume?: { resumable: Resumable; blockedReason: string | null; onResume: () => Promise<unknown>; onDiscard: () => Promise<unknown> }
  onOpenQueue: () => void
  /** Opens one of the viewer's own playlists (also the viewer's shared ones). */
  onOpenPlaylist: (playlistId: string) => void
  /** Opens a playlist somebody else shared to this server. */
  onOpenShared: (playlistId: string) => void
  onOpenPlaylists: () => void
  onOpenFavorites?: () => void
  onOpenHistory: () => void
  onOpenCharts: () => void
  /** The empty state's button. */
  onSearch: () => void
  /** The server's radio: the station on air (null when off) and how to switch it. Omitted hides the radio row. */
  radio?: { stationId: string | null; onSelect: (stationId: string | null) => void }
}

/** The compact "now playing" card: where the queue is one press away. */
function NowPlaying({ current, paused, onOpenQueue }: { current: Track; paused: boolean; onOpenQueue: () => void }) {
  return (
    <section aria-label={msg.queue.nowPlaying} className="flex items-center gap-4 rounded-lg border border-border bg-surface-1 p-3">
      <Cover src={current.thumbnailUrl} className="size-14" />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-accent-text">{paused ? msg.queue.paused : msg.queue.nowPlaying}</p>
        <h2 className="truncate text-md font-semibold text-text" title={current.title}>
          {current.title}
        </h2>
        <p className="truncate text-sm text-text-muted">{[current.channel, queueRequestedBy(current.requestedBy)].filter(Boolean).join(' · ')}</p>
      </div>
      <Button onPress={onOpenQueue}>{msg.home.openQueue}</Button>
    </section>
  )
}

/** The "more" menu of a song card: adding needs control of the player, "add to playlist" does not. */
function SongMenu({ item, disabled, djLocked, onAdd }: { item: Pick<HistoryItem, 'title' | 'url' | 'durationMs' | 'thumbnailUrl'>; disabled: boolean; djLocked: boolean; onAdd: (placement: Placement) => void }) {
  const playlists = useAddToPlaylist()
  return (
    <>
      <Menu
        aria-label={msg.history.rowMenu(item.title)}
        placement="bottom end"
        onOpenChange={playlists.onMenuOpen}
        items={[
          { id: 'end', label: msg.history.addToQueue, icon: <PlusIcon aria-hidden />, isDisabled: disabled, onAction: () => onAdd('end') },
          { id: 'next', label: msg.history.playNext, icon: <QueueIcon aria-hidden />, isDisabled: disabled || djLocked, onAction: () => onAdd('next') },
          { id: 'now', label: msg.history.playNow, icon: <PlayIcon aria-hidden />, isDisabled: disabled || djLocked, onAction: () => onAdd('now') },
          playlists.item([toTrackInput(item)], { separatorBefore: true }),
        ]}
        trigger={
          <Button
            iconOnly
            size="sm"
            variant="secondary"
            aria-label={msg.history.rowMenu(item.title)}
            className={cn(
              'bg-overlay/80 backdrop-blur-sm',
              'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 aria-expanded:opacity-100 data-focus-visible:opacity-100 pointer-coarse:opacity-100',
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

function RowsSkeleton() {
  return (
    <div role="status" aria-busy="true" aria-label={msg.common.loading} className="flex flex-col gap-6">
      {[0, 1].map((row) => (
        <div key={row} className="flex flex-col gap-2">
          <Skeleton className="h-5 w-40" />
          <div className="flex gap-2 overflow-hidden">
            {Array.from({ length: 5 }, (_, i) => (
              <div key={i} className="flex w-40 shrink-0 flex-col gap-2 p-2">
                <Skeleton className="aspect-square w-full" />
                <Skeleton className="h-3.5 w-3/5" />
                <Skeleton className="h-3 w-2/5" />
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  )
}

/**
 * A server's home page (docs/features/charts-and-history.md): the track playing now, then rows of cards (YT Music style):
 * liked songs, playlists shared to the server, the viewer's own playlists, this week's most played songs, recently played. A row with nothing
 * in it is not shown.
 */
export function HomePage({ load, refreshKey, host, playHistory, playChart, playFavorites, current, paused, resume, onOpenQueue, onOpenPlaylist, onOpenShared, onOpenPlaylists, onOpenFavorites, onOpenHistory, onOpenCharts, onSearch, radio }: HomePageProps) {
  const home = useRemote(load, 'home', refreshKey)
  const favStore = useFavorites()
  const allStations = useRadioStations()
  const stations = radio ? allStations : []
  const queueing = useQueueing(host)
  const favQueueing = useQueueing({
    play: (_id, opts) => (playFavorites ? playFavorites(opts) : Promise.resolve(undefined)),
    blockedReason: host.blockedReason,
    djLocked: host.djLocked,
  })
  const [shareFavOpen, setShareFavOpen] = useState(false)
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set())
  const sectionPrefs = useSyncExternalStore(subscribeHomeSections, readHomeSections, () => DEFAULT_HOME_SECTIONS)
  const [draggingId, setDraggingId] = useState<HomeSectionId | null>(null)
  const [dropTarget, setDropTarget] = useState<{ id: HomeSectionId; position: 'before' | 'after' } | null>(null)
  // "5 minutes ago" follows the clock while the page stays open (the data itself is fetched again when a track starts and when the window is focused).
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 60_000)
    return () => clearInterval(id)
  }, [])
  const { blocked } = queueing

  async function addRecent(item: HistoryItem, placement: Placement = 'end') {
    if (blocked || pending.has(item.id)) return
    if (host.djLocked && placement !== 'end') return
    setPending((p) => new Set(p).add(item.id))
    try {
      const result = await playHistory(item.id, placement)
      if (result) toast.success(addedMessage(result, placement))
    } finally {
      setPending((p) => {
        const next = new Set(p)
        next.delete(item.id)
        return next
      })
    }
  }

  async function addChart(item: ChartTrack, placement: Placement = 'end') {
    const key = `chart:${item.url}`
    if (blocked || pending.has(key)) return
    if (host.djLocked && placement !== 'end') return
    setPending((p) => new Set(p).add(key))
    try {
      const result = await playChart(item.url, placement)
      if (result) toast.success(addedMessage(result, placement))
    } finally {
      setPending((p) => {
        const next = new Set(p)
        next.delete(key)
        return next
      })
    }
  }

  async function addFavorite(item: { id: string }, placement: Placement = 'end') {
    const key = `fav:${item.id}`
    if (blocked || !playFavorites || pending.has(key)) return
    if (host.djLocked && placement !== 'end') return
    setPending((p) => new Set(p).add(key))
    try {
      const result = await playFavorites({ trackId: item.id, ...(placement === 'end' ? {} : { placement }) })
      if (result) toast.success(addedMessage(result, placement))
    } finally {
      setPending((p) => {
        const next = new Set(p)
        next.delete(key)
        return next
      })
    }
  }

  const data = home.data
  const favorites = favStore.data !== undefined ? favStore.data.tracks.slice(0, 12) : (data?.favorites ?? [])
  const favCount = favStore.data?.trackCount ?? favorites.length
  const favDurationMs = favStore.data?.durationMs ?? favorites.reduce((sum, t) => sum + t.durationMs, 0)
  const favSharedGuildIds = favStore.data?.sharedGuildIds ?? []
  const showPinnedFavorites = Boolean(onOpenFavorites) && ((data?.mine.length ?? 0) > 0 || favCount > 0)
  const empty =
    data !== undefined &&
    stations.length === 0 &&
    favorites.length === 0 &&
    !showPinnedFavorites &&
    (data.charts?.length ?? 0) === 0 &&
    data.shared.length === 0 &&
    data.mine.length === 0 &&
    data.recent.length === 0

  let rows
  if (home.status === 'error') {
    rows = <ErrorState title={msg.home.loadFailed} description={home.error} onRetry={home.reload} />
  } else if (!data) {
    rows = <RowsSkeleton />
  } else if (empty) {
    rows = (
      <EmptyState
        icon={<HouseIcon />}
        title={msg.home.emptyTitle}
        description={msg.home.emptyDescription}
        action={
          <Button variant="primary" onPress={onSearch}>
            {msg.home.searchSongs}
          </Button>
        }
      />
    )
  } else {
    const hasContent: Record<HomeSectionId, boolean> = {
      radio: stations.length > 0,
      favorites: favorites.length > 0,
      shared: data.shared.length > 0,
      mine: data.mine.length > 0 || showPinnedFavorites,
      charts: Boolean(data.charts && data.charts.length > 0),
      recent: data.recent.length > 0,
    }
    const sectionTitle = (id: HomeSectionId): string =>
      id === 'radio'
        ? msg.radio.title
        : id === 'favorites'
        ? msg.favorites.title
        : id === 'shared'
          ? msg.home.shared
          : id === 'mine'
            ? msg.home.mine
            : id === 'charts'
              ? msg.home.charts
              : msg.home.recent

    const hiddenSet = new Set(sectionPrefs.hidden)
    const visibleIds = sectionPrefs.order.filter((id) => hasContent[id] && !hiddenSet.has(id))

    const updateSections = (next: { order?: readonly HomeSectionId[]; hidden?: readonly HomeSectionId[] }) => {
      const before = sectionPrefs
      const saved = rememberHomeSections(next)
      pushPrefs({ homeOrder: [...saved.order], homeHidden: [...saved.hidden] }, () => rememberHomeSections(before))
    }

    const reorderFor = (id: HomeSectionId): CardRowReorder => {
      const idx = visibleIds.indexOf(id)
      const title = sectionTitle(id)
      const resolveDragged = (e: { dataTransfer?: DataTransfer | null }): HomeSectionId | null => {
        if (draggingId) return draggingId
        const raw = e.dataTransfer?.getData('text/plain')
        return isHomeSectionId(raw) ? raw : null
      }
      return {
        dragLabel: msg.home.dragSection(title),
        hideLabel: msg.home.hideSection(title),
        canMoveUp: idx > 0,
        canMoveDown: idx >= 0 && idx < visibleIds.length - 1,
        isDragging: draggingId === id,
        dropPosition: dropTarget?.id === id ? dropTarget.position : null,
        onMoveUp: () => {
          const nextOrder = moveSectionInOrder(sectionPrefs.order, visibleIds, id, -1)
          if (nextOrder) updateSections({ order: nextOrder })
        },
        onMoveDown: () => {
          const nextOrder = moveSectionInOrder(sectionPrefs.order, visibleIds, id, 1)
          if (nextOrder) updateSections({ order: nextOrder })
        },
        onHide: () => {
          if (hiddenSet.has(id)) return
          updateSections({ hidden: [...sectionPrefs.hidden, id] })
        },
        onDragStart: (e) => {
          setDraggingId(id)
          e.dataTransfer?.setData('text/plain', id)
          if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move'
        },
        onDragEnd: () => {
          setDraggingId(null)
          setDropTarget(null)
        },
        onDragOver: (e) => {
          const active = resolveDragged(e)
          if (!active || active === id) return
          e.preventDefault()
          if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'
          const position: 'before' | 'after' = visibleIds.indexOf(active) < visibleIds.indexOf(id) ? 'after' : 'before'
          if (dropTarget?.id !== id || dropTarget.position !== position) setDropTarget({ id, position })
        },
        onDragLeave: () => {
          if (dropTarget?.id === id) setDropTarget(null)
        },
        onDrop: (e) => {
          const active = resolveDragged(e)
          setDraggingId(null)
          setDropTarget(null)
          if (!active || active === id) return
          e.preventDefault()
          const position: 'before' | 'after' = visibleIds.indexOf(active) < visibleIds.indexOf(id) ? 'after' : 'before'
          const nextOrder = dropSectionInOrder(sectionPrefs.order, active, id, position)
          if (nextOrder) updateSections({ order: nextOrder })
        },
      }
    }

    const renderSection = (id: HomeSectionId): ReactNode => {
      const reorder = reorderFor(id)
      switch (id) {
        case 'radio':
          return (
            <CardRow key="radio" title={msg.radio.title} reorder={reorder}>
              {stations.map((s) => {
                const playing = radio?.stationId === s.id
                return (
                  <RadioCard
                    key={s.id}
                    station={s}
                    playing={playing}
                    paused={paused}
                    // Like adding a song: off without control of the player, and DJ-only while DJ mode restricts.
                    onPress={blocked || host.djLocked || !radio ? undefined : () => radio.onSelect(playing ? null : s.id)}
                  />
                )
              })}
            </CardRow>
          )
        case 'favorites':
          return (
            <CardRow
              key="favorites"
              title={msg.favorites.title}
              reorder={reorder}
              action={onOpenFavorites ? { label: msg.home.seeAll, ariaLabel: msg.home.seeAllRow(msg.favorites.title), onPress: onOpenFavorites } : undefined}
            >
              {favorites.map((item) => (
                <SongCard
                  key={item.id}
                  title={item.title}
                  cover={item.thumbnailUrl}
                  detail={formatRelative(item.likedAt, now)}
                  isPending={pending.has(`fav:${item.id}`)}
                  onPress={blocked || !playFavorites ? undefined : () => void addFavorite(item)}
                  extra={<LikeButton track={toTrackInput(item)} reveal className="bg-overlay/80 backdrop-blur-sm" />}
                  menu={
                    playFavorites ? (
                      <SongMenu item={item} disabled={blocked} djLocked={host.djLocked} onAdd={(placement) => void addFavorite(item, placement)} />
                    ) : undefined
                  }
                />
              ))}
            </CardRow>
          )
        case 'shared':
          return (
            <CardRow key="shared" title={msg.home.shared} reorder={reorder}>
              {data.shared.map((p) => {
                const isFav = p.kind === 'favorites'
                return (
                  <PlaylistCard
                    key={p.id}
                    playlist={isFav ? { ...p, name: msg.favorites.title } : p}
                    cover={isFav ? <FavoritesCover className="text-4xl" /> : undefined}
                    owner={p.owner}
                    queueDisabled={blocked || p.trackCount === 0}
                    // The viewer's own shared playlist (or favorites) opens as the editable one.
                    onOpen={() => (p.mine ? (isFav && onOpenFavorites ? onOpenFavorites() : onOpenPlaylist(p.id)) : onOpenShared(p.id))}
                    onAdd={() => void queueing.add(p.id)}
                    onShuffle={() => void queueing.add(p.id, { shuffle: true })}
                  />
                )
              })}
            </CardRow>
          )
        case 'mine':
          return (
            <CardRow key="mine" title={msg.home.mine} reorder={reorder} action={{ label: msg.home.seeAll, ariaLabel: msg.home.seeAllRow(msg.home.mine), onPress: onOpenPlaylists }}>
              {showPinnedFavorites ? (
                <PlaylistCard
                  key="__favorites__"
                  playlist={{
                    id: 'favorites',
                    name: msg.favorites.title,
                    description: '',
                    trackCount: favCount,
                    durationMs: favDurationMs,
                    covers: favStore.data?.covers ?? [],
                    createdAt: '',
                    updatedAt: '',
                    sharedGuildIds: favSharedGuildIds,
                  }}
                  cover={<FavoritesCover className="text-4xl" />}
                  queueDisabled={blocked || favCount === 0 || !playFavorites}
                  onOpen={() => onOpenFavorites?.()}
                  onAdd={() => void favQueueing.add('favorites')}
                  onShuffle={() => void favQueueing.add('favorites', { shuffle: true })}
                  onShare={host.guilds ? () => setShareFavOpen(true) : undefined}
                />
              ) : null}
              {data.mine.map((p) => (
                <PlaylistCard
                  key={p.id}
                  playlist={p}
                  queueDisabled={blocked || p.trackCount === 0}
                  onOpen={() => onOpenPlaylist(p.id)}
                  onAdd={() => void queueing.add(p.id)}
                  onShuffle={() => void queueing.add(p.id, { shuffle: true })}
                />
              ))}
            </CardRow>
          )
        case 'charts':
          return (
            <CardRow key="charts" title={msg.home.charts} reorder={reorder} action={{ label: msg.home.seeAll, ariaLabel: msg.home.seeAllRow(msg.home.charts), onPress: onOpenCharts }}>
              {(data.charts ?? []).map((item) => (
                <SongCard
                  key={item.url}
                  title={item.title}
                  cover={item.thumbnailUrl}
                  subtitle={<span className="truncate text-sm text-text-muted tabular-nums">{msg.charts.plays(item.plays)}</span>}
                  isPending={pending.has(`chart:${item.url}`)}
                  onPress={blocked ? undefined : () => void addChart(item)}
                  extra={<LikeButton track={toTrackInput(item)} reveal className="bg-overlay/80 backdrop-blur-sm" />}
                  menu={<SongMenu item={item} disabled={blocked} djLocked={host.djLocked} onAdd={(placement) => void addChart(item, placement)} />}
                />
              ))}
            </CardRow>
          )
        case 'recent':
          return (
            <CardRow key="recent" title={msg.home.recent} reorder={reorder} action={{ label: msg.home.seeAll, ariaLabel: msg.home.seeAllRow(msg.home.recent), onPress: onOpenHistory }}>
              {data.recent.map((item) => (
                <SongCard
                  key={item.id}
                  title={item.title}
                  cover={item.thumbnailUrl}
                  subtitle={<Requester member={item.requestedBy} />}
                  detail={formatRelative(item.playedAt, now)}
                  isPending={pending.has(item.id)}
                  onPress={blocked ? undefined : () => void addRecent(item)}
                  extra={<LikeButton track={toTrackInput(item)} reveal className="bg-overlay/80 backdrop-blur-sm" />}
                  menu={<SongMenu item={item} disabled={blocked} djLocked={host.djLocked} onAdd={(placement) => void addRecent(item, placement)} />}
                />
              ))}
            </CardRow>
          )
      }
    }

    const customized = !isDefaultHomeSections(sectionPrefs)
    rows = (
      <>
        {visibleIds.map(renderSection)}
        {customized ? (
          <div role="group" aria-label={msg.home.customizeLabel} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-surface-1 px-3 py-2">
            {sectionPrefs.hidden.length > 0 ? (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs text-text-muted">{msg.home.hiddenSections}</span>
                {sectionPrefs.hidden.map((id) => (
                  <Button
                    key={id}
                    size="sm"
                    variant="secondary"
                    onPress={() => updateSections({ hidden: sectionPrefs.hidden.filter((h) => h !== id) })}
                  >
                    <EyeIcon aria-hidden className="size-3.5" />
                    {msg.home.showSection(sectionTitle(id))}
                  </Button>
                ))}
              </div>
            ) : (
              <span />
            )}
            <Button size="sm" variant="ghost" onPress={() => updateSections(DEFAULT_HOME_SECTIONS)}>
              <ArrowCounterClockwiseIcon aria-hidden className="size-3.5" />
              {msg.home.resetSections}
            </Button>
          </div>
        ) : null}
      </>
    )
  }

  return (
    <div className="flex flex-col gap-6 pb-6">
      {resume ? (
        <ResumeBanner resumable={resume.resumable} blockedReason={resume.blockedReason} djLocked={host.djLocked} onResume={resume.onResume} onDiscard={resume.onDiscard} />
      ) : current ? (
        <NowPlaying current={current} paused={paused} onOpenQueue={onOpenQueue} />
      ) : null}
      {blocked && data && !empty ? (
        <p className="flex min-w-0 items-center gap-2 text-sm text-text">
          <WarningIcon aria-hidden className="size-4 shrink-0 text-warning" />
          <span className="truncate">{host.blockedReason}</span>
        </p>
      ) : null}
      {rows}
      {host.guilds ? (
        <ShareDialog
          isOpen={shareFavOpen}
          onOpenChange={setShareFavOpen}
          playlist={{ id: 'favorites', name: msg.favorites.title, sharedGuildIds: favSharedGuildIds }}
          guilds={host.guilds}
          onSave={async (ids) => {
            const stored = await favStore.setShares(ids)
            if (stored) home.reload()
            return stored
          }}
        />
      ) : null}
    </div>
  )
}
