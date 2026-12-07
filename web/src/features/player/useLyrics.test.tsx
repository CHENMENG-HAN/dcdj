import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Lyrics, LyricsQueryOptions } from '@/api/client.ts'
import { clearLyricsCache, useLyrics } from './useLyrics.ts'

const lyrics = (trackId: string, url: string, text = 'la', extra: Partial<Lyrics> = {}): Lyrics => ({
  trackId,
  url,
  status: 'synced',
  lines: [{ timeMs: 0, text }],
  ...extra,
})

function setup(answer: (guildId: string, trackId: string, opts?: LyricsQueryOptions) => Promise<Lyrics>) {
  const api = { lyrics: vi.fn(answer), reportLyrics: vi.fn(async () => undefined) }
  const hook = renderHook((p: { trackId: string | null; url: string | null }) => useLyrics({ guildId: 'g', ...p, enabled: true, api }), {
    initialProps: { trackId: '1', url: 'https://a.test/song' } as { trackId: string | null; url: string | null },
  })
  return { api, ...hook }
}

describe('useLyrics: tracks are told apart by id and url', () => {
  beforeEach(() => clearLyricsCache())

  it('does not serve one song\'s lyrics for another that got the same track id (the music server restarted)', async () => {
    const { api, result, rerender } = setup(async (_g, id) => lyrics(id, id === '1' ? 'https://a.test/song' : 'unused'))
    await waitFor(() => expect(result.current.state.kind).toBe('ready'))
    expect(api.lyrics).toHaveBeenCalledTimes(1)

    api.lyrics.mockImplementation(async (_g, id) => lyrics(id, 'https://b.test/other', 'other song'))
    rerender({ trackId: '1', url: 'https://b.test/other' })
    expect(result.current.state.kind).toBe('loading') // the cached answer belongs to another url
    await waitFor(() => expect(result.current.state).toMatchObject({ kind: 'ready', lyrics: { url: 'https://b.test/other' } }))
    expect(api.lyrics).toHaveBeenCalledTimes(2)
  })

  it('keeps one cached answer per guild, id and url', async () => {
    const { api, result, rerender } = setup(async (_g, id) => lyrics(id, 'https://a.test/song'))
    await waitFor(() => expect(result.current.state.kind).toBe('ready'))
    rerender({ trackId: '2', url: 'https://a.test/song' })
    await waitFor(() => expect(api.lyrics).toHaveBeenCalledTimes(2))
    rerender({ trackId: '1', url: 'https://a.test/song' })
    expect(result.current.state.kind).toBe('ready')
    expect(api.lyrics).toHaveBeenCalledTimes(2)
  })

  it('drops an answer whose url is not the current track\'s, even with the right id', async () => {
    const { result } = setup(async (_g, id) => lyrics(id, 'https://elsewhere.test/other'))
    await new Promise((r) => setTimeout(r, 20))
    expect(result.current.state.kind).toBe('loading')
  })

  it('drops an answer whose id is not the current track\'s', async () => {
    const { result } = setup(async () => lyrics('9', 'https://a.test/song'))
    await new Promise((r) => setTimeout(r, 20))
    expect(result.current.state.kind).toBe('loading')
  })

  it('shows nothing while no track plays', () => {
    const { result, rerender } = setup(async (_g, id) => lyrics(id, 'https://a.test/song'))
    rerender({ trackId: null, url: null })
    expect(result.current.state.kind).toBe('nothing')
  })
})

describe('useLyrics: multi-source switching and per-source report', () => {
  beforeEach(() => clearLyricsCache())

  const available = [
    { source: 'lrclib' as const, label: 'LRCLIB' },
    { source: 'youtube' as const, lang: 'zh-Hant', label: '繁體中文' },
  ]

  it('switches sources, caches each source/lang, and resets selection on track change', async () => {
    const { api, result, rerender } = setup(async (_g, id, opts) => {
      if (id === '2') return lyrics(id, 'https://b.test/2', 'track 2')
      if (opts?.source === 'youtube') {
        return lyrics(id, 'https://a.test/song', 'yt zh', { source: 'youtube', lang: opts.lang, available })
      }
      return lyrics(id, 'https://a.test/song', 'lrclib line', { source: 'lrclib', available })
    })

    await waitFor(() => expect(result.current.state).toMatchObject({ kind: 'ready', lyrics: { source: 'lrclib' } }))
    expect(api.lyrics).toHaveBeenCalledWith('g', '1')

    act(() => result.current.selectSource({ source: 'youtube', lang: 'zh-Hant' }))
    await waitFor(() => expect(result.current.state).toMatchObject({ kind: 'ready', lyrics: { source: 'youtube', lang: 'zh-Hant', lines: [{ timeMs: 0, text: 'yt zh' }] } }))
    expect(api.lyrics).toHaveBeenCalledWith('g', '1', { source: 'youtube', lang: 'zh-Hant' })

    // Switching back to lrclib is instant from cache.
    act(() => result.current.selectSource({ source: 'lrclib' }))
    expect(result.current.state).toMatchObject({ kind: 'ready', lyrics: { source: 'lrclib', lines: [{ timeMs: 0, text: 'lrclib line' }] } })
    expect(api.lyrics).toHaveBeenCalledTimes(2)

    // Track change resets selection back to auto (undefined opts).
    act(() => result.current.selectSource({ source: 'youtube', lang: 'zh-Hant' }))
    rerender({ trackId: '2', url: 'https://b.test/2' })
    await waitFor(() => expect(result.current.state).toMatchObject({ kind: 'ready', lyrics: { url: 'https://b.test/2' } }))
    expect(api.lyrics).toHaveBeenLastCalledWith('g', '2')
  })

  it('reports the active source and falls back to remaining sources when available', async () => {
    let lrclibReported = false
    const { api, result } = setup(async (_g, id) => {
      if (!lrclibReported) return lyrics(id, 'https://a.test/song', 'lrclib line', { source: 'lrclib', available })
      return lyrics(id, 'https://a.test/song', 'yt fallback', { source: 'youtube', lang: 'zh-Hant', available: [available[1]!] })
    })

    await waitFor(() => expect(result.current.state).toMatchObject({ kind: 'ready', lyrics: { source: 'lrclib' } }))
    lrclibReported = true
    await act(async () => {
      await result.current.report()
    })
    expect(api.reportLyrics).toHaveBeenCalledWith('g', '1', { source: 'lrclib' })
    await waitFor(() => expect(result.current.state).toMatchObject({ kind: 'ready', lyrics: { source: 'youtube', lang: 'zh-Hant' } }))

    // Reporting the last remaining source ends in status: 'none'.
    await act(async () => {
      await result.current.report()
    })
    expect(api.reportLyrics).toHaveBeenCalledWith('g', '1', { source: 'youtube', lang: 'zh-Hant' })
    expect(result.current.state).toMatchObject({ kind: 'ready', lyrics: { status: 'none' } })
  })
})
