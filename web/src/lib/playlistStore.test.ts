import { beforeEach, describe, expect, it, vi } from 'vitest'
import { api, ApiError } from '@/api/client.ts'
import { playlist, playlistDetail } from '@/test/fixtures.ts'
import { detailSnapshot, forgetPlaylist, listSnapshot, loadPlaylist, loadPlaylists, refreshPlaylists, resetPlaylistStore, subscribePlaylists, watchList, watchPlaylist } from './playlistStore.ts'

const view = (...names: string[]) => ({ playlists: names.map((name, i) => playlist(i + 1, { name })), limits: { maxPlaylists: 100, maxPlaylistSize: 1000 } })

beforeEach(() => {
  resetPlaylistStore()
  vi.restoreAllMocks()
})

describe('the list', () => {
  it('starts idle, shows loading on the first fetch, then the data', async () => {
    const spy = vi.spyOn(api, 'playlists').mockResolvedValue(view('A'))
    expect(listSnapshot().status).toBe('idle')
    const done = loadPlaylists()
    expect(listSnapshot().status).toBe('loading')
    await done
    expect(listSnapshot()).toMatchObject({ status: 'ready', data: { playlists: [{ name: 'A' }] } })
    expect(spy).toHaveBeenCalledTimes(1)
  })

  it('keeps the old data on screen (no loading flash) while a later fetch runs, and replaces it', async () => {
    const spy = vi.spyOn(api, 'playlists').mockResolvedValueOnce(view('A')).mockResolvedValueOnce(view('A', 'B'))
    await loadPlaylists()
    const again = loadPlaylists()
    expect(listSnapshot().status).toBe('ready')
    await again
    expect(listSnapshot().data?.playlists).toHaveLength(2)
    expect(spy).toHaveBeenCalledTimes(2)
  })

  it('keeps what it has when a silent refresh fails, and reports an error only on a first load', async () => {
    vi.spyOn(api, 'playlists').mockRejectedValueOnce(new ApiError(503, 'failed', '暫時無法使用'))
    await loadPlaylists()
    expect(listSnapshot()).toMatchObject({ status: 'error', error: '暫時無法使用' })
    vi.spyOn(api, 'playlists').mockResolvedValueOnce(view('A')).mockRejectedValueOnce(new ApiError(503, 'failed', 'x'))
    await loadPlaylists()
    await loadPlaylists()
    expect(listSnapshot()).toMatchObject({ status: 'ready', data: { playlists: [{ name: 'A' }] } })
  })

  it('runs once more when a change arrives while a fetch is in flight, so the newest state wins', async () => {
    let release!: (v: ReturnType<typeof view>) => void
    const spy = vi
      .spyOn(api, 'playlists')
      .mockImplementationOnce(() => new Promise((r) => (release = r)))
      .mockResolvedValueOnce(view('A', 'B'))
    const first = loadPlaylists()
    void loadPlaylists() // a mutation finished meanwhile
    release(view('A'))
    await first
    expect(spy).toHaveBeenCalledTimes(2)
    expect(listSnapshot().data?.playlists).toHaveLength(2)
  })

  it('tells subscribers about every change', async () => {
    vi.spyOn(api, 'playlists').mockResolvedValue(view('A'))
    const seen = vi.fn()
    const off = subscribePlaylists(seen)
    await loadPlaylists()
    expect(seen).toHaveBeenCalled()
    seen.mockClear()
    off()
    await loadPlaylists()
    expect(seen).not.toHaveBeenCalled()
  })
})

describe('one playlist', () => {
  it('loads, and refreshes together with the list after a change', async () => {
    const list = vi.spyOn(api, 'playlists').mockResolvedValue(view('A'))
    const one = vi.spyOn(api, 'playlist').mockResolvedValueOnce(playlistDetail(1, 2)).mockResolvedValueOnce(playlistDetail(1, 3))
    await loadPlaylists()
    await loadPlaylist('1')
    expect(detailSnapshot('1')).toMatchObject({ status: 'ready', data: { tracks: [{}, {}] } })
    await refreshPlaylists('1')
    expect(detailSnapshot('1')?.data?.tracks).toHaveLength(3)
    expect(list).toHaveBeenCalledTimes(2)
    expect(one).toHaveBeenCalledTimes(2)
  })

  it('does not fetch a list that nobody asked for after a change', async () => {
    const list = vi.spyOn(api, 'playlists').mockResolvedValue(view('A'))
    await refreshPlaylists()
    expect(list).not.toHaveBeenCalled()
  })

  it('has a not-found state for a 404, and an error state otherwise', async () => {
    vi.spyOn(api, 'playlist').mockRejectedValueOnce(new ApiError(404, 'not_found', 'x')).mockRejectedValueOnce(new ApiError(503, 'failed', '暫時無法使用'))
    await loadPlaylist('9')
    expect(detailSnapshot('9')?.status).toBe('not-found')
    await loadPlaylist('8')
    expect(detailSnapshot('8')).toMatchObject({ status: 'error', error: '暫時無法使用' })
  })

  it('forgets a deleted playlist at once, and removes it from the list before the refetch arrives', async () => {
    vi.spyOn(api, 'playlists').mockResolvedValueOnce(view('A', 'B')).mockResolvedValue(view('B'))
    vi.spyOn(api, 'playlist').mockResolvedValue(playlistDetail(1))
    await loadPlaylists()
    await loadPlaylist('1')
    const done = forgetPlaylist('1')
    expect(detailSnapshot('1')).toBeUndefined()
    expect(listSnapshot().data?.playlists.map((p) => p.id)).toEqual(['2'])
    await done
  })
})

describe('refreshing when the window gets focus', () => {
  it('refetches what is on screen and was loaded, and nothing once it is released', async () => {
    const list = vi.spyOn(api, 'playlists').mockResolvedValue(view('A'))
    const one = vi.spyOn(api, 'playlist').mockResolvedValue(playlistDetail(1))
    await loadPlaylists()
    await loadPlaylist('1')
    const releaseList = watchList()
    const releaseOne = watchPlaylist('1')
    window.dispatchEvent(new Event('focus'))
    await vi.waitFor(() => expect(list).toHaveBeenCalledTimes(2))
    await vi.waitFor(() => expect(one).toHaveBeenCalledTimes(2))
    releaseList()
    releaseOne()
    window.dispatchEvent(new Event('focus'))
    await Promise.resolve()
    expect(list).toHaveBeenCalledTimes(2)
    expect(one).toHaveBeenCalledTimes(2)
  })

  it('does not fetch a list that was never loaded', () => {
    const list = vi.spyOn(api, 'playlists').mockResolvedValue(view('A'))
    const release = watchList()
    window.dispatchEvent(new Event('focus'))
    expect(list).not.toHaveBeenCalled()
    release()
  })
})
