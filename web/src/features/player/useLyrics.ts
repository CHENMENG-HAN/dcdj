import { useCallback, useEffect, useReducer, useState } from 'react'
import { api as defaultApi, ApiError, type Lyrics, type LyricsQueryOptions, type LyricsSource } from '@/api/client.ts'
import { msg } from '@/i18n/index.ts'
import { toast } from '@/ui/index.ts'

export interface LyricsSelection {
  source: LyricsSource
  lang?: string
}

export interface LyricsApi {
  lyrics: (guildId: string, trackId: string, opts?: LyricsQueryOptions) => Promise<Lyrics>
  reportLyrics: (guildId: string, trackId: string, opts?: LyricsQueryOptions) => Promise<void>
}

export type LyricsState = { kind: 'nothing' } | { kind: 'loading' } | { kind: 'error' } | { kind: 'ready'; lyrics: Lyrics }

const MAX_CACHED = 50
// Module level: switching tabs (which unmounts the view) or closing and reopening the player does not fetch again.
const cache = new Map<string, Lyrics>()
const cacheKey = (guildId: string, trackId: string, url: string, sel: LyricsSelection | null) =>
  JSON.stringify([guildId, trackId, url, sel?.source ?? null, sel?.lang ?? null])

const remember = (key: string, lyrics: Lyrics) => {
  cache.delete(key)
  cache.set(key, lyrics)
  if (cache.size > MAX_CACHED) cache.delete(cache.keys().next().value!)
}

const forgetTrack = (guildId: string, trackId: string, url: string) => {
  const prefix = JSON.stringify([guildId, trackId, url]).slice(0, -1) + ','
  for (const k of cache.keys()) {
    if (k.startsWith(prefix)) cache.delete(k)
  }
}

/** Tests start from an empty cache. */
export const clearLyricsCache = () => cache.clear()

/**
 * Lyrics of the playing track, fetched only while `enabled` (the lyrics tab is showing). A response for a
 * track that is no longer playing is dropped: the track id alone does not tell tracks apart (the music server
 * numbers from 1 again after a restart), so the cache key and the check both take the url as well. 409 `track_changed` means the viewer's view is a moment behind:
 * keep waiting, the new track id arrives with the next state.
 */
export function useLyrics({ guildId, trackId, url, enabled, api = defaultApi }: { guildId: string; trackId: string | null; url: string | null; enabled: boolean; api?: LyricsApi }) {
  const trackKey = trackId === null || url === null ? null : JSON.stringify([guildId, trackId, url])
  const [sel, setSel] = useState<{ trackKey: string | null; value: LyricsSelection | null }>({ trackKey: null, value: null })
  const selection = sel.trackKey === trackKey ? sel.value : null
  const key = trackId === null || url === null ? null : cacheKey(guildId, trackId, url, selection)
  const [, rerender] = useReducer((n: number) => n + 1, 0)
  const [failure, setFailure] = useState<{ key: string; kind: 'error' | 'nothing' } | null>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (!enabled || key === null || trackId === null || cache.has(key)) return
    let current = true
    const req = selection ? api.lyrics(guildId, trackId, selection) : api.lyrics(guildId, trackId)
    req
      .then((lyrics) => {
        if (lyrics.trackId !== trackId || lyrics.url !== url) return
        remember(key, lyrics)
        // Also populate the concrete source/lang slot so switching back to the auto-selected source is instant.
        if (selection === null && lyrics.source) {
          remember(cacheKey(guildId, trackId, url, { source: lyrics.source, lang: lyrics.lang }), lyrics)
        }
        if (current) rerender()
      })
      .catch((e: unknown) => {
        if (!current) return
        if (e instanceof ApiError && e.code === 'track_changed') return
        setFailure({ key, kind: e instanceof ApiError && e.code === 'nothing_playing' ? 'nothing' : 'error' })
      })
    return () => {
      current = false
    }
  }, [enabled, key, guildId, trackId, url, selection, attempt, api])

  const cached = key === null ? undefined : cache.get(key)
  const state: LyricsState =
    key === null
      ? { kind: 'nothing' }
      : cached
        ? { kind: 'ready', lyrics: cached }
        : failure?.key === key
          ? { kind: failure.kind }
          : { kind: 'loading' }

  const retry = useCallback(() => {
    setFailure(null)
    setAttempt((n) => n + 1)
  }, [])

  const selectSource = useCallback(
    (next: LyricsSelection) => {
      setFailure(null)
      setSel({ trackKey, value: next })
    },
    [trackKey],
  )

  /** The lyrics are wrong: the bot forgets the active source; if another source exists, reload into it, otherwise show "not found". */
  const report = useCallback(async () => {
    if (key === null || trackId === null || url === null) return
    const active = cache.get(key)
    const opts = active?.source ? { source: active.source, ...(active.lang ? { lang: active.lang } : {}) } : undefined
    try {
      await (opts ? api.reportLyrics(guildId, trackId, opts) : api.reportLyrics(guildId, trackId))
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : msg.lyrics.reportFailed)
      return
    }
    forgetTrack(guildId, trackId, url)
    const hasOther = (active?.available ?? []).some(
      (o) => !(o.source === active?.source && (o.lang ?? undefined) === (active?.lang ?? undefined)),
    )
    setFailure(null)
    setSel({ trackKey, value: null })
    if (hasOther) {
      setAttempt((n) => n + 1)
    } else {
      remember(cacheKey(guildId, trackId, url, null), { trackId, url, status: 'none' })
      rerender()
    }
    toast.success(msg.lyrics.reported)
  }, [api, guildId, key, trackId, trackKey, url])

  return { state, retry, report, selectSource }
}
