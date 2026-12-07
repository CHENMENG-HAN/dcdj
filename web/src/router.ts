import { useCallback, useEffect, useState } from 'react'

/**
 * A deliberately tiny router: the console has a handful of screens, so a dependency would be overkill.
 *   /                  -> servers you share with the bot
 *   /g/:id             -> that server's home (shared playlists, your playlists, recently played)
 *   /g/:id/queue       -> that server's player and queue
 *   /g/:id/search      -> that server's search page
 *   /g/:id/history     -> that server's play history
 *   /g/:id/charts      -> that server's rankings
 *   /g/:id/quiz        -> that server's music quiz
 *   /g/:id/playlists   -> the viewer's playlists; /g/:id/playlists/:playlistId one of them
 *   /g/:id/shared/:playlistId -> a playlist shared to that server (read-only)
 *   /settings          -> settings (personal tab); /settings/personal, /settings/server[/:id], /settings/system
 *   /dev/gallery       -> component gallery (development builds only; see App.tsx)
 */
export type SettingsTab = 'personal' | 'server' | 'system'

export type Route =
  | { name: 'home' }
  | { name: 'guild-home'; guildId: string }
  | { name: 'guild'; guildId: string }
  | { name: 'guild-search'; guildId: string }
  | { name: 'guild-history'; guildId: string }
  | { name: 'guild-charts'; guildId: string }
  | { name: 'guild-quiz'; guildId: string }
  | { name: 'guild-playlists'; guildId: string }
  | { name: 'guild-playlist'; guildId: string; playlistId: string }
  | { name: 'guild-shared-playlist'; guildId: string; playlistId: string }
  | { name: 'guild-favorites'; guildId: string }
  | { name: 'settings'; tab: SettingsTab; guildId?: string }
  | { name: 'dev-gallery' }
  | { name: 'not-found' }

export function parseRoute(pathname: string): Route {
  if (pathname === '/' || pathname === '') return { name: 'home' }
  if (pathname === '/dev/gallery' || pathname === '/dev/gallery/') return { name: 'dev-gallery' }
  const st = /^\/settings(?:\/(personal|system|server(?:\/(\d{5,25}))?))?\/?$/.exec(pathname)
  if (st) {
    const tab = (st[1]?.startsWith('server') ? 'server' : (st[1] ?? 'personal')) as SettingsTab
    return st[2] ? { name: 'settings', tab, guildId: st[2] } : { name: 'settings', tab }
  }
  const pl = /^\/g\/(\d{5,25})\/playlists(?:\/(\d{1,15}))?\/?$/.exec(pathname)
  if (pl) return pl[2] ? { name: 'guild-playlist', guildId: pl[1]!, playlistId: pl[2] } : { name: 'guild-playlists', guildId: pl[1]! }
  const sh = /^\/g\/(\d{5,25})\/shared\/(\d{1,15}|fav:\d{5,25})\/?$/.exec(pathname)
  if (sh) return { name: 'guild-shared-playlist', guildId: sh[1]!, playlistId: sh[2]! }
  const m = /^\/g\/(\d{5,25})(\/queue|\/search|\/history|\/charts|\/quiz|\/favorites)?\/?$/.exec(pathname)
  if (!m) return { name: 'not-found' }
  if (m[2] === '/queue') return { name: 'guild', guildId: m[1]! }
  if (m[2] === '/search') return { name: 'guild-search', guildId: m[1]! }
  if (m[2] === '/history') return { name: 'guild-history', guildId: m[1]! }
  if (m[2] === '/charts') return { name: 'guild-charts', guildId: m[1]! }
  if (m[2] === '/quiz') return { name: 'guild-quiz', guildId: m[1]! }
  if (m[2] === '/favorites') return { name: 'guild-favorites', guildId: m[1]! }
  return { name: 'guild-home', guildId: m[1]! }
}

/** A server's home page: where login, the server picker and `/web` land. */
export function guildPath(guildId: string): string {
  return `/g/${guildId}`
}

export function queuePath(guildId: string): string {
  return `/g/${guildId}/queue`
}

export function sharedPlaylistPath(guildId: string, playlistId: string): string {
  return `/g/${guildId}/shared/${playlistId}`
}

export function searchPath(guildId: string): string {
  return `/g/${guildId}/search`
}

export function historyPath(guildId: string): string {
  return `/g/${guildId}/history`
}

export function chartsPath(guildId: string): string {
  return `/g/${guildId}/charts`
}

export function quizPath(guildId: string): string {
  return `/g/${guildId}/quiz`
}

export function playlistsPath(guildId: string): string {
  return `/g/${guildId}/playlists`
}

export function playlistPath(guildId: string, playlistId: string): string {
  return `/g/${guildId}/playlists/${playlistId}`
}

export function favoritesPath(guildId: string): string {
  return `/g/${guildId}/favorites`
}

/** `server` takes an optional guild; without one the page picks (the last opened one, or asks). */
export function settingsPath(tab: SettingsTab = 'personal', guildId?: string): string {
  return tab === 'server' && guildId ? `/settings/server/${guildId}` : `/settings/${tab}`
}

export function useRoute() {
  const [route, setRoute] = useState<Route>(() => parseRoute(window.location.pathname))

  useEffect(() => {
    const onPop = () => setRoute(parseRoute(window.location.pathname))
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])

  /** `replace` swaps the current history entry (redirects), so Back does not bounce. */
  const navigate = useCallback((path: string, options?: { replace?: boolean }) => {
    if (options?.replace) window.history.replaceState(null, '', path)
    else window.history.pushState(null, '', path)
    setRoute(parseRoute(path))
    window.scrollTo(0, 0)
  }, [])

  return { route, navigate }
}
