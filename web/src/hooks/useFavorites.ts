import { useCallback, useEffect, useSyncExternalStore } from 'react'
import {
  ensureFavorites,
  favoritesSnapshot,
  likeFavorite,
  loadFavorites,
  setFavoriteShares,
  subscribeFavorites,
  toggleFavorite,
  unlikeFavorite,
  watchFavorites,
} from '@/lib/favoritesStore.ts'
import { trackKey } from '@/lib/trackKey.ts'

/** Subscribes to the cached personal favorites store, refreshing on focus. */
export function useFavorites() {
  const state = useSyncExternalStore(subscribeFavorites, favoritesSnapshot)
  useEffect(() => {
    const release = watchFavorites()
    ensureFavorites()
    return release
  }, [])

  const isLiked = useCallback((url: string) => state.keys.has(trackKey(url)), [state.keys])
  const reload = useCallback(() => void loadFavorites(), [])

  return {
    ...state,
    reload,
    isLiked,
    like: likeFavorite,
    unlike: unlikeFavorite,
    toggle: toggleFavorite,
    setShares: setFavoriteShares,
  }
}
