import { useState, type ReactNode } from 'react'
import { PlaylistIcon, PlusIcon } from '@phosphor-icons/react'
import type { PlaylistSummary, TrackInput } from '@/api/client.ts'
import { msg } from '@/i18n/index.ts'
import { toast } from '@/ui/Toast.tsx'
import { PlaylistDialog } from '@/ui/PlaylistDialog.tsx'
import type { MenuItemDef } from '@/ui/Menu.tsx'
import { playlistOps } from './playlistOps.ts'
import { usePlaylistsPeek } from './usePlaylists.ts'

export interface AddToPlaylist {
  /** A menu row, "Add to playlist", that opens the viewer's playlists as a submenu (a "new playlist" row on top). */
  item: (tracks: readonly TrackInput[], opts?: { separatorBefore?: boolean }) => MenuItemDef
  /** The same rows without the wrapper, for a menu of their own (the search bar's "Add to playlist..." button). */
  items: (tracks: readonly TrackInput[]) => MenuItemDef[]
  /** Call when the menu holding `item` opens: that is when the playlists are fetched (the first time). */
  onMenuOpen: (open: boolean) => void
  /** The "new playlist" dialog: render it once, next to the menu (it must outlive the menu, which closes when a row is picked). */
  dialog: ReactNode
  /** The dialog is open: a host that moves focus when its menu closes should leave it to the dialog. */
  dialogOpen: boolean
}

/** The toast for songs put in a playlist: one song says whether it went in or was already there; several give the counts. */
export function addedToPlaylistMessage(name: string, sent: number, r: { added: number; skipped: number; duplicates: number }): string {
  if (sent === 1) return r.added > 0 ? msg.playlists.addedTo(name) : msg.playlists.alreadyIn(name)
  return msg.playlists.addedMany(name, r.added, r.duplicates + r.skipped)
}

/**
 * "Add to playlist" for one or several songs, wherever a song has a menu (search, queue, history, now playing).
 * It needs no control of the player: playlists are the viewer's own.
 */
export function useAddToPlaylist(options: { onDialogClosed?: () => void } = {}): AddToPlaylist {
  const list = usePlaylistsPeek()
  const [creating, setCreating] = useState<readonly TrackInput[] | null>(null)

  async function addTo(playlist: PlaylistSummary, tracks: readonly TrackInput[]) {
    const r = await playlistOps.addTracks(playlist.id, { tracks: [...tracks] })
    if (r) toast.success(addedToPlaylistMessage(playlist.name, tracks.length, r))
  }

  const items = (tracks: readonly TrackInput[]): MenuItemDef[] => {
    const rows: MenuItemDef[] = [{ id: 'new', label: msg.playlists.newPlaylistItem, icon: <PlusIcon aria-hidden />, onAction: () => setCreating(tracks) }]
    if (list.data) {
      for (const p of list.data.playlists) rows.push({ id: `p${p.id}`, label: p.name, hint: msg.playlists.tracks(p.trackCount), onAction: () => void addTo(p, tracks) })
    } else {
      rows.push({ id: 'status', label: list.status === 'error' ? msg.playlists.loadFailed : msg.common.loading, isDisabled: true })
    }
    return rows
  }

  return {
    item: (tracks, opts) => ({ id: 'add-to-playlist', label: msg.playlists.addToPlaylist, icon: <PlaylistIcon aria-hidden />, separatorBefore: opts?.separatorBefore, submenu: { label: msg.playlists.addToPlaylist, items: items(tracks) } }),
    items,
    onMenuOpen: (open) => {
      if (open) list.ensure()
    },
    dialogOpen: creating !== null,
    dialog: (
      <PlaylistDialog
        isOpen={creating !== null}
        onOpenChange={(open) => {
          if (open) return
          setCreating(null)
          options.onDialogClosed?.()
        }}
        title={msg.playlists.dialog.newTitle}
        confirmLabel={msg.playlists.dialog.create}
        note={creating && creating.length > 0 ? msg.playlists.dialog.addingNote(creating.length) : undefined}
        onSubmit={async ({ name }) => {
          const tracks = creating ?? []
          const made = await playlistOps.createWith(name, [...tracks])
          if (!made) return false
          if (made.added) toast.success(addedToPlaylistMessage(made.playlist.name, tracks.length, made.added))
          return true
        }}
      />
    ),
  }
}
