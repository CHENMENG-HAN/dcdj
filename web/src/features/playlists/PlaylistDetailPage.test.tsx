import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { axe } from 'vitest-axe'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { api, ApiError, type PlayResult, type PlaylistDetail } from '@/api/client.ts'
import { localeStore } from '@/lib/locale.ts'
import { resetFavoritesStore } from '@/lib/favoritesStore.ts'
import { resetPlaylistStore } from '@/lib/playlistStore.ts'
import { guild, playlist, playlistDetail, playlistTrack } from '@/test/fixtures.ts'
import { PlaylistDetailPage, REMOVE_UNDO_MS } from './PlaylistDetailPage.tsx'
import type { PlaylistHost } from './types.ts'

vi.mock('@/ui/Toast.tsx', async (orig) => {
  const real = await orig<typeof import('@/ui/Toast.tsx')>()
  return { ...real, showToast: vi.fn(), toast: { message: vi.fn(), success: vi.fn(), error: vi.fn() } }
})
const { toast, showToast } = await import('@/ui/Toast.tsx')

const limits = { maxPlaylists: 100, maxPlaylistSize: 1000 }
const oneSong: PlayResult = { track: { id: 't', title: 'Song 1', url: 'u', durationMs: 1, requestedBy: { id: 'u1', name: 'Mei' } }, position: 3, added: 1, skipped: 0 }
const wholeList: PlayResult = { ...oneSong, added: 3, playlistTitle: 'Lofi' }

const titles = () => screen.getAllByRole('row').map((r) => within(r).getByText(/^Song \d$/).textContent)
const rowOf = (n: number) => screen.getByRole('row', { name: new RegExp(`^Song ${n}`) })
const detail = (count = 3, over: Partial<PlaylistDetail> = {}) => playlistDetail(1, count, { name: 'Lofi', description: '讀書時候聽', covers: ['https://i.ytimg.com/a.jpg'], ...over })

async function waitForGrid() {
  const list = await screen.findByRole('grid')
  await within(list).findAllByRole('row')
  return list
}

function setup(data: PlaylistDetail = detail(), host: Partial<PlaylistHost> = {}) {
  const get = vi.spyOn(api, 'playlist').mockResolvedValue(data)
  vi.spyOn(api, 'playlists').mockResolvedValue({ playlists: [playlist(1, { name: data.name })], limits })
  vi.spyOn(api, 'favorites').mockResolvedValue({ trackCount: 0, durationMs: 0, covers: [], tracks: [], limit: 1000 })
  const play = vi.fn(async (_id: string, opts?: { trackId?: string }): Promise<PlayResult | undefined> => (opts?.trackId ? oneSong : wholeList))
  const onBack = vi.fn()
  const onOpen = vi.fn()
  const onSearch = vi.fn()
  const fullHost: PlaylistHost = { guildId: '111111111111111111', guilds: [guild(1), guild(2)], play, blockedReason: null, djLocked: false, spotifyEnabled: true, ...host }
  const view = render(<PlaylistDetailPage playlistId="1" host={fullHost} onBack={onBack} onOpen={onOpen} onSearch={onSearch} />)
  return { ...view, get, play, onBack, onOpen, onSearch }
}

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

describe('the playlist page', () => {
  it('shows a loading state, then the header and the songs in order', async () => {
    setup()
    expect(screen.getByLabelText('載入中')).toBeInTheDocument()
    expect(await screen.findByRole('heading', { level: 2, name: 'Lofi' })).toBeInTheDocument()
    expect(screen.getByText('讀書時候聽')).toBeInTheDocument()
    expect(screen.getByText('3 首 · 10 分鐘')).toBeInTheDocument()
    const list = await waitForGrid()
    expect(list).toHaveAccessibleName('《Lofi》的歌曲')
    expect(titles()).toEqual(['Song 1', 'Song 2', 'Song 3'])
    expect(within(list).getAllByRole('row').map((r) => r.querySelector('span.tabular-nums')?.textContent)).toEqual(['1', '2', '3'])
    expect(within(rowOf(1)).getByText('3:20')).toBeInTheDocument()
  })

  it('has a way back to the playlists', async () => {
    const { onBack } = setup()
    await screen.findByRole('heading', { level: 2 })
    await userEvent.click(screen.getByRole('button', { name: '歌單' }))
    expect(onBack).toHaveBeenCalledOnce()
  })

  it('says the playlist was not found when the server answers 404, with a way back', async () => {
    vi.spyOn(api, 'playlist').mockRejectedValue(new ApiError(404, 'not_found', 'x'))
    vi.spyOn(api, 'playlists').mockResolvedValue({ playlists: [], limits })
    const onBack = vi.fn()
    render(<PlaylistDetailPage playlistId="9" host={{ guildId: '111111111111111111', guilds: [guild(1), guild(2)], play: vi.fn(), blockedReason: null, djLocked: false, spotifyEnabled: true }} onBack={onBack} onOpen={vi.fn()} onSearch={vi.fn()} />)
    expect(await screen.findByText('找不到這個歌單')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: '回到歌單' }))
    expect(onBack).toHaveBeenCalledOnce()
  })

  it('offers a retry when loading fails', async () => {
    vi.spyOn(api, 'playlist').mockRejectedValueOnce(new ApiError(503, 'failed', '歌單暫時無法使用')).mockResolvedValue(detail())
    vi.spyOn(api, 'playlists').mockResolvedValue({ playlists: [], limits })
    render(<PlaylistDetailPage playlistId="1" host={{ guildId: '111111111111111111', guilds: [guild(1), guild(2)], play: vi.fn(), blockedReason: null, djLocked: false, spotifyEnabled: true }} onBack={vi.fn()} onOpen={vi.fn()} onSearch={vi.fn()} />)
    expect(await screen.findByText('歌單暫時無法使用')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: '重試' }))
    expect(await screen.findByRole('heading', { level: 2, name: 'Lofi' })).toBeInTheDocument()
  })

  it('shows the empty state, whose button opens search, and cannot queue nothing', async () => {
    const { onSearch } = setup(detail(0))
    expect(await screen.findByText('這個歌單還沒有歌曲')).toBeInTheDocument()
    expect(screen.getByText('從搜尋、佇列或歷史的 ⋯ 選單加入。')).toBeInTheDocument()
    expect(screen.queryByRole('grid')).toBeNull()
    expect(screen.getByRole('button', { name: '加入佇列' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '隨機加入' })).toBeDisabled()
    await userEvent.click(screen.getByRole('button', { name: '搜尋歌曲' }))
    expect(onSearch).toHaveBeenCalledExactlyOnceWith({ kind: 'playlist', id: '1', name: 'Lofi' })
  })

  it('has "搜尋並加入…" in the page menu, which opens playlist search even with songs in it and without control', async () => {
    const { onSearch } = setup(detail(2), { blockedReason: '加入語音頻道才能控制播放' })
    await screen.findAllByRole('row')
    await userEvent.click(screen.getByRole('button', { name: '歌單的更多操作' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: '搜尋並加入…' }))
    expect(onSearch).toHaveBeenCalledExactlyOnceWith({ kind: 'playlist', id: '1', name: 'Lofi' })
  })
})

describe('adding to the queue', () => {
  it('adds the whole playlist to the end, or shuffled, with the playlist toast', async () => {
    const { play } = setup()
    await screen.findByRole('heading', { level: 2 })
    await userEvent.click(screen.getByRole('button', { name: '加入佇列' }))
    await waitFor(() => expect(play).toHaveBeenCalledWith('1', {}))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('已加入歌單《Lofi》共 3 首'))
    await userEvent.click(screen.getByRole('button', { name: '隨機加入' }))
    await waitFor(() => expect(play).toHaveBeenLastCalledWith('1', { shuffle: true }))
  })

  it('plays the playlist next or now from the page menu', async () => {
    const { play } = setup()
    await screen.findByRole('heading', { level: 2 })
    await userEvent.click(screen.getByRole('button', { name: '歌單的更多操作' }))
    await userEvent.click(screen.getByRole('menuitem', { name: '插播' }))
    await waitFor(() => expect(play).toHaveBeenCalledWith('1', { placement: 'next' }))
    await userEvent.click(screen.getByRole('button', { name: '歌單的更多操作' }))
    await userEvent.click(screen.getByRole('menuitem', { name: '立即播放' }))
    await waitFor(() => expect(play).toHaveBeenLastCalledWith('1', { placement: 'now' }))
  })

  it('adds one song with a click or Enter on its row, toasting the song', async () => {
    const { play } = setup()
    await waitForGrid()
    await userEvent.click(within(rowOf(2)).getByText('Song 2'))
    await waitFor(() => expect(play).toHaveBeenCalledWith('1', { trackId: '102' }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('已加入《Song 1》'))
    rowOf(3).focus()
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(play).toHaveBeenLastCalledWith('1', { trackId: '103' }))
  })

  it('plays a song next with Alt+Enter and now with Alt+Shift+Enter, from the row', async () => {
    const { play } = setup()
    await waitForGrid()
    rowOf(1).focus()
    await userEvent.keyboard('{Alt>}{Enter}{/Alt}')
    await waitFor(() => expect(play).toHaveBeenCalledWith('1', { trackId: '101', placement: 'next' }))
    await userEvent.keyboard('{Alt>}{Shift>}{Enter}{/Shift}{/Alt}')
    await waitFor(() => expect(play).toHaveBeenLastCalledWith('1', { trackId: '101', placement: 'now' }))
    expect(play).toHaveBeenCalledTimes(2) // neither was also taken as a plain Enter
  })

  it('has add, play next, play now and remove in the row menu, with the shortcuts shown', async () => {
    const { play } = setup()
    await waitForGrid()
    await userEvent.click(screen.getByRole('button', { name: '《Song 2》的更多操作' }))
    expect(screen.getAllByRole('menuitem').map((i) => i.textContent)).toEqual(['加入佇列', '插播Alt+↵', '立即播放Alt+Shift+↵', '從歌單移除'])
    await userEvent.click(screen.getByRole('menuitem', { name: /立即播放/ }))
    await waitFor(() => expect(play).toHaveBeenCalledWith('1', { trackId: '102', placement: 'now' }))
  })

  it('without control of the player: says why, turns every queue action off, and leaves editing, reordering and removing on', async () => {
    const { play } = setup(detail(), { blockedReason: '加入語音頻道才能控制播放' })
    await waitForGrid()
    expect(screen.getByText('加入語音頻道才能控制播放')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '加入佇列' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '隨機加入' })).toBeDisabled()
    await userEvent.click(within(rowOf(1)).getByText('Song 1'))
    rowOf(1).focus()
    await userEvent.keyboard('{Enter}{Alt>}{Enter}{/Alt}')
    expect(play).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: '從歌單移除《Song 1》' })).toBeEnabled()
    expect(screen.getByRole('button', { name: '拖曳《Song 1》調整順序' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: '《Song 1》的更多操作' }))
    for (const name of [/^加入佇列/, /^插播/, /^立即播放/]) expect(screen.getByRole('menuitem', { name })).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByRole('menuitem', { name: '從歌單移除' })).not.toHaveAttribute('aria-disabled', 'true')
    await userEvent.keyboard('{Escape}')
    await userEvent.click(screen.getByRole('button', { name: '歌單的更多操作' }))
    for (const name of ['編輯…', '複製', '刪除…', '從網址加入…']) expect(screen.getByRole('menuitem', { name })).not.toHaveAttribute('aria-disabled', 'true')
  })

  it('in DJ mode, a viewer who is not a DJ can add to the end but not play next or now', async () => {
    const { play } = setup(detail(), { djLocked: true })
    await waitForGrid()
    expect(screen.getByRole('button', { name: '加入佇列' })).toBeEnabled()
    await userEvent.click(screen.getByRole('button', { name: '歌單的更多操作' }))
    expect(screen.getByRole('menuitem', { name: '插播' })).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByRole('menuitem', { name: '立即播放' })).toHaveAttribute('aria-disabled', 'true')
    await userEvent.keyboard('{Escape}')
    await userEvent.click(screen.getByRole('button', { name: '《Song 1》的更多操作' }))
    expect(screen.getByRole('menuitem', { name: '加入佇列' })).not.toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByRole('menuitem', { name: /^插播/ })).toHaveAttribute('aria-disabled', 'true')
    await userEvent.keyboard('{Escape}')
    rowOf(1).focus()
    await userEvent.keyboard('{Alt>}{Enter}{/Alt}')
    await userEvent.keyboard('{Alt>}{Shift>}{Enter}{/Shift}{/Alt}')
    expect(play).not.toHaveBeenCalled()
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(play).toHaveBeenCalledWith('1', { trackId: '101' }))
  })
})

describe('removing a song', () => {
  it('removes it without asking, offers Undo for five seconds, and shows the list as the server has it', async () => {
    const { get } = setup()
    await waitForGrid()
    const remove = vi.spyOn(api, 'removePlaylistTrack').mockResolvedValue(undefined)
    get.mockResolvedValue(detail(3, { tracks: [playlistTrack(1), playlistTrack(3)], trackCount: 2 }))
    await userEvent.click(screen.getByRole('button', { name: '從歌單移除《Song 2》' }))
    await waitFor(() => expect(remove).toHaveBeenCalledWith('1', '102'))
    await waitFor(() => expect(titles()).toEqual(['Song 1', 'Song 3']))
    expect(showToast).toHaveBeenCalledOnce()
    const [content, timeout] = vi.mocked(showToast).mock.calls[0]!
    expect(content).toMatchObject({ message: '已從歌單移除', action: { label: '復原' } })
    expect(timeout).toBe(REMOVE_UNDO_MS)
    expect(REMOVE_UNDO_MS).toBe(5000)
  })

  it('also removes from the row menu', async () => {
    setup()
    await waitForGrid()
    const remove = vi.spyOn(api, 'removePlaylistTrack').mockResolvedValue(undefined)
    await userEvent.click(screen.getByRole('button', { name: '《Song 3》的更多操作' }))
    await userEvent.click(screen.getByRole('menuitem', { name: '從歌單移除' }))
    await waitFor(() => expect(remove).toHaveBeenCalledWith('1', '103'))
  })

  it('Undo adds the song back and moves it to where it was', async () => {
    const { get } = setup()
    await waitForGrid()
    vi.spyOn(api, 'removePlaylistTrack').mockResolvedValue(undefined)
    await userEvent.click(screen.getByRole('button', { name: '從歌單移除《Song 1》' }))
    await waitFor(() => expect(showToast).toHaveBeenCalled())

    const back = playlistTrack(1, { id: '201' })
    const add = vi.spyOn(api, 'addPlaylistTracks').mockResolvedValue({ added: 1, skipped: 0, duplicates: 0, playlist: playlist(1, { trackCount: 3 }) })
    get.mockResolvedValue(detail(3, { tracks: [playlistTrack(2), playlistTrack(3), back] }))
    const move = vi.spyOn(api, 'movePlaylistTrack').mockResolvedValue(undefined)
    vi.mocked(showToast).mock.calls[0]![0].action!.onAction()
    await waitFor(() => expect(add).toHaveBeenCalledWith('1', { tracks: [{ title: 'Song 1', url: 'https://example.test/1', durationMs: 200_000, thumbnailUrl: '' }] }))
    await waitFor(() => expect(move).toHaveBeenCalledWith('1', '201', 1))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('已復原'))
  })

  it('shows the server\'s message when removing fails, and gives no Undo', async () => {
    setup()
    await waitForGrid()
    vi.spyOn(api, 'removePlaylistTrack').mockRejectedValue(new ApiError(404, 'not_found', '找不到這首歌'))
    await userEvent.click(screen.getByRole('button', { name: '從歌單移除《Song 2》' }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('找不到這首歌'))
    expect(showToast).not.toHaveBeenCalled()
    expect(titles()).toEqual(['Song 1', 'Song 2', 'Song 3'])
  })
})

describe('reordering', () => {
  it('has a drag handle on every row', async () => {
    setup()
    await waitForGrid()
    for (const n of [1, 2, 3]) expect(screen.getByRole('button', { name: `拖曳《Song ${n}》調整順序` })).toBeInTheDocument()
  })

  it('moves a song down with Ctrl+Down at once, tells the server its new position, then reads the server\'s order back', async () => {
    const { get } = setup()
    await waitForGrid()
    const move = vi.spyOn(api, 'movePlaylistTrack').mockResolvedValue(undefined)
    get.mockResolvedValue(detail(3, { tracks: [playlistTrack(2), playlistTrack(1), playlistTrack(3)] }))
    rowOf(1).focus()
    await userEvent.keyboard('{Control>}{ArrowDown}{/Control}')
    expect(titles()).toEqual(['Song 2', 'Song 1', 'Song 3'])
    await waitFor(() => expect(move).toHaveBeenCalledExactlyOnceWith('1', '101', 2))
    await waitFor(() => expect(get.mock.calls.length).toBeGreaterThan(1))
    expect(titles()).toEqual(['Song 2', 'Song 1', 'Song 3'])
    await waitFor(() => expect(rowOf(1)).toHaveFocus()) // the focus follows the row
  })

  it('moves a song up with Ctrl+Up, and does nothing at the edges', async () => {
    const { get } = setup()
    await waitForGrid()
    const move = vi.spyOn(api, 'movePlaylistTrack').mockResolvedValue(undefined)
    get.mockResolvedValue(detail(3, { tracks: [playlistTrack(1), playlistTrack(3), playlistTrack(2)] }))
    rowOf(1).focus()
    await userEvent.keyboard('{Control>}{ArrowUp}{/Control}')
    expect(move).not.toHaveBeenCalled()
    rowOf(3).focus()
    await userEvent.keyboard('{Control>}{ArrowDown}{/Control}')
    expect(move).not.toHaveBeenCalled()
    await userEvent.keyboard('{Control>}{ArrowUp}{/Control}')
    expect(titles()).toEqual(['Song 1', 'Song 3', 'Song 2'])
    await waitFor(() => expect(move).toHaveBeenCalledExactlyOnceWith('1', '103', 2))
  })

  it('sends several quick moves one after another', async () => {
    setup()
    await waitForGrid()
    const calls: string[] = []
    vi.spyOn(api, 'movePlaylistTrack').mockImplementation(async (_id, trackId, to) => {
      calls.push(`${trackId}->${to}`)
      await new Promise((r) => setTimeout(r, 100))
    })
    rowOf(1).focus()
    await userEvent.keyboard('{Control>}{ArrowDown}{ArrowDown}{/Control}')
    expect(titles()).toEqual(['Song 2', 'Song 3', 'Song 1'])
    await waitFor(() => expect(calls).toEqual(['101->2', '101->3']))
  })

  it('goes back to the server\'s order and toasts the reason when the server refuses', async () => {
    const { get } = setup()
    await waitForGrid()
    vi.spyOn(api, 'movePlaylistTrack').mockImplementation(async () => {
      await new Promise((r) => setTimeout(r, 200))
      throw new ApiError(404, 'not_found', '找不到這首歌')
    })
    rowOf(1).focus()
    await userEvent.keyboard('{Control>}{ArrowDown}{/Control}')
    expect(titles()).toEqual(['Song 2', 'Song 1', 'Song 3']) // at once, before the server answers
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('找不到這首歌'))
    await waitFor(() => expect(titles()).toEqual(['Song 1', 'Song 2', 'Song 3']))
    expect(get.mock.calls.length).toBeGreaterThan(1)
  })

  it('takes a Ctrl+arrow on a button inside a row as a move of that row, like the queue', async () => {
    setup()
    await waitForGrid()
    const move = vi.spyOn(api, 'movePlaylistTrack').mockResolvedValue(undefined)
    screen.getByRole('button', { name: '從歌單移除《Song 3》' }).focus()
    await userEvent.keyboard('{Control>}{ArrowUp}{/Control}')
    await waitFor(() => expect(move).toHaveBeenCalled()) 
  })
})

describe('the page menu: edit, duplicate, delete, add from a link', () => {
  it('edits the name and the description', async () => {
    setup()
    await waitForGrid()
    const update = vi.spyOn(api, 'updatePlaylist').mockResolvedValue(playlist(1, { name: 'Lofi 2' }))
    await userEvent.click(screen.getByRole('button', { name: '歌單的更多操作' }))
    await userEvent.click(screen.getByRole('menuitem', { name: '編輯…' }))
    const dialog = await screen.findByRole('dialog', { name: '編輯歌單' })
    const name = within(dialog).getByRole('textbox', { name: '名稱' })
    const description = within(dialog).getByRole('textbox', { name: '描述' })
    expect(name).toHaveValue('Lofi')
    expect(description).toHaveValue('讀書時候聽')
    await userEvent.clear(name)
    await userEvent.type(name, 'Lofi 2')
    await userEvent.clear(description)
    await userEvent.type(description, '  新的描述  ')
    await userEvent.click(within(dialog).getByRole('button', { name: '儲存' }))
    await waitFor(() => expect(update).toHaveBeenCalledWith('1', { name: 'Lofi 2', description: '新的描述' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('needs a name to save, and Cancel changes nothing', async () => {
    setup()
    await waitForGrid()
    const update = vi.spyOn(api, 'updatePlaylist')
    await userEvent.click(screen.getByRole('button', { name: '歌單的更多操作' }))
    await userEvent.click(screen.getByRole('menuitem', { name: '編輯…' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.clear(within(dialog).getByRole('textbox', { name: '名稱' }))
    expect(within(dialog).getByRole('button', { name: '儲存' })).toBeDisabled()
    await userEvent.click(within(dialog).getByRole('button', { name: '取消' }))
    expect(update).not.toHaveBeenCalled()
  })

  it('deletes after a question that names the playlist and its size, then goes back to the list', async () => {
    const { onBack } = setup()
    await waitForGrid()
    const del = vi.spyOn(api, 'deletePlaylist').mockResolvedValue(undefined)
    await userEvent.click(screen.getByRole('button', { name: '歌單的更多操作' }))
    await userEvent.click(screen.getByRole('menuitem', { name: '刪除…' }))
    const dialog = await screen.findByRole('alertdialog', { name: '要刪除《Lofi》嗎?' })
    expect(within(dialog).getByText('這個歌單有 3 首歌。刪除後無法復原。')).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: '取消' })).toHaveFocus()
    await userEvent.click(within(dialog).getByRole('button', { name: '刪除歌單' }))
    await waitFor(() => expect(del).toHaveBeenCalledWith('1'))
    await waitFor(() => expect(onBack).toHaveBeenCalledOnce())
    expect(toast.success).toHaveBeenCalledWith('已刪除《Lofi》')
  })

  it('stays on the page, with the dialog open, when the delete fails', async () => {
    const { onBack } = setup()
    await waitForGrid()
    vi.spyOn(api, 'deletePlaylist').mockRejectedValue(new ApiError(500, 'failed', '刪除失敗'))
    await userEvent.click(screen.getByRole('button', { name: '歌單的更多操作' }))
    await userEvent.click(screen.getByRole('menuitem', { name: '刪除…' }))
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: '刪除歌單' }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('刪除失敗'))
    expect(screen.getByRole('alertdialog')).toBeInTheDocument()
    expect(onBack).not.toHaveBeenCalled()
  })

  it('duplicates, and the toast opens the copy', async () => {
    const { onOpen } = setup()
    await waitForGrid()
    vi.spyOn(api, 'duplicatePlaylist').mockResolvedValue(playlist(5, { name: 'Lofi (複本)' }))
    await userEvent.click(screen.getByRole('button', { name: '歌單的更多操作' }))
    await userEvent.click(screen.getByRole('menuitem', { name: '複製' }))
    await waitFor(() => expect(showToast).toHaveBeenCalled())
    const content = vi.mocked(showToast).mock.calls[0]![0]
    expect(content.message).toBe('已複製為《Lofi (複本)》')
    content.action!.onAction()
    expect(onOpen).toHaveBeenCalledWith('5')
  })

  it('adds the songs behind a link, telling how many more fit', async () => {
    setup()
    await waitForGrid()
    const add = vi.spyOn(api, 'addPlaylistTracks').mockResolvedValue({ added: 7, skipped: 1, duplicates: 1, playlist: playlist(1) })
    await userEvent.click(screen.getByRole('button', { name: '歌單的更多操作' }))
    await userEvent.click(screen.getByRole('menuitem', { name: '從網址加入…' }))
    const dialog = await screen.findByRole('dialog', { name: '從網址加入…' })
    expect(within(dialog).queryByRole('textbox', { name: /名稱/ })).toBeNull() // only an import names a new playlist
    await userEvent.type(within(dialog).getByRole('textbox', { name: '網址' }), 'https://www.youtube.com/playlist?list=PL123')
    expect(within(dialog).getByText('YouTube 或 SoundCloud 歌單,最多 997 首')).toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: '加入' }))
    await waitFor(() => expect(add).toHaveBeenCalledWith('1', { url: 'https://www.youtube.com/playlist?list=PL123' }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('已加入 7 首到《Lofi》,略過 2 首'))
  })

  it('shows the server\'s message and keeps the dialog when the playlist is full', async () => {
    setup()
    await waitForGrid()
    vi.spyOn(api, 'addPlaylistTracks').mockRejectedValue(new ApiError(409, 'playlist_full', '這個歌單已滿'))
    await userEvent.click(screen.getByRole('button', { name: '歌單的更多操作' }))
    await userEvent.click(screen.getByRole('menuitem', { name: '從網址加入…' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.type(within(dialog).getByRole('textbox', { name: '網址' }), 'https://www.youtube.com/watch?v=abcdefghijk{Enter}')
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('這個歌單已滿'))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })
})

describe('language and accessibility', () => {
  it('speaks English', async () => {
    localeStore.set('en')
    setup(detail(1))
    expect(await screen.findByText('1 song · 3 min')).toBeInTheDocument()
    await screen.findAllByRole('row')
    expect(screen.getByRole('button', { name: 'Add to queue' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Shuffle and add' })).toBeInTheDocument()
    expect(screen.getByRole('grid', { name: 'Songs in "Lofi"' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Remove "Song 1" from the playlist' })).toBeInTheDocument()
  })

  it('has no axe violations: the page, the page menu, a row menu and the dialogs', async () => {
    const { container } = setup()
    await waitForGrid()
    await checkA11y(container)
    await userEvent.click(screen.getByRole('button', { name: '歌單的更多操作' }))
    await checkA11y(document.body)
    await userEvent.click(screen.getByRole('menuitem', { name: '編輯…' }))
    await screen.findByRole('dialog')
    await checkA11y(document.body)
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await userEvent.click(screen.getByRole('button', { name: '《Song 1》的更多操作' }))
    await checkA11y(document.body)
  })

  it('has no axe violations when empty', async () => {
    const { container } = setup(detail(0))
    await screen.findByText('這個歌單還沒有歌曲')
    await checkA11y(container)
  })
})

describe('sharing', () => {
  const g = (n: number) => guild(n).id

  it('has "公開設定…" in the page menu, which opens the dialog with the current servers checked', async () => {
    setup(detail(2, { sharedGuildIds: [g(2)] }))
    await screen.findAllByRole('row')
    await userEvent.click(screen.getByRole('button', { name: '歌單的更多操作' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: '公開設定…' }))
    const dialog = await screen.findByRole('dialog', { name: /公開設定/ })
    expect(within(dialog).getByRole('checkbox', { name: 'Guild 1' })).not.toBeChecked()
    expect(within(dialog).getByRole('checkbox', { name: 'Guild 2' })).toBeChecked()
  })

  it('says nothing about sharing for a playlist that is not shared', async () => {
    setup(detail(2))
    await screen.findAllByRole('row')
    expect(screen.queryByText(/^公開到/)).toBeNull()
  })

  it('names the servers it is shared to under the title', async () => {
    setup(detail(2, { sharedGuildIds: [g(1), g(2)] }))
    expect(await screen.findByText('公開到:Guild 1、Guild 2')).toBeInTheDocument()
  })

  it('says "等 N 個伺服器" past three servers, counting the ones the list does not know', async () => {
    const many = [1, 2, 3, 4].map((n) => guild(n))
    setup(detail(2, { sharedGuildIds: [...many.map((x) => x.id), '999999999999999999'] }), { guilds: many })
    expect(await screen.findByText('公開到:Guild 1、Guild 2、Guild 3 等 5 個伺服器')).toBeInTheDocument()
  })

  it('names them in English too', async () => {
    localeStore.set('en')
    setup(detail(2, { sharedGuildIds: [g(1), g(2)] }))
    expect(await screen.findByText('Shared to: Guild 1, Guild 2')).toBeInTheDocument()
  })

  it('saves from the dialog and refreshes the page', async () => {
    const put = vi.spyOn(api, 'setPlaylistShares').mockResolvedValue({ guildIds: [g(1)] })
    const { get } = setup(detail(2))
    await screen.findAllByRole('row')
    await userEvent.click(screen.getByRole('button', { name: '歌單的更多操作' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: '公開設定…' }))
    const dialog = await screen.findByRole('dialog', { name: /公開設定/ })
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Guild 1' }))
    get.mockResolvedValue(detail(2, { sharedGuildIds: [g(1)] }))
    await userEvent.click(within(dialog).getByRole('button', { name: '儲存' }))
    await waitFor(() => expect(put).toHaveBeenCalledWith('1', [g(1)]))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('已公開到 1 個伺服器'))
    expect(await screen.findByText('公開到:Guild 1')).toBeInTheDocument()
  })
})
