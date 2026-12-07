import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { axe } from 'vitest-axe'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { api, ApiError, type OwnPlaylistSummary, type PlayResult } from '@/api/client.ts'
import { localeStore } from '@/lib/locale.ts'
import { resetFavoritesStore } from '@/lib/favoritesStore.ts'
import { resetPlaylistStore } from '@/lib/playlistStore.ts'
import { favoriteTrack, guild, playlist, sharedPlaylist } from '@/test/fixtures.ts'
import { PlaylistsPage } from './PlaylistsPage.tsx'
import type { PlaylistHost } from './types.ts'

vi.mock('@/ui/Toast.tsx', async (orig) => {
  const real = await orig<typeof import('@/ui/Toast.tsx')>()
  return { ...real, showToast: vi.fn(), toast: { message: vi.fn(), success: vi.fn(), error: vi.fn() } }
})
const { toast, showToast } = await import('@/ui/Toast.tsx')

const limits = { maxPlaylists: 100, maxPlaylistSize: 1000 }
const played: PlayResult = { track: { id: 't', title: 'Song 1', url: 'u', durationMs: 1, requestedBy: { id: 'u1', name: 'Mei' } }, position: 3, added: 3, skipped: 0, playlistTitle: 'Lofi' }
const lofi = playlist(1, { name: 'Lofi', trackCount: 6, durationMs: 3_900_000, covers: ['https://i.ytimg.com/a.jpg', 'https://i.ytimg.com/b.jpg', 'https://i.ytimg.com/c.jpg', 'https://i.ytimg.com/d.jpg'] })
const anime = playlist(2, { name: 'Anime', trackCount: 0, durationMs: 0 })

function setup(playlists: OwnPlaylistSummary[] = [lofi, anime], host: Partial<PlaylistHost> = {}) {
  const list = vi.spyOn(api, 'playlists').mockResolvedValue({ playlists, limits })
  const play = vi.fn(async (): Promise<PlayResult | undefined> => played)
  const onOpen = vi.fn()
  const onOpenShared = vi.fn()
  const fullHost: PlaylistHost = { guildId: '111111111111111111', guilds: [guild(1), guild(2)], play, blockedReason: null, djLocked: false, spotifyEnabled: true, ...host }
  const view = render(<PlaylistsPage host={fullHost} onOpen={onOpen} onOpenShared={onOpenShared} />)
  return { ...view, list, play, onOpen, onOpenShared }
}

const menuOf = (name: string) => screen.getByRole('button', { name: `《${name}》的更多操作` })

/** React Aria's live announcer stays on the page after a busy button; it is not part of what the user sees. */
const checkA11y = async (el: HTMLElement) => {
  document.querySelector('[data-live-announcer]')?.remove()
  expect(await axe(el)).toHaveNoViolations()
}

beforeEach(() => {
  vi.restoreAllMocks()
  vi.clearAllMocks()
  resetFavoritesStore()
  resetPlaylistStore()
  localeStore.set('zh-TW')
})

describe('the playlists page', () => {
  it('shows a loading state, then a card per playlist with its count and length and a cover collage', async () => {
    const { container } = setup()
    expect(screen.getByLabelText('載入中')).toBeInTheDocument()
    const cards = await screen.findByRole('list', { name: '歌單' })
    const items = within(cards).getAllByRole('listitem')
    expect(items).toHaveLength(2)
    expect(within(items[0]!).getByRole('button', { name: /^Lofi/ })).toHaveTextContent('6 首 · 1 小時 5 分鐘')
    expect(within(items[1]!).getByRole('button', { name: /^Anime/ })).toHaveTextContent('0 首')
    expect(container.querySelector('[data-playlist-cover="collage"]')).not.toBeNull()
    expect(container.querySelector('[data-playlist-cover="empty"]')).not.toBeNull()
  })

  it('opens a playlist when its card is pressed', async () => {
    const { onOpen } = setup()
    await userEvent.click(await screen.findByRole('button', { name: /^Lofi/ }))
    expect(onOpen).toHaveBeenCalledExactlyOnceWith('1')
  })

  it('shows the empty state, whose button opens the new-playlist dialog', async () => {
    setup([])
    expect(await screen.findByText('還沒有歌單')).toBeInTheDocument()
    expect(screen.getByText('把喜歡的歌收進歌單,隨時加入佇列。')).toBeInTheDocument()
    expect(screen.queryByRole('list')).toBeNull()
    const buttons = screen.getAllByRole('button', { name: '新增歌單' })
    await userEvent.click(buttons[buttons.length - 1]!)
    expect(await screen.findByRole('dialog', { name: '新增歌單' })).toBeInTheDocument()
  })

  it('offers a retry when loading fails', async () => {
    vi.spyOn(api, 'playlists').mockRejectedValueOnce(new ApiError(503, 'failed', '歌單暫時無法使用')).mockResolvedValue({ playlists: [lofi], limits })
    render(<PlaylistsPage host={{ guildId: '111111111111111111', guilds: [guild(1), guild(2)], play: vi.fn(), blockedReason: null, djLocked: false, spotifyEnabled: true }} onOpen={vi.fn()} onOpenShared={vi.fn()} />)
    expect(await screen.findByText('歌單暫時無法使用')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: '重試' }))
    expect(await screen.findByRole('button', { name: /^Lofi/ })).toBeInTheDocument()
  })

  it('creates a playlist from the dialog and shows it after the list is fetched again', async () => {
    const { list } = setup([lofi])
    await screen.findByRole('button', { name: /^Lofi/ })
    const create = vi.spyOn(api, 'createPlaylist').mockResolvedValue(playlist(3, { name: 'Fresh' }))
    list.mockResolvedValue({ playlists: [playlist(3, { name: 'Fresh' }), lofi], limits })
    await userEvent.click(screen.getByRole('button', { name: '新增歌單' }))
    const dialog = await screen.findByRole('dialog', { name: '新增歌單' })
    await userEvent.type(within(dialog).getByRole('textbox', { name: '名稱' }), 'Fresh')
    await userEvent.click(within(dialog).getByRole('button', { name: '建立' }))
    await waitFor(() => expect(create).toHaveBeenCalledWith('Fresh', undefined))
    expect(await screen.findByRole('button', { name: /^Fresh/ })).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('adds a playlist to the queue from the card menu, and shuffled, with the same toast as search', async () => {
    const { play } = setup()
    await screen.findByRole('list')
    await userEvent.click(menuOf('Lofi'))
    await userEvent.click(screen.getByRole('menuitem', { name: '加入佇列' }))
    await waitFor(() => expect(play).toHaveBeenCalledWith('1', {}))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('已加入歌單《Lofi》共 3 首'))
    await userEvent.click(menuOf('Lofi'))
    await userEvent.click(screen.getByRole('menuitem', { name: '隨機加入' }))
    await waitFor(() => expect(play).toHaveBeenLastCalledWith('1', { shuffle: true }))
  })

  it('turns the queue items off for an empty playlist', async () => {
    setup()
    await screen.findByRole('list')
    await userEvent.click(menuOf('Anime'))
    expect(screen.getByRole('menuitem', { name: '加入佇列' })).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByRole('menuitem', { name: '隨機加入' })).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByRole('menuitem', { name: '重新命名…' })).not.toHaveAttribute('aria-disabled', 'true')
  })

  it('without control of the player: says why, turns the queue items off, and leaves managing playlists alone', async () => {
    const { play } = setup(undefined, { blockedReason: '加入語音頻道才能控制播放' })
    expect(await screen.findByText('加入語音頻道才能控制播放')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '新增歌單' })).toBeEnabled()
    expect(screen.getByRole('button', { name: '從網址匯入' })).toBeEnabled()
    await userEvent.click(menuOf('Lofi'))
    expect(screen.getByRole('menuitem', { name: '加入佇列' })).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByRole('menuitem', { name: '隨機加入' })).toHaveAttribute('aria-disabled', 'true')
    for (const name of ['重新命名…', '複製', '刪除…']) expect(screen.getByRole('menuitem', { name })).not.toHaveAttribute('aria-disabled', 'true')
    expect(play).not.toHaveBeenCalled()
  })

  it('in DJ mode, a viewer who is not a DJ can still add to the end', async () => {
    const { play } = setup(undefined, { djLocked: true })
    await screen.findByRole('list')
    await userEvent.click(menuOf('Lofi'))
    await userEvent.click(screen.getByRole('menuitem', { name: '加入佇列' }))
    await waitFor(() => expect(play).toHaveBeenCalledWith('1', {}))
  })

  it('renames a playlist', async () => {
    setup()
    const update = vi.spyOn(api, 'updatePlaylist').mockResolvedValue({ ...lofi, name: 'Lofi 2' })
    await screen.findByRole('list')
    await userEvent.click(menuOf('Lofi'))
    await userEvent.click(screen.getByRole('menuitem', { name: '重新命名…' }))
    const dialog = await screen.findByRole('dialog', { name: '重新命名' })
    const name = within(dialog).getByRole('textbox', { name: '名稱' })
    expect(name).toHaveValue('Lofi')
    await userEvent.clear(name)
    await userEvent.type(name, 'Lofi 2{Enter}')
    await waitFor(() => expect(update).toHaveBeenCalledWith('1', { name: 'Lofi 2' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('does not accept a blank name', async () => {
    setup()
    await screen.findByRole('list')
    await userEvent.click(menuOf('Lofi'))
    await userEvent.click(screen.getByRole('menuitem', { name: '重新命名…' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.clear(within(dialog).getByRole('textbox', { name: '名稱' }))
    await userEvent.type(within(dialog).getByRole('textbox', { name: '名稱' }), '   ')
    expect(within(dialog).getByRole('button', { name: '儲存' })).toBeDisabled()
  })

  it('duplicates a playlist and offers to open the copy', async () => {
    const { onOpen, list } = setup()
    const copy = playlist(3, { name: 'Lofi (複本)' })
    const duplicate = vi.spyOn(api, 'duplicatePlaylist').mockResolvedValue(copy)
    await screen.findByRole('list')
    await userEvent.click(menuOf('Lofi'))
    await userEvent.click(screen.getByRole('menuitem', { name: '複製' }))
    await waitFor(() => expect(duplicate).toHaveBeenCalledWith('1'))
    await waitFor(() => expect(showToast).toHaveBeenCalled())
    const toastContent = vi.mocked(showToast).mock.calls[0]![0]
    expect(toastContent.message).toBe('已複製為《Lofi (複本)》')
    expect(toastContent.action?.label).toBe('開啟')
    toastContent.action!.onAction()
    expect(onOpen).toHaveBeenCalledWith('3')
    await waitFor(() => expect(list).toHaveBeenCalledTimes(2))
  })

  it('asks before deleting, naming the playlist and its size, and deletes on confirm', async () => {
    const { list } = setup()
    const del = vi.spyOn(api, 'deletePlaylist').mockResolvedValue(undefined)
    await screen.findByRole('list')
    await userEvent.click(menuOf('Lofi'))
    await userEvent.click(screen.getByRole('menuitem', { name: '刪除…' }))
    const dialog = await screen.findByRole('alertdialog', { name: '要刪除《Lofi》嗎?' })
    expect(within(dialog).getByText('這個歌單有 6 首歌。刪除後無法復原。')).toBeInTheDocument()
    expect(del).not.toHaveBeenCalled()
    list.mockResolvedValue({ playlists: [anime], limits })
    await userEvent.click(within(dialog).getByRole('button', { name: '刪除歌單' }))
    await waitFor(() => expect(del).toHaveBeenCalledWith('1'))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('已刪除《Lofi》'))
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Lofi/ })).toBeNull())
  })

  it('cancelling the delete question deletes nothing', async () => {
    setup()
    const del = vi.spyOn(api, 'deletePlaylist')
    await screen.findByRole('list')
    await userEvent.click(menuOf('Lofi'))
    await userEvent.click(screen.getByRole('menuitem', { name: '刪除…' }))
    await userEvent.click(await screen.findByRole('button', { name: '取消' }))
    expect(del).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: /^Lofi/ })).toBeInTheDocument()
  })
})

describe('import from a link', () => {
  async function openImport() {
    await screen.findByRole('list')
    await userEvent.click(screen.getByRole('button', { name: '從網址匯入' }))
    return screen.findByRole('dialog', { name: '從網址匯入' })
  }

  it('describes the link as it is typed, and only accepts one it can use', async () => {
    setup()
    const dialog = await openImport()
    const url = within(dialog).getByRole('textbox', { name: '網址' })
    const submit = within(dialog).getByRole('button', { name: '匯入' })
    expect(submit).toBeDisabled()
    await userEvent.type(url, 'lofi hip hop')
    expect(within(dialog).getByText('請貼上 YouTube、SoundCloud 或 Spotify 的網址')).toBeInTheDocument()
    expect(submit).toBeDisabled()
    await userEvent.clear(url)
    await userEvent.type(url, 'https://www.youtube.com/playlist?list=PL123')
    expect(within(dialog).getByText('YouTube 或 SoundCloud 歌單,最多 1000 首')).toBeInTheDocument()
    expect(submit).toBeEnabled()
    await userEvent.clear(url)
    await userEvent.type(url, 'https://www.youtube.com/watch?v=abcdefghijk')
    expect(within(dialog).getByText('YouTube 影片,加入 1 首')).toBeInTheDocument()
    await userEvent.clear(url)
    await userEvent.type(url, 'https://open.spotify.com/album/abc123')
    expect(within(dialog).getByText('Spotify 專輯或歌單,最多 1000 首')).toBeInTheDocument()
  })

  it('refuses a Spotify link when the server has no Spotify', async () => {
    setup(undefined, { spotifyEnabled: false })
    const dialog = await openImport()
    await userEvent.type(within(dialog).getByRole('textbox', { name: '網址' }), 'https://open.spotify.com/track/abc123')
    expect(within(dialog).getByText('此伺服器未啟用 Spotify 連結')).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: '匯入' })).toBeDisabled()
  })

  it('imports with the source title by default, toasts the counts and goes to the new playlist', async () => {
    const { onOpen } = setup()
    const imp = vi.spyOn(api, 'importPlaylist').mockResolvedValue({ playlist: playlist(7, { name: 'Study' }), added: 8, skipped: 1, duplicates: 1 })
    const dialog = await openImport()
    await userEvent.type(within(dialog).getByRole('textbox', { name: '網址' }), 'https://www.youtube.com/playlist?list=PL123')
    await userEvent.click(within(dialog).getByRole('button', { name: '匯入' }))
    await waitFor(() => expect(imp).toHaveBeenCalledWith('https://www.youtube.com/playlist?list=PL123', undefined))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('已匯入《Study》共 8 首,略過 2 首'))
    expect(onOpen).toHaveBeenCalledWith('7')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('uses the name typed instead, and leaves out "skipped" when nothing was', async () => {
    setup()
    const imp = vi.spyOn(api, 'importPlaylist').mockResolvedValue({ playlist: playlist(7, { name: 'Mine' }), added: 8, skipped: 0, duplicates: 0 })
    const dialog = await openImport()
    await userEvent.type(within(dialog).getByRole('textbox', { name: '網址' }), 'https://soundcloud.com/a/sets/b')
    await userEvent.type(within(dialog).getByRole('textbox', { name: '名稱(選填)' }), 'Mine')
    await userEvent.click(within(dialog).getByRole('button', { name: '匯入' }))
    await waitFor(() => expect(imp).toHaveBeenCalledWith('https://soundcloud.com/a/sets/b', 'Mine'))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('已匯入《Mine》共 8 首'))
  })

  it('stays open and shows the server\'s message when there is nothing to import', async () => {
    const { onOpen } = setup()
    vi.spyOn(api, 'importPlaylist').mockRejectedValue(new ApiError(422, 'nothing_found', '找不到可以匯入的歌曲'))
    const dialog = await openImport()
    await userEvent.type(within(dialog).getByRole('textbox', { name: '網址' }), 'https://example.test/nothing')
    await userEvent.click(within(dialog).getByRole('button', { name: '匯入' }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('找不到可以匯入的歌曲'))
    expect(screen.getByRole('dialog', { name: '從網址匯入' })).toBeInTheDocument()
    expect(onOpen).not.toHaveBeenCalled()
  })
})

describe('language and accessibility', () => {
  it('speaks English, with plurals', async () => {
    localeStore.set('en')
    setup([playlist(1, { name: 'One', trackCount: 1, durationMs: 120_000 }), playlist(2, { name: 'Many', trackCount: 5, durationMs: 3_600_000 })])
    expect(await screen.findByRole('button', { name: /^One/ })).toHaveTextContent('1 song · 2 min')
    expect(screen.getByRole('button', { name: /^Many/ })).toHaveTextContent('5 songs · 1 hr')
    expect(screen.getByRole('button', { name: 'New playlist' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Import from link' })).toBeInTheDocument()
  })

  it('has no axe violations: the grid, an open card menu, and the dialogs', async () => {
    const { container } = setup()
    await screen.findByRole('list')
    await checkA11y(container)
    await userEvent.click(menuOf('Lofi'))
    await checkA11y(document.body)
    await userEvent.keyboard('{Escape}')
    await userEvent.click(screen.getByRole('button', { name: '新增歌單' }))
    await screen.findByRole('dialog')
    await checkA11y(document.body)
  })

  it('has no axe violations when empty or failed', async () => {
    const empty = setup([])
    await screen.findByText('還沒有歌單')
    await checkA11y(empty.container)
  })
})

describe('sharing a playlist from its card', () => {
  it('opens the sharing dialog from the card menu, with the servers checked that it is shared to', async () => {
    setup([playlist(1, { name: 'Lofi', sharedGuildIds: [guild(2).id] }), anime])
    await screen.findByRole('list')
    await userEvent.click(menuOf('Lofi'))
    await userEvent.click(screen.getByRole('menuitem', { name: '公開設定…' }))
    const dialog = await screen.findByRole('dialog', { name: /公開設定/ })
    expect(within(dialog).getByText('選擇的伺服器裡,所有成員都能看到並播放這個歌單,但不能修改。')).toBeInTheDocument()
    expect(within(dialog).getByRole('checkbox', { name: 'Guild 1' })).not.toBeChecked()
    expect(within(dialog).getByRole('checkbox', { name: 'Guild 2' })).toBeChecked()
  })

  it('marks a playlist that is shared with a globe', async () => {
    setup([playlist(1, { name: 'Lofi', sharedGuildIds: [guild(2).id, guild(1).id] }), anime])
    expect(await screen.findByRole('img', { name: '公開到 2 個伺服器' })).toBeInTheDocument()
    expect(screen.getAllByRole('img', { name: /公開到/ })).toHaveLength(1)
  })
})

describe('the scope switch', () => {
  const G = '111111111111111111'
  const night = sharedPlaylist(11, { name: 'Night Chill', trackCount: 5 })
  const mineShared = sharedPlaylist(12, { name: 'My Shared', mine: true, owner: { id: 'u1', name: 'Mei' } })

  it('starts on my playlists and has the switch above the cards', async () => {
    setup()
    await screen.findByRole('list')
    expect(screen.getByRole('radio', { name: '我的歌單' })).toBeChecked()
    expect(screen.getByRole('radio', { name: '這個伺服器的公開歌單' })).not.toBeChecked()
  })

  it("lists the server's shared playlists, the owner on each card, without the new and import buttons", async () => {
    const shared = vi.spyOn(api, 'sharedPlaylists').mockResolvedValue({ playlists: [night, mineShared] })
    setup()
    await screen.findByRole('list')
    await userEvent.click(screen.getByRole('radio', { name: '這個伺服器的公開歌單' }))
    const list = await screen.findByRole('list', { name: '這個伺服器的公開歌單' })
    expect(shared).toHaveBeenCalledWith(G, expect.any(AbortSignal))
    expect(within(list).getByRole('button', { name: /^Night Chill/ })).toHaveTextContent('Aiko')
    expect(screen.queryByRole('button', { name: '新增歌單' })).toBeNull()
    expect(screen.queryByRole('button', { name: '從網址匯入' })).toBeNull()
    await userEvent.click(screen.getByRole('radio', { name: '我的歌單' }))
    expect(await screen.findByRole('button', { name: '新增歌單' })).toBeInTheDocument()
  })

  it("opens somebody else's playlist read-only and the viewer's own as their own", async () => {
    vi.spyOn(api, 'sharedPlaylists').mockResolvedValue({ playlists: [night, mineShared] })
    const { onOpen, onOpenShared } = setup()
    await screen.findByRole('list')
    await userEvent.click(screen.getByRole('radio', { name: '這個伺服器的公開歌單' }))
    await userEvent.click(await screen.findByRole('button', { name: /^Night Chill/ }))
    expect(onOpenShared).toHaveBeenCalledExactlyOnceWith('11')
    await userEvent.click(screen.getByRole('button', { name: /^My Shared/ }))
    expect(onOpen).toHaveBeenCalledExactlyOnceWith('12')
  })

  it("adds a shared playlist to the queue, and copies somebody else's (but not the viewer's own)", async () => {
    vi.spyOn(api, 'sharedPlaylists').mockResolvedValue({ playlists: [night, mineShared] })
    const copy = vi.spyOn(api, 'copySharedPlaylist').mockResolvedValue({ ...playlist(5, { name: 'Night Chill' }), skipped: 0 })
    const { play, onOpen } = setup()
    await screen.findByRole('list')
    await userEvent.click(screen.getByRole('radio', { name: '這個伺服器的公開歌單' }))
    await screen.findByRole('button', { name: /^Night Chill/ })
    await userEvent.click(menuOf('Night Chill'))
    expect(screen.getAllByRole('menuitem').map((m) => m.textContent)).toEqual(['加入佇列', '隨機加入', '複製到我的歌單'])
    await userEvent.click(screen.getByRole('menuitem', { name: '加入佇列' }))
    await waitFor(() => expect(play).toHaveBeenCalledWith('11', {}))
    await userEvent.click(menuOf('Night Chill'))
    await userEvent.click(screen.getByRole('menuitem', { name: '複製到我的歌單' }))
    await waitFor(() => expect(copy).toHaveBeenCalledWith(G, '11'))
    await waitFor(() => expect(showToast).toHaveBeenCalled())
    const content = vi.mocked(showToast).mock.calls[0]![0]
    expect(content.message).toBe('已複製到我的歌單')
    content.action!.onAction()
    expect(onOpen).toHaveBeenCalledWith('5')
    await userEvent.click(menuOf('My Shared'))
    expect(screen.queryByRole('menuitem', { name: '複製到我的歌單' })).toBeNull()
  })

  it('has an empty state when nothing is shared, and a retry when loading fails', async () => {
    const shared = vi.spyOn(api, 'sharedPlaylists').mockResolvedValueOnce({ playlists: [] })
    setup()
    await screen.findByRole('list')
    await userEvent.click(screen.getByRole('radio', { name: '這個伺服器的公開歌單' }))
    expect(await screen.findByText('還沒有公開的歌單')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('radio', { name: '我的歌單' }))
    shared.mockRejectedValueOnce(new ApiError(503, 'failed', '公開歌單暫時無法使用')).mockResolvedValue({ playlists: [night] })
    await userEvent.click(screen.getByRole('radio', { name: '這個伺服器的公開歌單' }))
    expect(await screen.findByText('公開歌單暫時無法使用')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: '重試' }))
    expect(await screen.findByRole('button', { name: /^Night Chill/ })).toBeInTheDocument()
  })

  it('has no axe violations on the shared list', async () => {
    vi.spyOn(api, 'sharedPlaylists').mockResolvedValue({ playlists: [night] })
    const { container } = setup()
    await screen.findByRole('list')
    await userEvent.click(screen.getByRole('radio', { name: '這個伺服器的公開歌單' }))
    await screen.findByRole('button', { name: /^Night Chill/ })
    await checkA11y(container)
  })
})

describe('the pinned liked songs card', () => {
  it('renders first when onOpenFavorites is passed, navigates, and queues from its menu', async () => {
    vi.spyOn(api, 'playlists').mockResolvedValue({ playlists: [lofi], limits })
    vi.spyOn(api, 'favorites').mockResolvedValue({
      trackCount: 2,
      durationMs: 360_000,
      covers: [],
      limit: 500,
      tracks: [favoriteTrack(1), favoriteTrack(2)],
    })
    const onOpenFavorites = vi.fn()
    const playFavorites = vi.fn(async (): Promise<PlayResult | undefined> => played)
    const fullHost: PlaylistHost = { guildId: '111111111111111111', guilds: [guild(1)], play: vi.fn(), blockedReason: null, djLocked: false, spotifyEnabled: true }
    render(<PlaylistsPage host={fullHost} onOpen={vi.fn()} onOpenShared={vi.fn()} onOpenFavorites={onOpenFavorites} playFavorites={playFavorites} />)

    const cards = await screen.findByRole('list', { name: '歌單' })
    const items = within(cards).getAllByRole('listitem')
    expect(items).toHaveLength(2)
    expect(items[0]).toHaveTextContent('喜歡的歌曲')
    expect(items[0]).toHaveTextContent('2 首 · 6 分鐘')

    await userEvent.click(within(items[0]!).getByRole('button', { name: /^喜歡的歌曲/ }))
    expect(onOpenFavorites).toHaveBeenCalledOnce()

    await userEvent.click(menuOf('喜歡的歌曲'))
    await userEvent.click(await screen.findByRole('menuitem', { name: '隨機加入' }))
    await waitFor(() => expect(playFavorites).toHaveBeenCalledWith({ shuffle: true }))
  })

  it('opens ShareDialog for the pinned liked songs card and renders shared favorites in the shared tab', async () => {
    const g1 = guild(1, { name: 'Lab 實驗室' })
    vi.spyOn(api, 'playlists').mockResolvedValue({ playlists: [lofi], limits })
    vi.spyOn(api, 'favorites').mockResolvedValue({
      trackCount: 2,
      durationMs: 360_000,
      covers: [],
      sharedGuildIds: [g1.id],
      limit: 500,
      tracks: [favoriteTrack(1), favoriteTrack(2)],
    })
    const setSharesSpy = vi.spyOn(api, 'setFavoritesShares').mockResolvedValue({ guildIds: [] })
    vi.spyOn(api, 'sharedPlaylists').mockResolvedValue({
      playlists: [
        {
          ...sharedPlaylist(99, { name: '喜歡的歌曲', trackCount: 2 }),
          id: 'fav:222222222222222222',
          kind: 'favorites',
          mine: false,
          owner: { id: '222222222222222222', name: 'Aiko' },
        },
      ],
    })
    const onOpenShared = vi.fn()
    const fullHost: PlaylistHost = { guildId: '111111111111111111', guilds: [g1], play: vi.fn(), blockedReason: null, djLocked: false, spotifyEnabled: true }
    render(<PlaylistsPage host={fullHost} onOpen={vi.fn()} onOpenShared={onOpenShared} onOpenFavorites={vi.fn()} playFavorites={vi.fn()} />)

    await screen.findByRole('list', { name: '歌單' })
    expect(await screen.findByRole('img', { name: '公開到 1 個伺服器' })).toBeInTheDocument()

    await userEvent.click(menuOf('喜歡的歌曲'))
    await userEvent.click(await screen.findByRole('menuitem', { name: '公開設定…' }))
    const dialog = await screen.findByRole('dialog', { name: /公開設定/ })
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Lab 實驗室' }))
    await userEvent.click(within(dialog).getByRole('button', { name: '儲存' }))
    await waitFor(() => expect(setSharesSpy).toHaveBeenCalledWith([]))

    // Switch to Shared tab and click Aiko's shared favorites
    await userEvent.click(screen.getByRole('radio', { name: '這個伺服器的公開歌單' }))
    const sharedList = await screen.findByRole('list', { name: '這個伺服器的公開歌單' })
    await userEvent.click(within(sharedList).getByRole('button', { name: /^喜歡的歌曲/ }))
    expect(onOpenShared).toHaveBeenCalledWith('fav:222222222222222222')
  })
})
