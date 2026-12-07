import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { axe } from 'vitest-axe'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { api, ApiError, type PlayResult, type SharedPlaylistDetail } from '@/api/client.ts'
import { resetFavoritesStore } from '@/lib/favoritesStore.ts'
import { localeStore } from '@/lib/locale.ts'
import { resetPlaylistStore } from '@/lib/playlistStore.ts'
import { guild, playlist, playlistDetail } from '@/test/fixtures.ts'
import { SharedPlaylistPage } from './SharedPlaylistPage.tsx'
import type { PlaylistHost } from './types.ts'

vi.mock('@/ui/Toast.tsx', async (orig) => {
  const real = await orig<typeof import('@/ui/Toast.tsx')>()
  return { ...real, showToast: vi.fn(), toast: { message: vi.fn(), success: vi.fn(), error: vi.fn() } }
})
const { toast, showToast } = await import('@/ui/Toast.tsx')

const G = '111111111111111111'
const limits = { maxPlaylists: 100, maxPlaylistSize: 1000 }
const oneSong: PlayResult = { track: { id: 't', title: 'Song 1', url: 'u', durationMs: 1, requestedBy: { id: 'u1', name: 'Mei' } }, position: 3, added: 1, skipped: 0 }
const wholeList: PlayResult = { ...oneSong, added: 3, playlistTitle: 'Night Chill' }

const shared = (over: Partial<SharedPlaylistDetail> = {}): SharedPlaylistDetail => {
  const { sharedGuildIds: _unused, ...summary } = playlistDetail(11, 3, { name: 'Night Chill', description: '睡前聽' })
  return { ...summary, owner: { id: 'u9', name: 'Aiko' }, mine: false, ...over }
}
const rowOf = (n: number) => screen.getByRole('row', { name: new RegExp(`^Song ${n}`) })

const waitForLoaded = async (name?: string) => {
  const heading = await screen.findByRole('heading', name ? { level: 2, name } : { level: 2 })
  await screen.findAllByRole('row')
  return heading
}

function setup(data: SharedPlaylistDetail = shared(), host: Partial<PlaylistHost> = {}) {
  const get = vi.spyOn(api, 'sharedPlaylist').mockResolvedValue(data)
  vi.spyOn(api, 'playlists').mockResolvedValue({ playlists: [playlist(1, { name: 'Lofi' })], limits })
  vi.spyOn(api, 'favorites').mockResolvedValue({ trackCount: 0, durationMs: 0, covers: [], tracks: [], limit: 1000 })
  const play = vi.fn(async (_id: string, opts?: { trackId?: string }): Promise<PlayResult | undefined> => (opts?.trackId ? oneSong : wholeList))
  const onBack = vi.fn()
  const onOpenOwn = vi.fn()
  const fullHost: PlaylistHost = { guildId: G, guilds: [guild(1)], play, blockedReason: null, djLocked: false, spotifyEnabled: false, ...host }
  const view = render(<SharedPlaylistPage playlistId="11" host={fullHost} onBack={onBack} onOpenOwn={onOpenOwn} />)
  return { ...view, get, play, onBack, onOpenOwn }
}

beforeEach(() => {
  vi.restoreAllMocks()
  vi.clearAllMocks()
  resetFavoritesStore()
  resetPlaylistStore()
  localeStore.set('zh-TW')
})

describe('a playlist shared to the server', () => {
  it('shows the header with the owner under the title, and the songs in order', async () => {
    const { get } = setup()
    expect(screen.getByLabelText('載入中')).toBeInTheDocument()
    expect(await waitForLoaded('Night Chill')).toBeInTheDocument()
    expect(get).toHaveBeenCalledWith(G, '11', expect.any(AbortSignal))
    expect(screen.getByText('睡前聽')).toBeInTheDocument()
    expect(screen.getByText('Aiko')).toBeInTheDocument()
    expect(screen.getByText('3 首 · 10 分鐘')).toBeInTheDocument()
    expect(screen.getAllByRole('row').map((r) => within(r).getByText(/^Song \d$/).textContent)).toEqual(['Song 1', 'Song 2', 'Song 3'])
  })

  it('is read-only: no drag handles, remove buttons, edit, delete or sharing', async () => {
    setup()
    await waitForLoaded()
    expect(screen.queryByRole('button', { name: /拖曳/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /從歌單移除/ })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: '歌單的更多操作' }))
    expect(screen.getAllByRole('menuitem').map((m) => m.textContent)).toEqual(['插播', '立即播放', '複製到我的歌單'])
    await userEvent.keyboard('{Escape}')
    await userEvent.click(within(rowOf(1)).getByRole('button', { name: '《Song 1》的更多操作' }))
    expect(screen.getAllByRole('menuitem').map((m) => m.textContent)).toEqual(['加入佇列', '插播Alt+↵', '立即播放Alt+Shift+↵', '加入歌單'])
  })

  it('goes back to the playlists page', async () => {
    const { onBack } = setup()
    await waitForLoaded()
    await userEvent.click(screen.getByRole('button', { name: '歌單' }))
    expect(onBack).toHaveBeenCalledOnce()
  })

  it('adds the whole playlist to the queue, shuffled, and with the page menu placements', async () => {
    const { play } = setup()
    await waitForLoaded()
    await userEvent.click(screen.getByRole('button', { name: '加入佇列' }))
    await waitFor(() => expect(play).toHaveBeenCalledWith('11', {}))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('已加入歌單《Night Chill》共 3 首'))
    await userEvent.click(screen.getByRole('button', { name: '隨機加入' }))
    await waitFor(() => expect(play).toHaveBeenLastCalledWith('11', { shuffle: true }))
    await userEvent.click(screen.getByRole('button', { name: '歌單的更多操作' }))
    await userEvent.click(screen.getByRole('menuitem', { name: '插播' }))
    await waitFor(() => expect(play).toHaveBeenLastCalledWith('11', { placement: 'next' }))
    await userEvent.click(screen.getByRole('button', { name: '歌單的更多操作' }))
    await userEvent.click(screen.getByRole('menuitem', { name: '立即播放' }))
    await waitFor(() => expect(play).toHaveBeenLastCalledWith('11', { placement: 'now' }))
  })

  it('adds one song by pressing its row, and with Enter, Alt+Enter and Alt+Shift+Enter', async () => {
    const { play } = setup()
    await waitForLoaded()
    await userEvent.click(rowOf(2))
    await waitFor(() => expect(play).toHaveBeenLastCalledWith('11', { trackId: '102' }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('已加入《Song 1》'))
    rowOf(3).focus()
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(play).toHaveBeenLastCalledWith('11', { trackId: '103' }))
    rowOf(1).focus()
    await userEvent.keyboard('{Alt>}{Enter}{/Alt}')
    await waitFor(() => expect(play).toHaveBeenLastCalledWith('11', { trackId: '101', placement: 'next' }))
    rowOf(1).focus()
    await userEvent.keyboard('{Alt>}{Shift>}{Enter}{/Shift}{/Alt}')
    await waitFor(() => expect(play).toHaveBeenLastCalledWith('11', { trackId: '101', placement: 'now' }))
  })

  it('adds a song to one of my playlists even without control of the player', async () => {
    const add = vi.spyOn(api, 'addPlaylistTracks').mockResolvedValue({ added: 1, skipped: 0, duplicates: 0, playlist: playlist(1, { name: 'Lofi' }) })
    setup(shared(), { blockedReason: '加入語音頻道才能控制播放' })
    expect(await screen.findByText('加入語音頻道才能控制播放')).toBeInTheDocument()
    await screen.findAllByRole('row')
    expect(screen.getByRole('button', { name: '加入佇列' })).toBeDisabled()
    await userEvent.click(within(rowOf(1)).getByRole('button', { name: '《Song 1》的更多操作' }))
    expect(screen.getByRole('menuitem', { name: '加入佇列' })).toHaveAttribute('aria-disabled', 'true')
    await userEvent.click(screen.getByRole('menuitem', { name: '加入歌單' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: /^Lofi/ }))
    await waitFor(() => expect(add).toHaveBeenCalledWith('1', { tracks: [expect.objectContaining({ title: 'Song 1' })] }))
  })

  it('in DJ mode, play next and play now are off for a viewer who is not a DJ', async () => {
    setup(shared(), { djLocked: true })
    await waitForLoaded()
    await userEvent.click(screen.getByRole('button', { name: '歌單的更多操作' }))
    expect(screen.getByRole('menuitem', { name: '插播' })).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByRole('menuitem', { name: '立即播放' })).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByRole('menuitem', { name: '複製到我的歌單' })).not.toHaveAttribute('aria-disabled', 'true')
  })
})

describe('copying', () => {
  it('copies it to my playlists and offers to open the copy', async () => {
    const copy = vi.spyOn(api, 'copySharedPlaylist').mockResolvedValue({ ...playlist(5, { name: 'Night Chill' }), skipped: 0 })
    const { onOpenOwn } = setup()
    await waitForLoaded()
    await userEvent.click(screen.getByRole('button', { name: '歌單的更多操作' }))
    await userEvent.click(screen.getByRole('menuitem', { name: '複製到我的歌單' }))
    await waitFor(() => expect(copy).toHaveBeenCalledWith(G, '11'))
    expect(showToast).toHaveBeenCalledWith(expect.objectContaining({ message: '已複製到我的歌單', tone: 'success', action: expect.objectContaining({ label: '開啟' }) }))
    const { action } = vi.mocked(showToast).mock.calls[0]![0]
    action!.onAction()
    expect(onOpenOwn).toHaveBeenCalledExactlyOnceWith('5')
  })

  it('says how many songs did not fit', async () => {
    vi.spyOn(api, 'copySharedPlaylist').mockResolvedValue({ ...playlist(5), skipped: 2 })
    setup()
    await waitForLoaded()
    await userEvent.click(screen.getByRole('button', { name: '歌單的更多操作' }))
    await userEvent.click(screen.getByRole('menuitem', { name: '複製到我的歌單' }))
    await waitFor(() => expect(showToast).toHaveBeenCalledWith(expect.objectContaining({ message: '已複製到我的歌單,略過 2 首' })))
  })

  it('shows the server\'s message when the playlist limit is reached, and no success toast', async () => {
    vi.spyOn(api, 'copySharedPlaylist').mockRejectedValue(new ApiError(409, 'playlist_limit', '歌單數量已達上限'))
    setup()
    await waitForLoaded()
    await userEvent.click(screen.getByRole('button', { name: '歌單的更多操作' }))
    await userEvent.click(screen.getByRole('menuitem', { name: '複製到我的歌單' }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('歌單數量已達上限'))
    expect(showToast).not.toHaveBeenCalled()
  })
})

describe('other states', () => {
  it('says the playlist was not found on a 404, with a way back', async () => {
    vi.spyOn(api, 'sharedPlaylist').mockRejectedValue(new ApiError(404, 'not_found', 'x'))
    const onBack = vi.fn()
    render(<SharedPlaylistPage playlistId="9" host={{ guildId: G, guilds: [], play: vi.fn(), blockedReason: null, djLocked: false, spotifyEnabled: false }} onBack={onBack} onOpenOwn={vi.fn()} />)
    expect(await screen.findByText('找不到這個歌單')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: '回到歌單' }))
    expect(onBack).toHaveBeenCalledOnce()
  })

  it('offers a retry when loading fails', async () => {
    vi.spyOn(api, 'favorites').mockResolvedValue({ trackCount: 0, durationMs: 0, covers: [], tracks: [], limit: 1000 })
    vi.spyOn(api, 'sharedPlaylist').mockRejectedValueOnce(new ApiError(503, 'failed', '歌單暫時無法使用')).mockResolvedValue(shared())
    render(<SharedPlaylistPage playlistId="11" host={{ guildId: G, guilds: [], play: vi.fn(), blockedReason: null, djLocked: false, spotifyEnabled: false }} onBack={vi.fn()} onOpenOwn={vi.fn()} />)
    expect(await screen.findByText('歌單暫時無法使用')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: '重試' }))
    expect(await waitForLoaded('Night Chill')).toBeInTheDocument()
  })

  it('hands the viewer\'s own playlist over to the editable page, replacing this one in the history', async () => {
    const { onOpenOwn } = setup(shared({ mine: true, owner: { id: 'u1', name: 'Mei' } }))
    await waitFor(() => expect(onOpenOwn).toHaveBeenCalledExactlyOnceWith('11', { replace: true }))
    expect(screen.queryByRole('heading', { level: 2, name: 'Night Chill' })).toBeNull()
  })

  it('has no axe violations', async () => {
    const { container } = setup()
    await waitForLoaded()
    document.querySelector('[data-live-announcer]')?.remove()
    expect(await axe(container)).toHaveNoViolations()
  })

  it('is in English when the language is English', async () => {
    localeStore.set('en')
    setup()
    await waitForLoaded()
    await userEvent.click(screen.getByRole('button', { name: 'More playlist actions' }))
    expect(screen.getByRole('menuitem', { name: 'Copy to my playlists' })).toBeInTheDocument()
  })

  it("renders FavoritesCover and localized title for another member's shared favorites, and redirects own shared favorites to onOpenFavorites", async () => {
    const { container, unmount } = setup(shared({ id: 'fav:222222222222222222', kind: 'favorites', name: 'Liked songs', description: '' }))
    expect(await waitForLoaded('喜歡的歌曲')).toBeInTheDocument()
    expect(container.querySelector('[data-favorites-cover]')).not.toBeNull()
    unmount()

    vi.spyOn(api, 'sharedPlaylist').mockResolvedValue(shared({ id: 'fav:111111111111111111', kind: 'favorites', mine: true }))
    const onOpenFavorites = vi.fn()
    render(
      <SharedPlaylistPage
        playlistId="fav:111111111111111111"
        host={{ guildId: G, guilds: [], play: vi.fn(), blockedReason: null, djLocked: false, spotifyEnabled: false }}
        onBack={vi.fn()}
        onOpenOwn={vi.fn()}
        onOpenFavorites={onOpenFavorites}
      />,
    )
    await waitFor(() => expect(onOpenFavorites).toHaveBeenCalledExactlyOnceWith({ replace: true }))
  })
})
