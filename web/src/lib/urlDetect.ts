export type UrlKind = 'video' | 'playlist' | 'spotifyTrack' | 'spotifyList' | 'other'

export const isSpotify = (kind: UrlKind) => kind === 'spotifyTrack' || kind === 'spotifyList'

export interface DetectedUrl {
  kind: UrlKind
  /** The trimmed text the user entered. */
  url: string
}

const YOUTUBE_HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtube-nocookie.com', 'www.youtube-nocookie.com'])
const SOUNDCLOUD_HOSTS = new Set(['soundcloud.com', 'www.soundcloud.com', 'm.soundcloud.com'])
const SPOTIFY_HOSTS = new Set(['open.spotify.com'])
const SPOTIFY_PATH = /^\/(?:intl-[a-z]{2}(?:-[a-z]{2,4})?\/)?(track|album|playlist)\/[A-Za-z0-9]+\/?$/i
const SPOTIFY_URI = /^spotify:(track|album|playlist):[A-Za-z0-9]+$/i
const VIDEO_PATH = /^\/(shorts|embed|live|v)\/[\w-]{6,}/

/**
 * Whether the input is an http(s) link, and what adding it would do (DESIGN.md "Search and command palette").
 * Text that merely contains a link ("lofi https://...") is a search, not a link.
 */
export function detectUrl(input: string): DetectedUrl | null {
  const url = input.trim()
  const uri = SPOTIFY_URI.exec(url)
  if (uri) return { kind: uri[1]!.toLowerCase() === 'track' ? 'spotifyTrack' : 'spotifyList', url }
  if (!/^https?:\/\/\S+$/i.test(url)) return null
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return null
  }
  const host = parsed.hostname.toLowerCase()

  if (SPOTIFY_HOSTS.has(host)) {
    const match = SPOTIFY_PATH.exec(parsed.pathname)
    if (match) return { kind: match[1]!.toLowerCase() === 'track' ? 'spotifyTrack' : 'spotifyList', url }
    return { kind: 'other', url }
  }

  if (host === 'youtu.be') return { kind: parsed.searchParams.has('list') ? 'playlist' : parsed.pathname.length > 1 ? 'video' : 'other', url }
  if (YOUTUBE_HOSTS.has(host)) {
    if (parsed.searchParams.has('list')) return { kind: 'playlist', url }
    if (parsed.pathname === '/watch' && parsed.searchParams.has('v')) return { kind: 'video', url }
    if (VIDEO_PATH.test(parsed.pathname)) return { kind: 'video', url }
    return { kind: 'other', url }
  }
  if (SOUNDCLOUD_HOSTS.has(host) && /\/sets\/[^/]+/.test(parsed.pathname)) return { kind: 'playlist', url }
  return { kind: 'other', url }
}
