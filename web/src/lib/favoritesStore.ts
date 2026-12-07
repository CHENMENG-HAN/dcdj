import { api, ApiError, type FavoritesView, type FavoriteTrack, type TrackInput } from '@/api/client.ts'
import { msg } from '@/i18n/index.ts'
import { trackKey } from '@/lib/trackKey.ts'
import { showToast, toast } from '@/ui/index.ts'

export interface FavoritesState {
  /** `idle`: never fetched; a background reload keeps `status: 'ready'` and previous `data`. */
  status: 'idle' | 'loading' | 'ready' | 'error'
  data?: FavoritesView
  error?: string
  /** Canonical stored URLs keyed by `trackKey(url)` so cross-URL unlikes send the stored `url`. */
  keys: ReadonlyMap<string, string>
}

const DEFAULT_LIMIT = 1000
const EMPTY_KEYS: ReadonlyMap<string, string> = new Map()
const IDLE: FavoritesState = { status: 'idle', keys: EMPTY_KEYS }

let state: FavoritesState = IDLE
let users = 0
const listeners = new Set<() => void>()
let running = false
let again = false
let watching = false

function emit() {
  for (const l of [...listeners]) l()
}

function buildKeys(tracks?: readonly FavoriteTrack[]): ReadonlyMap<string, string> {
  if (!tracks || tracks.length === 0) return EMPTY_KEYS
  const map = new Map<string, string>()
  for (const t of tracks) {
    const k = trackKey(t.url)
    if (!map.has(k)) map.set(k, t.url)
  }
  return map
}

function summarize(tracks: readonly FavoriteTrack[], limit: number, sharedGuildIds = state.data?.sharedGuildIds ?? []): FavoritesView {
  let durationMs = 0
  const covers: string[] = []
  const seenCovers = new Set<string>()
  for (const t of tracks) {
    durationMs += t.durationMs
    if (t.thumbnailUrl && !seenCovers.has(t.thumbnailUrl) && covers.length < 4) {
      seenCovers.add(t.thumbnailUrl)
      covers.push(t.thumbnailUrl)
    }
  }
  return { trackCount: tracks.length, durationMs, covers, sharedGuildIds, tracks: [...tracks], limit }
}

const errorText = (e: unknown) => (e instanceof ApiError ? e.message : msg.errors.unexpected)

export function subscribeFavorites(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export const favoritesSnapshot = (): FavoritesState => state

/** Fetches favorites quietly (never toasts on error; FavoritesPage renders ErrorState when status === 'error'). */
export async function loadFavorites(): Promise<void> {
  if (state.status === 'idle' || state.status === 'error') {
    state = { status: 'loading', data: state.data, keys: state.keys }
    emit()
  }
  if (running) {
    again = true
    return
  }
  running = true
  try {
    do {
      again = false
      try {
        const data = await (api.favorites?.() as Promise<FavoritesView> | undefined)
        if (!data) return
        state = { status: 'ready', data, keys: buildKeys(data.tracks) }
      } catch (e) {
        state = state.data ? state : { status: 'error', error: errorText(e), keys: EMPTY_KEYS }
      }
      emit()
    } while (again)
  } finally {
    running = false
  }
}

/** Triggers the initial load when the store has not fetched yet. */
export function ensureFavorites(): void {
  if (state.status === 'idle') void loadFavorites()
}

export function isTrackLiked(url: string): boolean {
  return state.keys.has(trackKey(url))
}

export async function likeFavorite(track: TrackInput, opts?: { toast?: string }): Promise<boolean> {
  const k = trackKey(track.url)
  if (state.keys.has(k)) return true

  const hadData = state.data !== undefined
  const limit = state.data?.limit ?? DEFAULT_LIMIT
  const optimistic: FavoriteTrack = {
    id: `optimistic:${k}`,
    title: track.title,
    url: track.url,
    durationMs: track.durationMs,
    thumbnailUrl: track.thumbnailUrl,
    likedAt: new Date().toISOString(),
  }
  const nextTracks = [optimistic, ...(state.data?.tracks ?? [])]
  const nextData = summarize(nextTracks, limit)
  state = {
    status: state.status === 'idle' ? 'ready' : state.status,
    data: nextData,
    error: state.error,
    keys: buildKeys(nextTracks),
  }
  emit()

  try {
    const res = await api.likeTrack(track)
    const current = state.data?.tracks ?? []
    const replaced = current.some((t) => trackKey(t.url) === k)
      ? current.map((t) => (trackKey(t.url) === k ? res.track : t))
      : [res.track, ...current]
    state = {
      status: 'ready',
      data: summarize(replaced, state.data?.limit ?? DEFAULT_LIMIT),
      keys: buildKeys(replaced),
    }
    emit()
    if (!hadData) void loadFavorites()
    if (opts?.toast) toast.success(opts.toast)
    return true
  } catch (e) {
    const current = state.data?.tracks ?? []
    const reverted = current.filter((t) => t.id !== optimistic.id)
    if (!hadData && reverted.length === 0) {
      state = IDLE
    } else {
      state = {
        status: state.status,
        data: summarize(reverted, state.data?.limit ?? DEFAULT_LIMIT),
        error: state.error,
        keys: buildKeys(reverted),
      }
    }
    emit()
    if (e instanceof ApiError && e.code === 'favorites_full') {
      toast.error(msg.favorites.full(state.data?.limit ?? DEFAULT_LIMIT))
    } else {
      toast.error(errorText(e))
    }
    return false
  }
}

export async function unlikeFavorite(url: string, opts?: { undo?: TrackInput; toast?: string }): Promise<boolean> {
  const k = trackKey(url)
  const canonicalUrl = state.keys.get(k) ?? url
  const prevTracks = state.data?.tracks ?? []
  const removedIndex = prevTracks.findIndex((t) => trackKey(t.url) === k)
  const removedTrack = removedIndex >= 0 ? prevTracks[removedIndex] : undefined

  if (removedTrack) {
    const nextTracks = prevTracks.filter((t) => trackKey(t.url) !== k)
    state = {
      status: state.status,
      data: summarize(nextTracks, state.data?.limit ?? DEFAULT_LIMIT),
      error: state.error,
      keys: buildKeys(nextTracks),
    }
    emit()
  }

  try {
    await api.unlikeTrack(canonicalUrl)
    if (opts?.undo) {
      const undoTrack = opts.undo
      showToast({
        message: msg.favorites.removed,
        tone: 'success',
        action: {
          label: msg.favorites.undo,
          onAction: () => {
            void likeFavorite(undoTrack, { toast: msg.favorites.restored })
          },
        },
      })
    } else if (opts?.toast) {
      toast.success(opts.toast)
    }
    return true
  } catch (e) {
    if (removedTrack && !state.keys.has(k)) {
      const current = state.data?.tracks ?? []
      const restored = [...current]
      restored.splice(Math.min(removedIndex, restored.length), 0, removedTrack)
      state = {
        status: state.status,
        data: summarize(restored, state.data?.limit ?? DEFAULT_LIMIT),
        error: state.error,
        keys: buildKeys(restored),
      }
      emit()
    }
    toast.error(errorText(e))
    return false
  }
}

export function toggleFavorite(track: TrackInput): Promise<boolean> {
  return isTrackLiked(track.url) ? unlikeFavorite(track.url) : likeFavorite(track)
}

export async function setFavoriteShares(guildIds: string[]): Promise<string[] | undefined> {
  try {
    const res = await api.setFavoritesShares(guildIds)
    if (state.data) {
      state = {
        ...state,
        data: { ...state.data, sharedGuildIds: res.guildIds },
      }
      emit()
    } else {
      void loadFavorites()
    }
    return res.guildIds
  } catch (e) {
    toast.error(errorText(e))
    return undefined
  }
}

function onFocus() {
  if (state.status === 'ready' && users > 0) void loadFavorites()
}

function syncFocusWatch() {
  const want = users > 0
  if (want === watching) return
  watching = want
  if (want) window.addEventListener('focus', onFocus)
  else window.removeEventListener('focus', onFocus)
}

export function watchFavorites(): () => void {
  users++
  syncFocusWatch()
  return () => {
    users--
    syncFocusWatch()
  }
}

/** For tests: back to an empty cache. */
export function resetFavoritesStore(): void {
  state = IDLE
  users = 0
  running = false
  again = false
  listeners.clear()
  if (watching) window.removeEventListener('focus', onFocus)
  watching = false
}
