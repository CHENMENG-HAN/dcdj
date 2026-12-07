import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { axe } from 'vitest-axe'
import { api, ApiError, type FavoritesView, type PlayResult } from '@/api/client.ts'
import { resetFavoritesStore } from '@/lib/favoritesStore.ts'
import { localeStore } from '@/lib/locale.ts'
import { resetPlaylistStore } from '@/lib/playlistStore.ts'
import { favoriteTrack, guild } from '@/test/fixtures.ts'
import { showToast } from '@/ui/index.ts'
import { FavoritesPage, type FavoritesPageProps } from './FavoritesPage.tsx'

vi.mock('@/ui/Toast.tsx', async (orig) => {
  const real = await orig<typeof import('@/ui/Toast.tsx')>()
  return { ...real, toast: { message: vi.fn(), success: vi.fn(), error: vi.fn() }, showToast: vi.fn() }
})

const view = (count = 2): FavoritesView => {
  const tracks = Array.from({ length: count }, (_, i) => favoriteTrack(i + 1))
  return {
    trackCount: tracks.length,
    durationMs: tracks.length * 180_000,
    covers: [],
    limit: 500,
    tracks,
  }
}

const okPlay: PlayResult = {
  track: { id: 'p1', title: 'Liked 1', url: 'https://example.test/fav1', durationMs: 180_000, requestedBy: { id: 'u1', name: 'Mei' } },
  position: 0,
  added: 2,
  skipped: 0,
  playlistTitle: '喜歡的歌曲',
}

function setup(data: FavoritesView = view(), props: Partial<FavoritesPageProps> = {}) {
  const favSpy = vi.spyOn(api, 'favorites').mockResolvedValue(data)
  vi.spyOn(api, 'playlists').mockResolvedValue({ playlists: [], limits: { maxPlaylists: 100, maxPlaylistSize: 1000 } })
  const play = vi.fn(async () => okPlay)
  const onSearch = vi.fn()
  const rendered = render(<FavoritesPage play={play} blockedReason={null} djLocked={false} onSearch={onSearch} {...props} />)
  return { ...rendered, favSpy, play, onSearch, user: userEvent.setup() }
}

beforeEach(() => {
  vi.restoreAllMocks()
  vi.clearAllMocks()
  resetFavoritesStore()
  resetPlaylistStore()
  localeStore.set('zh-TW')
})

describe('FavoritesPage', () => {
  it('shows a loading skeleton, then header cover, meta, and liked songs', async () => {
    const { container } = setup()
    expect(screen.getByLabelText('載入中')).toBeInTheDocument()
    const list = await screen.findByRole('grid', { name: '喜歡的歌曲' })
    expect(container.querySelector('[data-favorites-cover]')).not.toBeNull()
    expect(screen.getByText('2 首 · 6 分鐘')).toBeInTheDocument()
    const rows = await within(list).findAllByRole('row')
    expect(rows).toHaveLength(2)
    expect(rows[0]).toHaveTextContent('Liked 1')
    expect(rows[1]).toHaveTextContent('Liked 2')
  })

  it('offers retry on initial load failure', async () => {
    vi.spyOn(api, 'favorites').mockRejectedValueOnce(new ApiError(500, 'err', '收藏載入失敗')).mockResolvedValue(view(1))
    render(<FavoritesPage play={vi.fn()} blockedReason={null} djLocked={false} onSearch={vi.fn()} />)
    expect(await screen.findByText('收藏載入失敗')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: '重試' }))
    const list = await screen.findByRole('grid', { name: '喜歡的歌曲' })
    await within(list).findAllByRole('row')
    expect(list).toBeInTheDocument()
  })

  it('shows the empty state with a search action when no songs are liked', async () => {
    const { onSearch, user } = setup(view(0))
    expect(await screen.findByText('還沒有喜歡的歌曲')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '加入佇列' })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: '搜尋歌曲' }))
    expect(onSearch).toHaveBeenCalledOnce()
  })

  it('queues all, shuffles, and plays a single track by row press', async () => {
    const { play, user } = setup()
    const list = await screen.findByRole('grid', { name: '喜歡的歌曲' })
    await within(list).findAllByRole('row')

    await user.click(screen.getByRole('button', { name: '加入佇列' }))
    await waitFor(() => expect(play).toHaveBeenCalledWith({}))

    await user.click(screen.getByRole('button', { name: '隨機加入' }))
    await waitFor(() => expect(play).toHaveBeenLastCalledWith({ shuffle: true }))

    await user.click(screen.getByRole('row', { name: /Liked 1/ }))
    await waitFor(() => expect(play).toHaveBeenLastCalledWith({ trackId: '201' }))
  })

  it('unlikes a track from the HeartButton and shows an Undo toast', async () => {
    const unlikeSpy = vi.spyOn(api, 'unlikeTrack').mockResolvedValue(undefined)
    const { user } = setup()
    const list = await screen.findByRole('grid', { name: '喜歡的歌曲' })
    await within(list).findAllByRole('row')

    await user.click(screen.getByRole('button', { name: '取消喜歡《Liked 1》' }))
    await waitFor(() => expect(unlikeSpy).toHaveBeenCalledExactlyOnceWith('https://example.test/fav1'))
    expect(screen.queryByRole('row', { name: /Liked 1/ })).toBeNull()
    expect(showToast).toHaveBeenCalledWith(expect.objectContaining({ message: '已從喜歡的歌曲移除', action: expect.objectContaining({ label: '復原' }) }))
  })

  it('disables playback controls when blocked while keeping HeartButton enabled, and passes axe', async () => {
    const { container } = setup(view(), { blockedReason: '加入語音頻道才能控制播放' })
    const list = await screen.findByRole('grid', { name: '喜歡的歌曲' })
    await within(list).findAllByRole('row')
    expect(screen.getByText('加入語音頻道才能控制播放')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '加入佇列' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '取消喜歡《Liked 1》' })).toBeEnabled()
    document.querySelector('[data-live-announcer]')?.remove()
    expect(await axe(container)).toHaveNoViolations()
  })

  it('shows sharedGuildIds line and opens ShareDialog from page menu to update shared servers', async () => {
    const guilds = [guild(1, { name: 'Lab 實驗室' }), guild(2, { name: '遊戲同好會' })]
    const setSharesSpy = vi.spyOn(api, 'setFavoritesShares').mockResolvedValue({ guildIds: [guilds[0]!.id, guilds[1]!.id] })
    const { user } = setup({ ...view(), sharedGuildIds: [guilds[0]!.id] }, { guilds })
    const list = await screen.findByRole('grid', { name: '喜歡的歌曲' })
    await within(list).findAllByRole('row')

    expect(screen.getByText('公開到:Lab 實驗室')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '喜歡的歌曲的更多操作' }))
    await user.click(await screen.findByRole('menuitem', { name: '公開設定…' }))
    const dialog = await screen.findByRole('dialog', { name: /公開設定/ })
    expect(within(dialog).getByRole('checkbox', { name: 'Lab 實驗室' })).toBeChecked()
    await user.click(within(dialog).getByRole('checkbox', { name: '遊戲同好會' }))
    await user.click(within(dialog).getByRole('button', { name: '儲存' }))

    await waitFor(() => expect(setSharesSpy).toHaveBeenCalledWith([guilds[0]!.id, guilds[1]!.id]))
    await waitFor(() => expect(screen.getByText('公開到:Lab 實驗室、遊戲同好會')).toBeInTheDocument())
  })
})
