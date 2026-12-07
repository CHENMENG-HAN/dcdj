import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react'
import { detailSnapshot, listSnapshot, loadPlaylist, loadPlaylists, subscribePlaylists, watchList, watchPlaylist, type DetailState, type ListState } from '@/lib/playlistStore.ts'

/**
 * The viewer's playlists (the page's list). Starts the first fetch when it mounts, and shows the cached copy at once
 * when there is one; see lib/playlistStore for when it is refreshed.
 */
export function usePlaylists() {
  const state = useSyncExternalStore(subscribePlaylists, listSnapshot)
  useEffect(() => {
    const release = watchList()
    void loadPlaylists()
    return release
  }, [])
  return { ...state, reload: useCallback(() => void loadPlaylists(), []) }
}

/**
 * Whatever is cached of the list, without fetching: for a menu that only needs it once it is opened (`ensure` does that),
 * so a page full of row menus does not ask the server for playlists nobody looked at.
 */
export function usePlaylistsPeek(): ListState & { ensure: () => void } {
  const state = useSyncExternalStore(subscribePlaylists, listSnapshot)
  useEffect(() => watchList(), [])
  return { ...state, ensure: useCallback(() => void loadPlaylists(), []) }
}

const LOADING: DetailState = { status: 'loading' }

/** One playlist with its songs. `not-found` when it is gone (deleted elsewhere) or is not the viewer's. */
export function usePlaylist(id: string) {
  const state = useSyncExternalStore(subscribePlaylists, () => detailSnapshot(id) ?? LOADING)
  useEffect(() => {
    const release = watchPlaylist(id)
    void loadPlaylist(id)
    return release
  }, [id])
  return { ...state, reload: useCallback(() => void loadPlaylist(id), [id]) }
}

const NO_URLS: readonly string[] = []

/** The links of a playlist's songs (for an "already in the playlist" badge), kept current while `id` is set. `null`: not watching. */
export function usePlaylistUrls(id: string | null): readonly string[] {
  const state = useSyncExternalStore(subscribePlaylists, () => (id === null ? undefined : detailSnapshot(id)))
  useEffect(() => {
    if (id === null) return
    const release = watchPlaylist(id)
    void loadPlaylist(id)
    return release
  }, [id])
  return useMemo(() => state?.data?.tracks.map((t) => t.url) ?? NO_URLS, [state?.data])
}
