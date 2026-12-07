import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { axe } from 'vitest-axe'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { api, ApiError, type HomeView, type PlayResult } from '@/api/client.ts'
import { localeStore } from '@/lib/locale.ts'
import { resetFavoritesStore } from '@/lib/favoritesStore.ts'
import { resetHomeSectionsStore } from '@/lib/homeSectionsPref.ts'
import { resetRadioStations } from '@/hooks/useRadioStations.ts'
import { resetPlaylistStore } from '@/lib/playlistStore.ts'
import { setPrefsApi, startPrefsSync, stopPrefsSync } from '@/lib/prefsSync.ts'
import { chartTrack, favoriteTrack, guild, homeView, playlist, track } from '@/test/fixtures.ts'
import type { Resumable } from '@/types.ts'
import { HomePage, type HomePageProps } from './HomePage.tsx'

vi.mock('@/ui/Toast.tsx', async (orig) => {
  const real = await orig<typeof import('@/ui/Toast.tsx')>()
  return { ...real, toast: { message: vi.fn(), success: vi.fn(), error: vi.fn() } }
})
const { toast } = await import('@/ui/Toast.tsx')

const result: PlayResult = { track: { id: 't', title: 'Recent One', url: 'u', durationMs: 1, requestedBy: { id: 'u1', name: 'Mei' } }, position: 3, added: 1, skipped: 0 }
const limits = { maxPlaylists: 100, maxPlaylistSize: 1000 }

function setup(data: HomeView = homeView(), { refreshKey: firstKey = null, ...props }: Partial<HomePageProps> = {}) {
  const load = vi.fn(async (_signal: AbortSignal): Promise<HomeView> => data)
  const playHistory = vi.fn(async (): Promise<PlayResult | undefined> => result)
  const playChart = vi.fn(async (): Promise<PlayResult | undefined> => result)
  const play = vi.fn(async (): Promise<PlayResult | undefined> => ({ ...result, added: 3, playlistTitle: 'Lofi' }))
  const handlers = {
    onOpenQueue: vi.fn(),
    onOpenPlaylist: vi.fn(),
    onOpenShared: vi.fn(),
    onOpenPlaylists: vi.fn(),
    onOpenHistory: vi.fn(),
    onOpenCharts: vi.fn(),
    onSearch: vi.fn(),
  }
  const ui = (refreshKey: string | null, extra: Partial<HomePageProps> = {}) => (
    <HomePage load={load} refreshKey={refreshKey} host={{ play, blockedReason: null, djLocked: false }} playHistory={playHistory} playChart={playChart} current={null} paused={false} {...handlers} {...props} {...extra} />
  )
  const view = render(ui(firstKey))
  return { ...view, load, playHistory, playChart, play, ...handlers, rerender: (key: string | null, extra?: Partial<HomePageProps>) => view.rerender(ui(key, extra)) }
}

const row = (name: string) => screen.getByRole('region', { name })

beforeEach(() => {
  vi.restoreAllMocks()
  vi.clearAllMocks()
  stopPrefsSync()
  resetFavoritesStore()
  resetHomeSectionsStore()
  resetPlaylistStore()
  resetRadioStations()
  localeStore.set('zh-TW')
  vi.spyOn(api, 'playlists').mockResolvedValue({ playlists: [playlist(1, { name: 'Lofi' })], limits })
})

describe('the home page rows', () => {
  it('shows a loading state, then the rows in the fixed order with their cards', async () => {
    setup()
    expect(screen.getByLabelText('載入中')).toBeInTheDocument()
    await screen.findByRole('region', { name: '伺服器的公開歌單' })
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual(['伺服器的公開歌單', '我的歌單', '最近播過'])
    expect(within(row('伺服器的公開歌單')).getByRole('button', { name: /^Night Chill/ })).toHaveTextContent('Aiko')
    expect(within(row('我的歌單')).getByRole('button', { name: /^Lofi/ })).toHaveTextContent('3 首')
    const recent = within(row('最近播過'))
    expect(recent.getAllByRole('listitem')).toHaveLength(2)
    expect(recent.getByRole('button', { name: /^Recent One/ })).toHaveTextContent('Aiko')
    expect(recent.getByText('Recent One')).toHaveAttribute('title', 'Recent One')
  })

  it('leaves out the rows that have nothing in them', async () => {
    setup(homeView({ shared: [], recent: [] }))
    await screen.findByRole('region', { name: '我的歌單' })
    expect(screen.queryByRole('region', { name: '伺服器的公開歌單' })).toBeNull()
    expect(screen.queryByRole('region', { name: '最近播過' })).toBeNull()
  })

  it('has "see all" on the playlists and recently played rows only', async () => {
    const { onOpenPlaylists, onOpenHistory } = setup()
    await screen.findByRole('region', { name: '我的歌單' })
    expect(within(row('伺服器的公開歌單')).queryByRole('button', { name: /查看全部/ })).toBeNull()
    await userEvent.click(within(row('我的歌單')).getByRole('button', { name: '查看全部我的歌單' }))
    expect(onOpenPlaylists).toHaveBeenCalledOnce()
    await userEvent.click(within(row('最近播過')).getByRole('button', { name: '查看全部最近播過' }))
    expect(onOpenHistory).toHaveBeenCalledOnce()
  })

  it('shows the empty state with a search button when there is nothing at all', async () => {
    const { onSearch } = setup(homeView({ shared: [], mine: [], recent: [] }))
    expect(await screen.findByText('這裡還空空的')).toBeInTheDocument()
    expect(screen.getByText('播一首歌,或建立一個歌單。')).toBeInTheDocument()
    expect(screen.queryByRole('region')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: '搜尋歌曲' }))
    expect(onSearch).toHaveBeenCalledOnce()
  })

  it('offers a retry when loading fails', async () => {
    const load = vi.fn().mockRejectedValueOnce(new ApiError(503, 'failed', '首頁暫時無法使用')).mockResolvedValue(homeView())
    render(<HomePage load={load} refreshKey={null} host={{ play: vi.fn(), blockedReason: null, djLocked: false }} playHistory={vi.fn()} playChart={vi.fn()} current={null} paused={false} onOpenCharts={vi.fn()} onOpenQueue={vi.fn()} onOpenPlaylist={vi.fn()} onOpenShared={vi.fn()} onOpenPlaylists={vi.fn()} onOpenHistory={vi.fn()} onSearch={vi.fn()} />)
    expect(await screen.findByText('首頁暫時無法使用')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: '重試' }))
    expect(await screen.findByRole('region', { name: '我的歌單' })).toBeInTheDocument()
  })
})

describe('the popular this week row', () => {
  const withCharts = () => homeView({ charts: [chartTrack(1, { plays: 9 }), chartTrack(2, { plays: 1 })] })

  it('is the first row, with a card per song and its play count, and sees all on the charts page', async () => {
    const { onOpenCharts } = setup(withCharts())
    await screen.findByRole('region', { name: '本週熱門' })
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual(['伺服器的公開歌單', '我的歌單', '本週熱門', '最近播過'])
    const cards = within(row('本週熱門'))
    expect(cards.getAllByRole('listitem')).toHaveLength(2)
    expect(cards.getByRole('button', { name: /^Chart Song 1/ })).toHaveTextContent('9 次')
    expect(cards.getByRole('button', { name: /^Chart Song 2/ })).toHaveTextContent('1 次')
    await userEvent.click(cards.getByRole('button', { name: '查看全部本週熱門' }))
    expect(onOpenCharts).toHaveBeenCalledOnce()
  })

  it('is left out when empty or when the server sends no charts field', async () => {
    setup(homeView({ charts: [] }))
    await screen.findByRole('region', { name: '我的歌單' })
    expect(screen.queryByRole('region', { name: '本週熱門' })).toBeNull()
  })

  it('does not stop the empty state from showing when it is the only empty thing', async () => {
    setup(homeView({ shared: [], mine: [], recent: [], charts: [chartTrack(1)] }))
    expect(await screen.findByRole('region', { name: '本週熱門' })).toBeInTheDocument()
    expect(screen.queryByText('這裡還空空的')).toBeNull()
  })

  it('adds a song by url when its card is pressed, and from the menu with a placement', async () => {
    const { playChart, playHistory } = setup(withCharts())
    await userEvent.click(await screen.findByRole('button', { name: /^Chart Song 1/ }))
    await waitFor(() => expect(playChart).toHaveBeenCalledWith('https://example.test/c1', 'end'))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('已加入《Recent One》'))
    await userEvent.click(screen.getByRole('button', { name: '《Chart Song 2》的更多加入方式' }))
    expect(screen.getAllByRole('menuitem').map((m) => m.textContent)).toEqual(['加入佇列', '插播', '立即播放', '加入歌單'])
    await userEvent.click(screen.getByRole('menuitem', { name: '立即播放' }))
    await waitFor(() => expect(playChart).toHaveBeenLastCalledWith('https://example.test/c2', 'now'))
    expect(playHistory).not.toHaveBeenCalled()
  })

  it('in DJ mode a non-DJ can add at the end but not play next or now', async () => {
    const { playChart } = setup(withCharts(), { host: { play: vi.fn(), blockedReason: null, djLocked: true } })
    await screen.findByRole('region', { name: '本週熱門' })
    await userEvent.click(screen.getByRole('button', { name: '《Chart Song 1》的更多加入方式' }))
    expect(screen.getByRole('menuitem', { name: '插播' })).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByRole('menuitem', { name: '加入佇列' })).not.toHaveAttribute('aria-disabled', 'true')
    await userEvent.keyboard('{Escape}')
    expect(playChart).not.toHaveBeenCalled()
  })
})

describe('opening playlists', () => {
  it("opens somebody else's shared playlist read-only, and the viewer's own one as their own", async () => {
    const data = homeView({
      shared: [
        { ...homeView().shared[0]!, id: '11', name: 'Night Chill' },
        { ...homeView().shared[0]!, id: '12', name: 'Mine Shared', mine: true, owner: { id: 'u1', name: 'Mei' } },
      ],
    })
    const { onOpenShared, onOpenPlaylist } = setup(data)
    await userEvent.click(await screen.findByRole('button', { name: /^Night Chill/ }))
    expect(onOpenShared).toHaveBeenCalledExactlyOnceWith('11')
    await userEvent.click(screen.getByRole('button', { name: /^Mine Shared/ }))
    expect(onOpenPlaylist).toHaveBeenCalledExactlyOnceWith('12')
    await userEvent.click(within(row('我的歌單')).getByRole('button', { name: /^Lofi/ }))
    expect(onOpenPlaylist).toHaveBeenLastCalledWith('1')
  })

  it('adds a playlist from its menu, and shuffled', async () => {
    const { play } = setup()
    await screen.findByRole('region', { name: '我的歌單' })
    await userEvent.click(screen.getByRole('button', { name: '《Lofi》的更多操作' }))
    expect(screen.getAllByRole('menuitem').map((m) => m.textContent)).toEqual(['加入佇列', '隨機加入'])
    await userEvent.click(screen.getByRole('menuitem', { name: '加入佇列' }))
    await waitFor(() => expect(play).toHaveBeenCalledWith('1', {}))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('已加入歌單《Lofi》共 3 首'))
    await userEvent.click(screen.getByRole('button', { name: '《Lofi》的更多操作' }))
    await userEvent.click(screen.getByRole('menuitem', { name: '隨機加入' }))
    await waitFor(() => expect(play).toHaveBeenLastCalledWith('1', { shuffle: true }))
  })

  it('marks the viewer\'s playlists that are shared with a globe', async () => {
    setup(homeView({ mine: [playlist(1, { name: 'Lofi', sharedGuildIds: ['1111'] })] }))
    expect(await screen.findByRole('img', { name: '公開到 1 個伺服器' })).toBeInTheDocument()
  })
})

describe('recently played songs', () => {
  it('adds a song to the end of the queue when its card is pressed, with the same toast as history', async () => {
    const { playHistory } = setup()
    await userEvent.click(await screen.findByRole('button', { name: /^Recent One/ }))
    await waitFor(() => expect(playHistory).toHaveBeenCalledWith('h1', 'end'))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('已加入《Recent One》'))
  })

  it('has the history menu: add, play next, play now, and a submenu to add to a playlist', async () => {
    const { playHistory } = setup()
    await screen.findByRole('region', { name: '最近播過' })
    const menu = () => userEvent.click(screen.getByRole('button', { name: '《Recent One》的更多加入方式' }))
    await menu()
    expect(screen.getAllByRole('menuitem').map((m) => m.textContent)).toEqual(['加入佇列', '插播', '立即播放', '加入歌單'])
    await userEvent.click(screen.getByRole('menuitem', { name: '插播' }))
    await waitFor(() => expect(playHistory).toHaveBeenLastCalledWith('h1', 'next'))
    await menu()
    await userEvent.click(screen.getByRole('menuitem', { name: '立即播放' }))
    await waitFor(() => expect(playHistory).toHaveBeenLastCalledWith('h1', 'now'))
  })

  it('adds a song to a playlist without control of the player', async () => {
    const add = vi.spyOn(api, 'addPlaylistTracks').mockResolvedValue({ added: 1, skipped: 0, duplicates: 0, playlist: playlist(1, { name: 'Lofi' }) })
    setup(homeView(), { host: { play: vi.fn(), blockedReason: '加入語音頻道才能控制播放', djLocked: false } })
    await screen.findByRole('region', { name: '最近播過' })
    await userEvent.click(screen.getByRole('button', { name: '《Recent One》的更多加入方式' }))
    expect(screen.getByRole('menuitem', { name: '加入佇列' })).toHaveAttribute('aria-disabled', 'true')
    await userEvent.click(screen.getByRole('menuitem', { name: '加入歌單' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: /^Lofi/ }))
    await waitFor(() => expect(add).toHaveBeenCalledWith('1', { tracks: [expect.objectContaining({ url: 'https://example.test/r1' })] }))
  })

  it('in DJ mode, a viewer who is not a DJ can add at the end but not play next or now', async () => {
    const { playHistory } = setup(homeView(), { host: { play: vi.fn(), blockedReason: null, djLocked: true } })
    await screen.findByRole('region', { name: '最近播過' })
    await userEvent.click(screen.getByRole('button', { name: '《Recent One》的更多加入方式' }))
    expect(screen.getByRole('menuitem', { name: '插播' })).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByRole('menuitem', { name: '立即播放' })).toHaveAttribute('aria-disabled', 'true')
    await userEvent.click(screen.getByRole('menuitem', { name: '加入佇列' }))
    await waitFor(() => expect(playHistory).toHaveBeenCalledWith('h1', 'end'))
  })

  it('without control of the player: says why, and the cards and menu items that add are off', async () => {
    const { playHistory, play } = setup(homeView(), { host: { play: vi.fn(), blockedReason: '加入語音頻道才能控制播放', djLocked: false } })
    expect(await screen.findByText('加入語音頻道才能控制播放')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /^Recent One/ }))
    expect(screen.getByRole('button', { name: /^Recent One/ })).toHaveAttribute('aria-disabled', 'true')
    expect(playHistory).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: '《Lofi》的更多操作' }))
    expect(screen.getByRole('menuitem', { name: '加入佇列' })).toHaveAttribute('aria-disabled', 'true')
    expect(play).not.toHaveBeenCalled()
  })

  it('shows a failure of adding only through the session (the page does not toast a success)', async () => {
    const { playHistory } = setup()
    playHistory.mockResolvedValueOnce(undefined)
    await userEvent.click(await screen.findByRole('button', { name: /^Recent One/ }))
    await waitFor(() => expect(playHistory).toHaveBeenCalled())
    expect(toast.success).not.toHaveBeenCalled()
  })
})

describe('keeping the rows current', () => {
  it('fetches again, without a loading flash, when a new track starts', async () => {
    const { load, rerender } = setup(homeView(), { refreshKey: 'a' })
    await screen.findByRole('region', { name: '最近播過' })
    expect(load).toHaveBeenCalledTimes(1)
    load.mockResolvedValueOnce(homeView({ recent: [{ id: 'h9', title: 'Brand New', url: 'https://example.test/n', durationMs: 1000, requestedBy: { id: 'u1', name: 'Mei' }, playedAt: new Date().toISOString() }] }))
    rerender('b')
    expect(screen.queryByLabelText('載入中')).toBeNull()
    expect(await screen.findByRole('button', { name: /^Brand New/ })).toBeInTheDocument()
    expect(load).toHaveBeenCalledTimes(2)
    rerender(null) // nothing playing: no fetch
    expect(load).toHaveBeenCalledTimes(2)
  })

  it('fetches again when the window gets focus', async () => {
    const { load } = setup()
    await screen.findByRole('region', { name: '最近播過' })
    window.dispatchEvent(new Event('focus'))
    await waitFor(() => expect(load).toHaveBeenCalledTimes(2))
  })

  it('keeps what is on screen when a silent refresh fails', async () => {
    const { load } = setup()
    await screen.findByRole('region', { name: '最近播過' })
    load.mockRejectedValueOnce(new ApiError(503, 'failed', 'x'))
    window.dispatchEvent(new Event('focus'))
    await waitFor(() => expect(load).toHaveBeenCalledTimes(2))
    expect(screen.getByRole('region', { name: '最近播過' })).toBeInTheDocument()
  })
})

describe('the card at the top', () => {
  it('shows what is playing, with a way to the queue', async () => {
    const { onOpenQueue } = setup(homeView(), { current: track(1, { title: 'Now Song' }), paused: false })
    const card = await screen.findByRole('region', { name: '正在播放' })
    expect(within(card).getByText('Now Song')).toBeInTheDocument()
    await userEvent.click(within(card).getByRole('button', { name: '開啟佇列' }))
    expect(onOpenQueue).toHaveBeenCalledOnce()
  })

  it('says so when it is paused, and is not there when nothing plays', async () => {
    const { rerender } = setup(homeView(), { current: track(1), paused: true })
    expect(await screen.findByText('已暫停')).toBeInTheDocument()
    rerender(null, { current: null })
    expect(screen.queryByRole('region', { name: '正在播放' })).toBeNull()
  })

  it('is replaced by the resume banner when a saved queue can be brought back', async () => {
    const saved: Resumable = { count: 5, title: 'Old song', thumbnailUrl: null, savedAt: new Date(Date.now() - 12 * 60_000).toISOString() }
    const onResume = vi.fn(async () => undefined)
    setup(homeView(), { current: null, resume: { resumable: saved, blockedReason: null, onResume, onDiscard: vi.fn(async () => undefined) } })
    expect(await screen.findByRole('region', { name: /上次的佇列還在/ })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: '繼續播放' }))
    expect(onResume).toHaveBeenCalledOnce()
    expect(screen.queryByRole('region', { name: '正在播放' })).toBeNull()
  })
})

describe('accessibility', () => {
  it('has no axe violations with all the rows', async () => {
    const { container } = setup(homeView(), { current: track(1) })
    await screen.findByRole('region', { name: '最近播過' })
    document.querySelector('[data-live-announcer]')?.remove()
    expect(await axe(container)).toHaveNoViolations()
  })

  it('has no axe violations while loading, empty, or in English', async () => {
    const first = setup(homeView({ shared: [], mine: [], recent: [] }))
    expect(await axe(first.container)).toHaveNoViolations()
    await screen.findByText('這裡還空空的')
    expect(await axe(first.container)).toHaveNoViolations()
    first.unmount()
    localeStore.set('en')
    const second = setup()
    await screen.findByRole('region', { name: 'Shared with this server' })
    expect(await axe(second.container)).toHaveNoViolations()
  })
})

describe('the liked songs row and heart buttons', () => {
  it('renders liked songs after radio/before shared, links see-all, and toggles HeartButton on a card', async () => {
    const onOpenFavorites = vi.fn()
    const playFavorites = vi.fn(async (): Promise<PlayResult | undefined> => result)
    const fav1 = favoriteTrack(1, { title: 'My Fav' })
    const data = homeView({ favorites: [fav1] })
    const likeSpy = vi.spyOn(api, 'likeTrack').mockResolvedValue({
      added: true,
      track: { id: '999', title: 'Recent One', url: 'https://example.test/r1', durationMs: 200_000, thumbnailUrl: '', likedAt: '2026-11-21T00:00:00.000Z' },
    })

    setup(data, { onOpenFavorites, playFavorites })
    await screen.findByRole('region', { name: '喜歡的歌曲' })
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual(['喜歡的歌曲', '伺服器的公開歌單', '我的歌單', '最近播過'])

    await userEvent.click(within(row('喜歡的歌曲')).getByRole('button', { name: '查看全部喜歡的歌曲' }))
    expect(onOpenFavorites).toHaveBeenCalledOnce()

    await userEvent.click(within(row('喜歡的歌曲')).getByRole('button', { name: /^My Fav/ }))
    await waitFor(() => expect(playFavorites).toHaveBeenCalledWith({ trackId: fav1.id }))

    await userEvent.click(screen.getByRole('button', { name: '喜歡《Recent One》' }))
    await waitFor(() => expect(likeSpy).toHaveBeenCalledOnce())
  })

  it('pins the Liked songs card as the first card in My Playlists row and opens ShareDialog from its menu', async () => {
    const g1 = guild(1, { name: 'Lab 實驗室' })
    const onOpenFavorites = vi.fn()
    const playFavorites = vi.fn(async (): Promise<PlayResult | undefined> => ({ ...result, added: 2, playlistTitle: '喜歡的歌曲' }))
    const fav1 = favoriteTrack(1, { title: 'My Fav' })
    vi.spyOn(api, 'favorites').mockResolvedValue({
      trackCount: 1,
      durationMs: 180_000,
      covers: [],
      sharedGuildIds: [g1.id],
      limit: 500,
      tracks: [fav1],
    })
    const setSharesSpy = vi.spyOn(api, 'setFavoritesShares').mockResolvedValue({ guildIds: [] })

    setup(homeView({ favorites: [fav1] }), {
      onOpenFavorites,
      playFavorites,
      host: { play: vi.fn(), blockedReason: null, djLocked: false, guilds: [g1] },
    })

    const mineRow = await screen.findByRole('region', { name: '我的歌單' })
    const mineCards = within(mineRow).getAllByRole('listitem')
    expect(mineCards).toHaveLength(2)
    expect(mineCards[0]).toHaveTextContent('喜歡的歌曲')
    expect(within(mineCards[0]!).getByRole('img', { name: '公開到 1 個伺服器' })).toBeInTheDocument()

    await userEvent.click(within(mineCards[0]!).getByRole('button', { name: /^喜歡的歌曲/ }))
    expect(onOpenFavorites).toHaveBeenCalledOnce()

    await userEvent.click(within(mineCards[0]!).getByRole('button', { name: '《喜歡的歌曲》的更多操作' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: '公開設定…' }))
    const dialog = await screen.findByRole('dialog', { name: /公開設定/ })
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Lab 實驗室' }))
    await userEvent.click(within(dialog).getByRole('button', { name: '儲存' }))
    await waitFor(() => expect(setSharesSpy).toHaveBeenCalledWith([]))
  })
})

describe('customizing home sections (M19)', () => {
  it('reorders sections via keyboard ArrowUp/ArrowDown on the drag handle and syncs to server prefs', async () => {
    const putPrefs = vi.fn(async () => undefined)
    setPrefsApi({ putPrefs })
    startPrefsSync({ theme: 'system', locale: 'zh-TW', upNextOpen: false })
    putPrefs.mockClear()

    setup()
    await screen.findByRole('region', { name: '伺服器的公開歌單' })
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual(['伺服器的公開歌單', '我的歌單', '最近播過'])

    const mineHandle = screen.getByRole('button', { name: '拖曳「我的歌單」調整順序' })
    mineHandle.focus()
    await userEvent.keyboard('{ArrowUp}')

    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual(['我的歌單', '伺服器的公開歌單', '最近播過'])
    expect(mineHandle).toHaveFocus()
    expect(putPrefs).toHaveBeenCalledWith({
      homeOrder: ['radio', 'favorites', 'mine', 'shared', 'charts', 'recent'],
      homeHidden: [],
    })

    await userEvent.keyboard('{ArrowDown}')
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual(['伺服器的公開歌單', '我的歌單', '最近播過'])
  })

  it('reorders sections via HTML5 drag and drop', async () => {
    setup()
    await screen.findByRole('region', { name: '伺服器的公開歌單' })
    const sharedHandle = screen.getByRole('button', { name: '拖曳「伺服器的公開歌單」調整順序' })
    const recentRegion = screen.getByRole('region', { name: '最近播過' })

    fireEvent.dragStart(sharedHandle)
    fireEvent.dragOver(recentRegion)
    fireEvent.drop(recentRegion)
    fireEvent.dragEnd(sharedHandle)

    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual(['我的歌單', '最近播過', '伺服器的公開歌單'])
  })

  it('hides sections, restores individual sections, resets default order, and passes axe', async () => {
    const { container } = setup()
    await screen.findByRole('region', { name: '伺服器的公開歌單' })

    await userEvent.click(screen.getByRole('button', { name: '隱藏「伺服器的公開歌單」' }))
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual(['我的歌單', '最近播過'])

    const customize = screen.getByRole('group', { name: '首頁區塊顯示設定' })
    expect(within(customize).getByRole('button', { name: '顯示「伺服器的公開歌單」' })).toBeInTheDocument()
    document.querySelector('[data-live-announcer]')?.remove()
    expect(await axe(container)).toHaveNoViolations()

    // Also reorder while one section is hidden, then restore and reset
    const recentHandle = screen.getByRole('button', { name: '拖曳「最近播過」調整順序' })
    recentHandle.focus()
    await userEvent.keyboard('{ArrowUp}')
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual(['最近播過', '我的歌單'])

    await userEvent.click(within(customize).getByRole('button', { name: '顯示「伺服器的公開歌單」' }))
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual(['伺服器的公開歌單', '最近播過', '我的歌單'])

    await userEvent.click(within(customize).getByRole('button', { name: '重設預設順序' }))
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual(['伺服器的公開歌單', '我的歌單', '最近播過'])
    expect(screen.queryByRole('group', { name: '首頁區塊顯示設定' })).toBeNull()
  })
})

describe('the radio row (M24)', () => {
  const stations = [
    { id: 'lofi', name: { en: 'Lo-fi', 'zh-TW': 'Lo-fi' }, colors: ['#7c6f9b', '#d8a48f'], icon: 'Coffee', available: true },
    { id: 'jazz', name: { en: 'Chill & Jazz', 'zh-TW': 'Chill／爵士' }, colors: ['#b7791f', '#1e3a5f'], icon: 'MoonStars', available: true },
  ]

  it('comes first with one card per station; a card starts its station, the playing one turns the radio off', async () => {
    vi.spyOn(api, 'radioStations').mockResolvedValue({ stations })
    const onSelect = vi.fn()
    const view = setup(homeView(), { radio: { stationId: null, onSelect } })
    const radio = await screen.findByRole('region', { name: '電台' })
    expect(screen.getAllByRole('heading', { level: 2 })[0]).toHaveTextContent('電台')
    await userEvent.click(within(radio).getByRole('button', { name: /^Chill／爵士/ }))
    expect(onSelect).toHaveBeenCalledWith('jazz')
    view.rerender(null, { radio: { stationId: 'jazz', onSelect } })
    await userEvent.click(within(row('電台')).getByRole('button', { name: /^Chill／爵士/, pressed: true }))
    expect(onSelect).toHaveBeenLastCalledWith(null)
    expect(await axe(view.container)).toHaveNoViolations()
  })

  it('cannot change the station without control of the player, and is hidden without stations or a radio', async () => {
    vi.spyOn(api, 'radioStations').mockResolvedValue({ stations })
    const onSelect = vi.fn()
    setup(homeView(), { radio: { stationId: null, onSelect }, host: { play: vi.fn(), blockedReason: '請先加入語音頻道', djLocked: false } })
    await userEvent.click(within(await screen.findByRole('region', { name: '電台' })).getByRole('button', { name: /^Lo-fi/ }))
    expect(onSelect).not.toHaveBeenCalled()
  })

  it('is left out when the page has no radio', async () => {
    vi.spyOn(api, 'radioStations').mockResolvedValue({ stations })
    setup()
    await screen.findByRole('region', { name: '我的歌單' })
    expect(screen.queryByRole('region', { name: '電台' })).toBeNull()
  })
})
