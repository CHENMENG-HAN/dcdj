import type { ReactNode } from 'react'
import { CopyIcon, DotsThreeIcon, GlobeIcon, PencilSimpleIcon, PlusIcon, ShuffleIcon, TrashIcon } from '@phosphor-icons/react'
import { Button as AriaButton, Focusable } from 'react-aria-components'
import type { PlaylistSummary } from '@/api/client.ts'
import { msg } from '@/i18n/index.ts'
import { playlistMeta } from '@/lib/playlistMeta.ts'
import { cn } from '@/lib/utils.ts'
import type { Member } from '@/types.ts'
import { Button } from './Button.tsx'
import { Menu, type MenuItemDef } from './Menu.tsx'
import { PlaylistCover } from './PlaylistCover.tsx'
import { Requester } from './Requester.tsx'
import { focusRing } from './styles.ts'
import { Tooltip } from './Tooltip.tsx'

export interface PlaylistCardProps {
  /** `sharedGuildIds` is there for the owner's own playlists only. */
  playlist: PlaylistSummary & { sharedGuildIds?: string[] }
  /** Custom cover element (e.g. `<FavoritesCover />`); defaults to `<PlaylistCover covers={playlist.covers} />`. */
  cover?: ReactNode
  /** Whose playlist it is, shown under the name: for playlists that somebody shared (the viewer's own ones included). */
  owner?: Member
  /** Adding to the queue is off (permission, connection, or the playlist is empty). */
  queueDisabled: boolean
  onOpen: () => void
  onAdd: () => void
  onShuffle: () => void
  /** The owner's actions: each one is in the menu only when it is given. */
  onShare?: () => void
  onRename?: () => void
  onDuplicate?: () => void
  onDelete?: () => void
  /** Copying a playlist somebody else shared into the viewer's own. */
  onCopy?: () => void
  /** Sizes the card inside a card row (a fixed width); a grid leaves it out. */
  className?: string
}

/** One playlist as a card: collage, name, count and length. The whole card opens it; the "more" button (on hover or focus) has the rest. */
export function PlaylistCard({ playlist, cover, owner, queueDisabled, onOpen, onAdd, onShuffle, onShare, onRename, onDuplicate, onDelete, onCopy, className }: PlaylistCardProps) {
  const sharedCount = playlist.sharedGuildIds?.length ?? 0
  const items: MenuItemDef[] = [
    { id: 'add', label: msg.playlists.addToQueue, icon: <PlusIcon aria-hidden />, isDisabled: queueDisabled, onAction: onAdd },
    { id: 'shuffle', label: msg.playlists.shuffleAdd, icon: <ShuffleIcon aria-hidden />, isDisabled: queueDisabled, onAction: onShuffle },
  ]
  if (onCopy) items.push({ id: 'copy', label: msg.playlists.copyToMine, icon: <CopyIcon aria-hidden />, separatorBefore: true, onAction: onCopy })
  if (onShare) items.push({ id: 'share', label: msg.playlists.share, icon: <GlobeIcon aria-hidden />, separatorBefore: true, onAction: onShare })
  if (onRename) items.push({ id: 'rename', label: msg.playlists.rename, icon: <PencilSimpleIcon aria-hidden />, separatorBefore: !onShare, onAction: onRename })
  if (onDuplicate) items.push({ id: 'duplicate', label: msg.playlists.duplicate, icon: <CopyIcon aria-hidden />, onAction: onDuplicate })
  if (onDelete) items.push({ id: 'delete', label: msg.playlists.delete, icon: <TrashIcon aria-hidden />, tone: 'danger', onAction: onDelete })

  return (
    <div className={cn('group relative', className)}>
      <AriaButton
        onPress={onOpen}
        className={cn('flex w-full flex-col gap-2 rounded-lg p-2 text-left transition-colors', 'data-hovered:bg-surface-2 data-pressed:bg-surface-3', focusRing)}
      >
        {cover ?? <PlaylistCover covers={playlist.covers} />}
        <span className="flex min-w-0 flex-col">
          <span className="truncate text-md font-medium text-text" title={playlist.name}>
            {playlist.name}
          </span>
          {owner ? <Requester member={owner} /> : null}
          <span className={cn('truncate text-sm text-text-muted tabular-nums', sharedCount > 0 && 'pr-5')}>{playlistMeta(playlist.trackCount, playlist.durationMs)}</span>
        </span>
      </AriaButton>
      {sharedCount > 0 ? (
        <Tooltip content={msg.playlists.sharedIndicator(sharedCount)}>
          <Focusable>
            <span role="img" aria-label={msg.playlists.sharedIndicator(sharedCount)} className={cn('absolute right-3 bottom-3 flex rounded-xs text-md text-text-subtle', focusRing)}>
              <GlobeIcon aria-hidden />
            </span>
          </Focusable>
        </Tooltip>
      ) : null}
      <div className="absolute top-3 right-3">
        <Menu
          aria-label={msg.playlists.cardMenu(playlist.name)}
          placement="bottom end"
          items={items}
          trigger={
            <Button
              iconOnly
              size="sm"
              variant="secondary"
              aria-label={msg.playlists.cardMenu(playlist.name)}
              className={cn(
                'bg-overlay/80 backdrop-blur-sm',
                'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 aria-expanded:opacity-100 data-focus-visible:opacity-100 pointer-coarse:opacity-100',
              )}
            >
              <DotsThreeIcon aria-hidden weight="bold" />
            </Button>
          }
        />
      </div>
    </div>
  )
}
