import { beforeEach, describe, expect, it, vi } from 'vitest'
import { api, ApiError, type FavoritesView, type TrackInput } from '@/api/client.ts'
import { localeStore } from '@/lib/locale.ts'
import { showToast, toast } from '@/ui/index.ts'
import {
  favoritesSnapshot,
  isTrackLiked,
  likeFavorite,
  loadFavorites,
  resetFavoritesStore,
  setFavoriteShares,
  subscribeFavorites,
  toggleFavorite,
  unlikeFavorite,
  watchFavorites,
} from './favoritesStore.ts'

vi.mock('@/ui/index.ts', async (orig) => {
  const real = await orig<typeof import('@/ui/index.ts')>()
  return { ...real, toast: { message: vi.fn(), success: vi.fn(), error: vi.fn() }, showToast: vi.fn() }
})

const view = (urls: readonly string[] = ['https://www.youtube.com/watch?v=abcDEF12345']): FavoritesView => ({
  trackCount: urls.length,
  durationMs: urls.length * 180_000,
  covers: [],
  limit: 500,
  tracks: urls.map((url, i) => ({
    id: `${i + 1}`,
    title: `Song ${i + 1}`,
    url,
    durationMs: 180_000,
    thumbnailUrl: '',
    likedAt: '2026-11-20T10:00:00.000Z',
  })),
})

const input = (url = 'https://youtu.be/xyzUVW98765', title = 'New Song'): TrackInput => ({
  title,
  url,
  durationMs: 200_000,
  thumbnailUrl: '',
})

beforeEach(() => {
  vi.restoreAllMocks()
  vi.clearAllMocks()
  resetFavoritesStore()
  localeStore.set('zh-TW')
})

describe('favoritesStore', () => {
  it('loads favorites quietly without toasting on error and keeps stale data on background refresh failure', async () => {
    const spy = vi.spyOn(api, 'favorites').mockRejectedValueOnce(new ApiError(500, 'err', 'boom'))
    await loadFavorites()
    expect(favoritesSnapshot().status).toBe('error')
    expect(toast.error).not.toHaveBeenCalled()

    spy.mockResolvedValueOnce(view())
    await loadFavorites()
    expect(favoritesSnapshot().status).toBe('ready')
    expect(favoritesSnapshot().data?.trackCount).toBe(1)

    spy.mockRejectedValueOnce(new Error('network'))
    await loadFavorites()
    expect(favoritesSnapshot().status).toBe('ready')
    expect(favoritesSnapshot().data?.trackCount).toBe(1)
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('matches cross-URL YouTube links and passes the stored canonical url to unlikeTrack', async () => {
    vi.spyOn(api, 'favorites').mockResolvedValue(view(['https://www.youtube.com/watch?v=abcDEF12345']))
    const unlikeSpy = vi.spyOn(api, 'unlikeTrack').mockResolvedValue(undefined)

    await loadFavorites()
    expect(isTrackLiked('https://youtu.be/abcDEF12345')).toBe(true)

    await unlikeFavorite('https://youtu.be/abcDEF12345')
    expect(unlikeSpy).toHaveBeenCalledExactlyOnceWith('https://www.youtube.com/watch?v=abcDEF12345')
    expect(isTrackLiked('https://www.youtube.com/watch?v=abcDEF12345')).toBe(false)
  })

  it('optimistically likes, updates with server track, and reverts with localized limit toast on favorites_full', async () => {
    vi.spyOn(api, 'favorites').mockResolvedValue(view([]))
    await loadFavorites()

    let resolveLike!: (value: Awaited<ReturnType<typeof api.likeTrack>>) => void
    vi.spyOn(api, 'likeTrack').mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveLike = resolve
        }),
    )

    const p = likeFavorite(input())
    expect(isTrackLiked('https://www.youtube.com/watch?v=xyzUVW98765')).toBe(true)
    resolveLike({
      added: true,
      track: { id: '42', title: 'New Song', url: 'https://youtu.be/xyzUVW98765', durationMs: 200_000, thumbnailUrl: '', likedAt: '2026-11-21T00:00:00.000Z' },
    })
    await p
    expect(favoritesSnapshot().data?.tracks[0]?.id).toBe('42')

    vi.spyOn(api, 'likeTrack').mockRejectedValueOnce(new ApiError(409, 'favorites_full', 'full'))
    const ok = await toggleFavorite(input('https://example.test/overflow', 'Overflow'))
    expect(ok).toBe(false)
    expect(isTrackLiked('https://example.test/overflow')).toBe(false)
    expect(toast.error).toHaveBeenCalledWith('喜歡的歌曲已達上限（500 首）')
  })

  it('shows an Undo toast when unliking with undo option and restores when clicked, and reverts on failure', async () => {
    vi.spyOn(api, 'favorites').mockResolvedValue(view(['https://example.test/s1']))
    await loadFavorites()

    vi.spyOn(api, 'unlikeTrack').mockRejectedValueOnce(new ApiError(500, 'fail', '無法移除'))
    const failed = await unlikeFavorite('https://example.test/s1')
    expect(failed).toBe(false)
    expect(isTrackLiked('https://example.test/s1')).toBe(true)
    expect(toast.error).toHaveBeenCalledWith('無法移除')

    vi.spyOn(api, 'unlikeTrack').mockResolvedValueOnce(undefined)
    const likeSpy = vi.spyOn(api, 'likeTrack').mockResolvedValueOnce({
      added: true,
      track: { id: '99', title: 'Song 1', url: 'https://example.test/s1', durationMs: 180_000, thumbnailUrl: '', likedAt: '2026-11-21T00:00:00.000Z' },
    })

    const trackIn = input('https://example.test/s1', 'Song 1')
    await unlikeFavorite(trackIn.url, { undo: trackIn })
    expect(isTrackLiked(trackIn.url)).toBe(false)
    expect(showToast).toHaveBeenCalledTimes(1)
    const toastArg = vi.mocked(showToast).mock.calls[0]![0]
    expect(toastArg.message).toBe('已從喜歡的歌曲移除')
    toastArg.action?.onAction()
    await vi.waitFor(() => expect(likeSpy).toHaveBeenCalledWith(trackIn))
    expect(isTrackLiked(trackIn.url)).toBe(true)
    expect(toast.success).toHaveBeenCalledWith('已復原')
  })

  it('refreshes on window focus while watched and stops after release', async () => {
    const favSpy = vi.spyOn(api, 'favorites').mockResolvedValue(view([]))
    const unsub = subscribeFavorites(() => {})
    const release = watchFavorites()

    await loadFavorites()
    expect(favSpy).toHaveBeenCalledTimes(1)

    window.dispatchEvent(new Event('focus'))
    await vi.waitFor(() => expect(favSpy).toHaveBeenCalledTimes(2))

    release()
    window.dispatchEvent(new Event('focus'))
    expect(favSpy).toHaveBeenCalledTimes(2)
    unsub()
  })

  it('updates sharedGuildIds via setFavoriteShares, preserves them across optimistic like/unlike, and toasts on failure', async () => {
    vi.spyOn(api, 'favorites').mockResolvedValue({ ...view(['https://example.test/s1']), sharedGuildIds: ['g1'] })
    await loadFavorites()
    expect(favoritesSnapshot().data?.sharedGuildIds).toEqual(['g1'])

    const setSpy = vi.spyOn(api, 'setFavoritesShares').mockResolvedValueOnce({ guildIds: ['g1', 'g2'] })
    expect(await setFavoriteShares(['g1', 'g2'])).toEqual(['g1', 'g2'])
    expect(setSpy).toHaveBeenCalledWith(['g1', 'g2'])
    expect(favoritesSnapshot().data?.sharedGuildIds).toEqual(['g1', 'g2'])

    // Optimistic like & unlike keep sharedGuildIds intact
    vi.spyOn(api, 'likeTrack').mockResolvedValueOnce({
      added: true,
      track: { id: '2', title: 'S2', url: 'https://example.test/s2', durationMs: 1000, thumbnailUrl: '', likedAt: '2026-11-21T00:00:00.000Z' },
    })
    await likeFavorite(input('https://example.test/s2', 'S2'))
    expect(favoritesSnapshot().data?.sharedGuildIds).toEqual(['g1', 'g2'])

    setSpy.mockRejectedValueOnce(new ApiError(400, 'bad_guild', '只能公開到共同伺服器'))
    expect(await setFavoriteShares(['g9'])).toBeUndefined()
    expect(toast.error).toHaveBeenCalledWith('只能公開到共同伺服器')
    expect(favoritesSnapshot().data?.sharedGuildIds).toEqual(['g1', 'g2'])
  })
})
