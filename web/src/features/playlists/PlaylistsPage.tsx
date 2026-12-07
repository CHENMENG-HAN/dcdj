import { useState } from 'react'
import { GlobeIcon, LinkSimpleIcon, PlaylistIcon, PlusIcon, WarningIcon } from '@phosphor-icons/react'
import type { OwnPlaylistSummary, PlaylistPlayOptions, PlayResult, SharedPlaylistSummary } from '@/api/client.ts'
import { playlistOps } from '@/hooks/playlistOps.ts'
import { useFavorites } from '@/hooks/useFavorites.ts'
import { usePlaylists } from '@/hooks/usePlaylists.ts'
import { useQueueing } from '@/hooks/useQueueing.ts'
import { useSharedPlaylists } from '@/hooks/useShared.ts'
import { msg } from '@/i18n/index.ts'
import { Button, ConfirmDialog, EmptyState, ErrorState, FavoritesCover, PlaylistCard, PlaylistDialog, SegmentedControl, Skeleton, showToast, toast } from '@/ui/index.ts'
import { PlaylistUrlDialog } from './PlaylistUrlDialog.tsx'
import { ShareDialog } from './ShareDialog.tsx'
import type { PlaylistHost } from './types.ts'

export interface PlaylistsPageProps {
  host: PlaylistHost
  /** Opens one of the viewer's own playlists. */
  onOpen: (playlistId: string) => void
  /** Opens a playlist somebody else shared to this server (read-only). */
  onOpenShared: (playlistId: string) => void
  /** Opens the viewer's liked songs page. */
  onOpenFavorites?: () => void
  /** Queues the viewer's liked songs from the pinned card menu. */
  playFavorites?: (opts?: PlaylistPlayOptions) => Promise<PlayResult | undefined>
}

type Scope = 'mine' | 'shared'
type Dialog =
  | { kind: 'new' }
  | { kind: 'import' }
  | { kind: 'rename'; playlist: OwnPlaylistSummary }
  | { kind: 'delete'; playlist: OwnPlaylistSummary }
  | { kind: 'share'; playlist: OwnPlaylistSummary }
  | { kind: 'share-favorites' }

/** Cards are at least this wide (DESIGN.md section 6.3). */
const CARD_MIN_PX = 180
const GRID_STYLE = { gridTemplateColumns: `repeat(auto-fill, minmax(${CARD_MIN_PX}px, 1fr))` }

/** The skeleton of a grid of cards while a list loads. */
function GridSkeleton() {
  return (
    <div aria-busy="true" aria-label={msg.common.loading} className="grid gap-4" style={GRID_STYLE}>
      {Array.from({ length: 6 }, (_, i) => (
        <div key={i} className="flex flex-col gap-2 p-2">
          <Skeleton className="aspect-square w-full" />
          <Skeleton className="h-3.5 w-3/5" />
          <Skeleton className="h-3 w-2/5" />
        </div>
      ))}
    </div>
  )
}

/**
 * The viewer's playlists as a grid of cards, with new, import and the per-card menu; or, in the other scope, the playlists
 * shared to this server. Everything here except queueing works without control of the player.
 */
export function PlaylistsPage({ host, onOpen, onOpenShared, onOpenFavorites, playFavorites }: PlaylistsPageProps) {
  const [scope, setScope] = useState<Scope>('mine')
  const list = usePlaylists()
  const favs = useFavorites()
  const queueing = useQueueing(host)
  const favQueueing = useQueueing({
    play: (_id, opts) => (playFavorites ? playFavorites(opts) : Promise.resolve(undefined)),
    blockedReason: host.blockedReason,
    djLocked: host.djLocked,
  })
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [deleting, setDeleting] = useState(false)
  const playlists = list.data?.playlists ?? []
  const limits = list.data?.limits
  const favCount = favs.data?.trackCount ?? 0
  const favDurationMs = favs.data?.durationMs ?? 0
  const showPinnedFavorites = Boolean(onOpenFavorites) && (playlists.length > 0 || favCount > 0)

  async function duplicate(p: OwnPlaylistSummary) {
    const copy = await playlistOps.duplicate(p.id)
    if (copy) showToast({ message: msg.playlists.duplicated(copy.name), tone: 'success', action: { label: msg.playlists.open, onAction: () => onOpen(copy.id) } })
  }

  async function confirmDelete(p: OwnPlaylistSummary) {
    setDeleting(true)
    const ok = await playlistOps.remove(p.id)
    setDeleting(false)
    if (ok) {
      setDialog(null)
      toast.success(msg.playlists.deleted(p.name))
    }
  }

  async function copyShared(p: SharedPlaylistSummary) {
    const copy = await playlistOps.copyShared(host.guildId, p.id)
    if (copy) showToast({ message: msg.playlists.copied(copy.skipped), tone: 'success', action: { label: msg.playlists.open, onAction: () => onOpen(copy.id) } })
  }

  const toolbar = (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <SegmentedControl
        aria-label={msg.playlists.scopeLabel}
        options={[
          { id: 'mine', label: msg.playlists.scopeMine },
          { id: 'shared', label: msg.playlists.scopeShared },
        ]}
        value={scope}
        onChange={(id) => setScope(id as Scope)}
      />
      <div className="flex min-w-0 flex-wrap items-center justify-end gap-2">
        {queueing.blocked ? (
          <p className="flex min-w-0 items-center gap-2 text-sm text-text">
            <WarningIcon aria-hidden className="size-4 shrink-0 text-warning" />
            <span className="truncate">{host.blockedReason}</span>
          </p>
        ) : null}
        {scope === 'mine' ? (
          <>
            <Button onPress={() => setDialog({ kind: 'import' })}>
              <LinkSimpleIcon aria-hidden className="size-4" />
              {msg.playlists.import}
            </Button>
            <Button variant="primary" onPress={() => setDialog({ kind: 'new' })}>
              <PlusIcon aria-hidden className="size-4" />
              {msg.playlists.new}
            </Button>
          </>
        ) : null}
      </div>
    </div>
  )

  let body
  if (scope === 'shared') {
    body = <SharedList host={host} queueing={queueing} onOpen={onOpen} onOpenShared={onOpenShared} onOpenFavorites={onOpenFavorites} onCopy={(p) => void copyShared(p)} />
  } else if (list.status === 'error' && !list.data) {
    body = <ErrorState title={msg.playlists.loadFailed} description={list.error} onRetry={list.reload} />
  } else if (!list.data) {
    body = <GridSkeleton />
  } else if (playlists.length === 0 && !showPinnedFavorites) {
    body = (
      <EmptyState
        icon={<PlaylistIcon />}
        title={msg.playlists.emptyTitle}
        description={msg.playlists.emptyDescription}
        action={
          <Button variant="primary" onPress={() => setDialog({ kind: 'new' })}>
            <PlusIcon aria-hidden className="size-4" />
            {msg.playlists.new}
          </Button>
        }
      />
    )
  } else {
    const favMenuDisabled = favQueueing.blocked || favCount === 0 || !playFavorites
    body = (
      <ul aria-label={msg.playlists.title} className="grid gap-4" style={GRID_STYLE}>
        {showPinnedFavorites ? (
          <li key="__favorites__">
            <PlaylistCard
              playlist={{
                id: 'favorites',
                name: msg.favorites.title,
                description: '',
                trackCount: favCount,
                durationMs: favDurationMs,
                covers: favs.data?.covers ?? [],
                createdAt: '',
                updatedAt: '',
                sharedGuildIds: favs.data?.sharedGuildIds ?? [],
              }}
              cover={<FavoritesCover className="text-4xl" />}
              queueDisabled={favMenuDisabled}
              onOpen={() => onOpenFavorites?.()}
              onAdd={() => void favQueueing.add('favorites')}
              onShuffle={() => void favQueueing.add('favorites', { shuffle: true })}
              onShare={() => setDialog({ kind: 'share-favorites' })}
            />
          </li>
        ) : null}
        {playlists.map((p) => (
          <li key={p.id}>
            <PlaylistCard
              playlist={p}
              queueDisabled={queueing.blocked || p.trackCount === 0}
              onOpen={() => onOpen(p.id)}
              onAdd={() => void queueing.add(p.id)}
              onShuffle={() => void queueing.add(p.id, { shuffle: true })}
              onShare={() => setDialog({ kind: 'share', playlist: p })}
              onRename={() => setDialog({ kind: 'rename', playlist: p })}
              onDuplicate={() => void duplicate(p)}
              onDelete={() => setDialog({ kind: 'delete', playlist: p })}
            />
          </li>
        ))}
      </ul>
    )
  }

  const target = dialog && (dialog.kind === 'rename' || dialog.kind === 'delete' || dialog.kind === 'share') ? dialog.playlist : null
  return (
    <div className="flex flex-col gap-4 pb-6">
      {toolbar}
      {body}

      <PlaylistDialog
        isOpen={dialog?.kind === 'new'}
        onOpenChange={(open) => !open && setDialog(null)}
        title={msg.playlists.dialog.newTitle}
        confirmLabel={msg.playlists.dialog.create}
        onSubmit={async ({ name }) => (await playlistOps.create(name)) !== undefined}
      />
      <PlaylistDialog
        key={target?.id}
        isOpen={dialog?.kind === 'rename'}
        onOpenChange={(open) => !open && setDialog(null)}
        title={msg.playlists.dialog.renameTitle}
        confirmLabel={msg.playlists.dialog.save}
        initialName={target?.name}
        onSubmit={async ({ name }) => (target ? (await playlistOps.update(target.id, { name })) !== undefined : false)}
      />
      <PlaylistUrlDialog
        isOpen={dialog?.kind === 'import'}
        onOpenChange={(open) => !open && setDialog(null)}
        mode="import"
        room={limits?.maxPlaylistSize ?? 0}
        spotifyEnabled={host.spotifyEnabled}
        onSubmit={async (url, name) => {
          const done = await playlistOps.importUrl(url, name || undefined)
          if (!done) return false
          toast.success(msg.playlists.imported(done.playlist.name, done.added, done.skipped + done.duplicates))
          onOpen(done.playlist.id)
          return true
        }}
      />
      <ShareDialog
        isOpen={dialog?.kind === 'share' || dialog?.kind === 'share-favorites'}
        onOpenChange={(open) => !open && setDialog(null)}
        playlist={
          dialog?.kind === 'share'
            ? dialog.playlist
            : dialog?.kind === 'share-favorites'
              ? { id: 'favorites', name: msg.favorites.title, sharedGuildIds: favs.data?.sharedGuildIds ?? [] }
              : undefined
        }
        guilds={host.guilds}
        onSave={dialog?.kind === 'share-favorites' ? favs.setShares : undefined}
      />
      <ConfirmDialog
        isOpen={dialog?.kind === 'delete'}
        onOpenChange={(open) => !open && setDialog(null)}
        title={msg.playlists.deleteTitle(target?.name ?? '')}
        description={msg.playlists.deleteDescription(target?.trackCount ?? 0)}
        confirmLabel={msg.playlists.deleteConfirm}
        tone="danger"
        isPending={deleting}
        onConfirm={() => target && void confirmDelete(target)}
      />
    </div>
  )
}

/** The playlists members shared to this server: the viewer's own ones open as their own, the rest read-only. */
function SharedList({
  host,
  queueing,
  onOpen,
  onOpenShared,
  onOpenFavorites,
  onCopy,
}: {
  host: PlaylistHost
  queueing: ReturnType<typeof useQueueing>
  onOpen: (id: string) => void
  onOpenShared: (id: string) => void
  onOpenFavorites?: () => void
  onCopy: (p: SharedPlaylistSummary) => void
}) {
  const shared = useSharedPlaylists(host.guildId)
  if (shared.status === 'error') return <ErrorState title={msg.playlists.sharedLoadFailed} description={shared.error} onRetry={shared.reload} />
  if (shared.status !== 'ready' || !shared.data) return <GridSkeleton />
  if (shared.data.length === 0) return <EmptyState icon={<GlobeIcon />} title={msg.playlists.sharedEmptyTitle} description={msg.playlists.sharedEmptyDescription} />
  return (
    <ul aria-label={msg.playlists.sharedListLabel} className="grid gap-4" style={GRID_STYLE}>
      {shared.data.map((p) => {
        const isFav = p.kind === 'favorites'
        return (
          <li key={p.id}>
            <PlaylistCard
              playlist={isFav ? { ...p, name: msg.favorites.title } : p}
              cover={isFav ? <FavoritesCover className="text-4xl" /> : undefined}
              owner={p.owner}
              queueDisabled={queueing.blocked || p.trackCount === 0}
              onOpen={() => (p.mine ? (isFav && onOpenFavorites ? onOpenFavorites() : onOpen(p.id)) : onOpenShared(p.id))}
              onAdd={() => void queueing.add(p.id)}
              onShuffle={() => void queueing.add(p.id, { shuffle: true })}
              onCopy={p.mine ? undefined : () => onCopy(p)}
            />
          </li>
        )
      })}
    </ul>
  )
}
