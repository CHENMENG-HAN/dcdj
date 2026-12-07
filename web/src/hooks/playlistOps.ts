import { api, ApiError, type AddTracksResult, type ImportResult, type OwnPlaylistSummary, type PlaylistTrack, type TrackInput } from '@/api/client.ts'
import { msg } from '@/i18n/index.ts'
import { forgetPlaylist, refreshPlaylists } from '@/lib/playlistStore.ts'
import { toast } from '@/ui/Toast.tsx'

/**
 * Every change to a playlist: the request, the refresh of the cached copies (lib/playlistStore), and the toast for a failure.
 * Like the session's actions, each resolves `undefined` when it failed (the error is already on screen) and the result otherwise.
 * Managing playlists needs no control of the player, so none of this involves a server.
 */

async function run<T>(job: () => Promise<T>): Promise<T | undefined> {
  try {
    return await job()
  } catch (e) {
    toast.error(e instanceof ApiError ? e.message : msg.errors.unexpected)
    return undefined
  }
}

export const playlistOps = {
  create: (name: string, description?: string): Promise<OwnPlaylistSummary | undefined> =>
    run(async () => {
      const made = await api.createPlaylist(name, description)
      await refreshPlaylists()
      return made
    }),

  update: (id: string, patch: { name?: string; description?: string }): Promise<OwnPlaylistSummary | undefined> =>
    run(async () => {
      const done = await api.updatePlaylist(id, patch)
      await refreshPlaylists(id)
      return done
    }),

  remove: (id: string): Promise<true | undefined> =>
    run(async () => {
      await api.deletePlaylist(id)
      await forgetPlaylist(id)
      return true as const
    }),

  duplicate: (id: string): Promise<OwnPlaylistSummary | undefined> =>
    run(async () => {
      const copy = await api.duplicatePlaylist(id)
      await refreshPlaylists()
      return copy
    }),

  /** Songs as they are (from search, the queue, the history), or a link to read. */
  addTracks: (id: string, source: { tracks: TrackInput[] } | { url: string }): Promise<AddTracksResult | undefined> =>
    run(async () => {
      const done = await api.addPlaylistTracks(id, source)
      await refreshPlaylists(id)
      return done
    }),

  /** A new playlist from a link: one fetch of the source, no connection to it afterwards. */
  importUrl: (url: string, name?: string): Promise<ImportResult | undefined> =>
    run(async () => {
      const done = await api.importPlaylist(url, name)
      await refreshPlaylists()
      return done
    }),

  /** A new playlist holding these songs. The playlist exists even when adding them fails (that failure is toasted). */
  createWith: async (name: string, tracks: TrackInput[]): Promise<{ playlist: OwnPlaylistSummary; added: AddTracksResult | undefined } | undefined> => {
    const playlist = await playlistOps.create(name)
    if (!playlist) return undefined
    return { playlist, added: await playlistOps.addTracks(playlist.id, { tracks }) }
  },

  removeTrack: (playlistId: string, trackId: string): Promise<true | undefined> =>
    run(async () => {
      await api.removePlaylistTrack(playlistId, trackId)
      await refreshPlaylists(playlistId)
      return true as const
    }),

  /** `to` is the 1-based position the song ends up at. The caller refreshes once its last move is done. */
  moveTrack: (playlistId: string, trackId: string, to: number): Promise<true | undefined> =>
    run(async () => {
      await api.movePlaylistTrack(playlistId, trackId, to)
      return true as const
    }),

  /**
   * Undo of a removal: the song goes back at the end (the only place the API adds), is looked up again by its link (it has a
   * new id) and moved to where it was. `position` is 1-based.
   */
  restoreTrack: (playlistId: string, track: PlaylistTrack, position: number): Promise<true | undefined> =>
    run(async () => {
      const added = await api.addPlaylistTracks(playlistId, {
        tracks: [{ title: track.title, url: track.url, durationMs: track.durationMs, thumbnailUrl: track.thumbnailUrl }],
      })
      if (added.added > 0 && position < added.playlist.trackCount) {
        const now = await api.playlist(playlistId)
        const back = now.tracks.find((t) => t.url === track.url)
        if (back) await api.movePlaylistTrack(playlistId, back.id, position)
      }
      await refreshPlaylists(playlistId)
      return true as const
    }),

  fromQueue: (guildId: string, name: string): Promise<OwnPlaylistSummary | undefined> =>
    run(async () => {
      const made = await api.playlistFromQueue(guildId, name)
      await refreshPlaylists()
      return made
    }),

  /** Replaces the servers a playlist is shared to. Resolves what the server stored (`[]` once unshared). */
  setShares: (id: string, guildIds: string[]): Promise<string[] | undefined> =>
    run(async () => {
      const done = await api.setPlaylistShares(id, guildIds)
      await refreshPlaylists(id)
      return done.guildIds
    }),

  /** A copy of a playlist shared to `guildId`, made into one of the viewer's own. */
  copyShared: (guildId: string, id: string): Promise<(OwnPlaylistSummary & { skipped: number }) | undefined> =>
    run(async () => {
      const copy = await api.copySharedPlaylist(guildId, id)
      await refreshPlaylists()
      return copy
    }),

  /** Re-reads what the server has, e.g. after a run of moves. */
  refresh: refreshPlaylists,
}
