const YOUTUBE_HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtube-nocookie.com', 'www.youtube-nocookie.com'])
const ID = /^[\w-]{6,}$/

/**
 * What identifies a track across the different URLs that point at it: a YouTube video id when the
 * link has one (watch, youtu.be, shorts, embed, live; music.youtube.com too), otherwise the link
 * itself without scheme, "www.", fragment and trailing slash.
 */
export function trackKey(url: string): string {
  let parsed: URL
  try {
    parsed = new URL(url.trim())
  } catch {
    return `raw:${url.trim()}`
  }
  const host = parsed.hostname.toLowerCase()
  let id: string | null = null
  if (host === 'youtu.be') id = parsed.pathname.split('/')[1] ?? null
  else if (YOUTUBE_HOSTS.has(host)) {
    if (parsed.pathname === '/watch') id = parsed.searchParams.get('v')
    else id = /^\/(?:shorts|embed|live|v)\/([\w-]+)/.exec(parsed.pathname)?.[1] ?? null
  }
  if (id && ID.test(id)) return `yt:${id}`
  const path = parsed.pathname.replace(/\/+$/, '')
  return `url:${host.replace(/^www\./, '')}${path}${parsed.search}`
}
