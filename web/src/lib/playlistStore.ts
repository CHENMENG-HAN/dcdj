import { api, ApiError, type PlaylistDetail, type PlaylistsView } from '@/api/client.ts'
import { msg } from '@/i18n/index.ts'

/**
 * The viewer's playlists, cached at module level (docs/features/playlists-and-favorites.md): playlists belong to the person, not to a
 * server, so one copy serves every page and menu. Anything that changes them calls `refreshPlaylists` (and the playlist's
 * own id when its songs changed); the copies that are on screen also refresh when the window gets focus again.
 * There is no stream for playlists, so this is the only way another tab's changes show up.
 */

export interface ListState {
  /** `idle`: never asked. A reload keeps `status: 'ready'` and the old `data` until the new copy arrives. */
  status: 'idle' | 'loading' | 'ready' | 'error'
  data?: PlaylistsView
  error?: string
}

export interface DetailState {
  status: 'loading' | 'ready' | 'error' | 'not-found'
  data?: PlaylistDetail
  error?: string
}

const IDLE: ListState = { status: 'idle' }

let list: ListState = IDLE
const details = new Map<string, DetailState>()
/** How many mounted hooks look at each copy: only those are refreshed on focus. */
let listUsers = 0
const detailUsers = new Map<string, number>()
const listeners = new Set<() => void>()

/** Per key: a request in flight, and whether a change arrived while it was (so it must run once more). */
interface Flight {
  running: boolean
  again: boolean
}
const LIST_KEY = '*'
const flights = new Map<string, Flight>()

function emit() {
  for (const l of [...listeners]) l()
}

export function subscribePlaylists(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export const listSnapshot = (): ListState => list
export const detailSnapshot = (id: string): DetailState | undefined => details.get(id)

const errorText = (e: unknown) => (e instanceof ApiError ? e.message : msg.errors.unexpected)

/** Runs `job` for `key`; a request for the same key while one is running makes it run again afterwards, so the newest state wins. */
async function once(key: string, job: () => Promise<void>): Promise<void> {
  const flight = flights.get(key) ?? { running: false, again: false }
  flights.set(key, flight)
  if (flight.running) {
    flight.again = true
    return
  }
  flight.running = true
  try {
    do {
      flight.again = false
      await job()
    } while (flight.again)
  } finally {
    flight.running = false
  }
}

/** Fetches the list. The first time (or after an error) it shows the loading state; later fetches replace the data silently. */
export function loadPlaylists(): Promise<void> {
  if (list.status === 'idle' || list.status === 'error') {
    list = { status: 'loading', data: list.data }
    emit()
  }
  return once(LIST_KEY, async () => {
    try {
      const data = await api.playlists()
      list = { status: 'ready', data }
    } catch (e) {
      // A failed silent refresh keeps what is on screen; only a first load shows the error.
      list = list.data ? list : { status: 'error', error: errorText(e) }
    }
    emit()
  })
}

/** Fetches one playlist with its songs; 404 is its own state (the playlist is gone, or was never the viewer's). */
export function loadPlaylist(id: string): Promise<void> {
  const have = details.get(id)
  if (!have || have.status === 'error') {
    details.set(id, { status: 'loading', data: have?.data })
    emit()
  }
  return once(`p${id}`, async () => {
    try {
      details.set(id, { status: 'ready', data: await api.playlist(id) })
    } catch (e) {
      const prev = details.get(id)
      if (e instanceof ApiError && e.status === 404) details.set(id, { status: 'not-found' })
      else if (!prev?.data) details.set(id, { status: 'error', error: errorText(e) })
    }
    emit()
  })
}

/** After a change: the list, and the playlist whose songs or name changed. */
export async function refreshPlaylists(id?: string): Promise<void> {
  await Promise.all([list.status === 'idle' ? Promise.resolve() : loadPlaylists(), id !== undefined && details.has(id) ? loadPlaylist(id) : Promise.resolve()])
}

/** A deleted playlist is forgotten at once, then the list is fetched again. */
export function forgetPlaylist(id: string): Promise<void> {
  details.delete(id)
  if (list.data) list = { ...list, data: { ...list.data, playlists: list.data.playlists.filter((p) => p.id !== id) } }
  emit()
  return refreshPlaylists()
}

function onFocus() {
  if (list.status === 'ready' && listUsers > 0) void loadPlaylists()
  for (const [id, users] of detailUsers) if (users > 0 && details.get(id)?.status === 'ready') void loadPlaylist(id)
}
let watching = false
function syncFocusWatch() {
  const want = listUsers > 0 || [...detailUsers.values()].some((n) => n > 0)
  if (want === watching) return
  watching = want
  if (want) window.addEventListener('focus', onFocus)
  else window.removeEventListener('focus', onFocus)
}

/** A hook started looking at the list (returns the matching release). */
export function watchList(): () => void {
  listUsers++
  syncFocusWatch()
  return () => {
    listUsers--
    syncFocusWatch()
  }
}

export function watchPlaylist(id: string): () => void {
  detailUsers.set(id, (detailUsers.get(id) ?? 0) + 1)
  syncFocusWatch()
  return () => {
    detailUsers.set(id, (detailUsers.get(id) ?? 1) - 1)
    syncFocusWatch()
  }
}

/** For tests: back to an empty cache. */
export function resetPlaylistStore(): void {
  list = IDLE
  details.clear()
  flights.clear()
  listUsers = 0
  detailUsers.clear()
  listeners.clear()
  if (watching) window.removeEventListener('focus', onFocus)
  watching = false
}
