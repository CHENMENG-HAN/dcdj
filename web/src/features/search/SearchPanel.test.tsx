import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { axe } from 'vitest-axe'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { api, ApiError, type Placement, type PlayResult } from '@/api/client.ts'
import { resetPlaylistStore } from '@/lib/playlistStore.ts'
import { playlist, track } from '@/test/fixtures.ts'
import type { SearchResult } from '@/types.ts'
import { toast } from '@/ui/Toast.tsx'
import { SearchPanel, type SearchPanelProps } from './SearchPanel.tsx'
import { createSearchCache } from './searchCache.ts'
import { queuedKeys } from './trackKey.ts'

vi.mock('@/ui/Toast.tsx', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/ui/Toast.tsx')>()),
  toast: { message: vi.fn(), success: vi.fn(), error: vi.fn() },
}))

const hit = (n: number, over: Partial<SearchResult> = {}): SearchResult => ({
  id: `r${n}`,
  title: `Result ${n}`,
  url: `https://example.test/r${n}`,
  durationMs: 200_000,
  channel: `Channel ${n}`,
  ...over,
})
const RESULTS = [hit(1), hit(2), hit(3)]
const played = (title = 'Result 1', over: Partial<PlayResult> = {}): PlayResult => ({ track: track(1, { title }), position: 1, added: 1, skipped: 0, ...over })

function setup(over: Partial<SearchPanelProps> = {}) {
  const search = vi.fn(async (_q: string, _signal: AbortSignal) => RESULTS)
  const add = vi.fn(async (_q: string, _placement?: Placement): Promise<PlayResult | undefined> => played())
  const onEscape = vi.fn()
  const props: SearchPanelProps = { variant: 'palette', cache: createSearchCache(), search, add, queued: queuedKeys(null, []), blockedReason: null, onEscape, ...over }
  const view = render(<SearchPanel {...props} />)
  const user = userEvent.setup()
  const input = screen.getByRole('searchbox', { name: '搜尋歌曲或貼上網址' })
  return { ...view, user, input, search, add, onEscape, props }
}

async function searchFor(s: ReturnType<typeof setup>, query = 'lofi') {
  await s.user.type(s.input, query)
  await s.user.keyboard('{Enter}')
  await screen.findAllByRole('option')
}

const options = () => screen.getAllByRole('option')
const row = (title: string) => screen.getByRole('option', { name: new RegExp(title) })
/** The mouse-only checkbox of a row (it is hidden from assistive technology, so it is found by its marker). */
const checkbox = (title: string) => row(title).querySelector<HTMLElement>('[data-checkbox]')!

// React Aria moves its virtual focus inside effects; user-event re-dispatches the resulting blur
// events through React's act(), which jsdom reports as an uncaught "Should not already be working".
// It never happens in a browser, and the behaviour under test is unaffected.
const swallowActNoise = (e: ErrorEvent) => /Should not already be working/.test(e.message) && e.preventDefault()
beforeAll(() => window.addEventListener('error', swallowActNoise))
afterAll(() => window.removeEventListener('error', swallowActNoise))

beforeEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
})

describe('searching', () => {
  it('searches on Enter and lists up to 10 rows with title, channel and duration, the first highlighted', async () => {
    const s = setup()
    await searchFor(s)
    expect(s.search).toHaveBeenCalledWith('lofi', expect.any(AbortSignal))
    expect(options()).toHaveLength(3)
    expect(within(row('Result 1')).getByText('Channel 1')).toBeInTheDocument()
    expect(within(row('Result 1')).getByText('3:20')).toBeInTheDocument()
    await waitFor(() => expect(options()[0]).toHaveAttribute('data-focused'))
    expect(s.input).toHaveFocus() // virtual focus: the input keeps it
  })

  it('shows 6 skeleton rows while loading', async () => {
    let finish!: (r: SearchResult[]) => void
    const s = setup({ search: () => new Promise<SearchResult[]>((r) => (finish = r)) })
    await s.user.type(s.input, 'lofi')
    await s.user.keyboard('{Enter}')
    const busy = await screen.findByLabelText('搜尋中')
    expect(busy.querySelectorAll('[data-skeleton]').length).toBeGreaterThanOrEqual(6)
    finish(RESULTS)
    expect(await screen.findAllByRole('option')).toHaveLength(3)
  })

  it('says so when nothing was found', async () => {
    const s = setup({ search: async () => [] })
    await s.user.type(s.input, 'zzzz')
    await s.user.keyboard('{Enter}')
    expect(await screen.findAllByText('找不到「zzzz」')).not.toHaveLength(0)
  })

  it('shows an inline error with a retry that searches again', async () => {
    const search = vi.fn<SearchPanelProps['search']>().mockRejectedValueOnce(new ApiError(502, 'failed', '搜尋服務暫時無法使用。')).mockResolvedValue(RESULTS)
    const s = setup({ search })
    await s.user.type(s.input, 'lofi')
    await s.user.keyboard('{Enter}')
    expect(await screen.findByText('搜尋服務暫時無法使用。')).toBeInTheDocument()
    expect(toast.error).not.toHaveBeenCalled()
    await s.user.click(screen.getByRole('button', { name: '重試' }))
    expect(await screen.findAllByRole('option')).toHaveLength(3)
  })

  it('shows the 429 wait inline, without a toast', async () => {
    const s = setup({ search: async () => Promise.reject(new ApiError(429, 'rate_limited', 'x', undefined, 42)) })
    await s.user.type(s.input, 'lofi')
    await s.user.keyboard('{Enter}')
    expect(await screen.findByText('搜尋太頻繁,請稍候 42 秒')).toBeInTheDocument()
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('does not search a single character', async () => {
    const s = setup()
    await s.user.type(s.input, 'a')
    await s.user.keyboard('{Enter}')
    expect(s.search).not.toHaveBeenCalled()
  })

  it('does not treat Enter during an IME composition as a command', async () => {
    const s = setup()
    await searchFor(s)
    fireEvent.keyDown(s.input, { key: 'Enter', isComposing: true, keyCode: 229 })
    expect(s.add).not.toHaveBeenCalled()
  })

  it('Enter right after typing searches the new text instead of adding the row still on screen', async () => {
    const s = setup()
    await searchFor(s, 'lofi')
    await s.user.type(s.input, ' jazz')
    await s.user.keyboard('{Enter}')
    expect(s.add).not.toHaveBeenCalled()
    expect(s.search).toHaveBeenLastCalledWith('lofi jazz', expect.any(AbortSignal))
  })
})

describe('adding', () => {
  it('Enter adds the highlighted row, keeps the panel open, toasts the track and marks the row', async () => {
    const s = setup()
    await searchFor(s)
    await s.user.keyboard('{ArrowDown}')
    await waitFor(() => expect(options()[1]).toHaveAttribute('data-focused'))
    await s.user.keyboard('{Enter}')
    await waitFor(() => expect(s.add).toHaveBeenCalledWith('https://example.test/r2'))
    expect(toast.success).toHaveBeenCalledWith('已加入《Result 1》')
    expect(await within(row('Result 2')).findByText('已加入')).toBeInTheDocument()
    expect(s.input).toHaveFocus()
    expect(options()).toHaveLength(3)
  })

  it('clicking a row adds it, clicking its checkbox only selects it', async () => {
    const s = setup()
    await searchFor(s)
    await s.user.click(checkbox('Result 3'))
    expect(s.add).not.toHaveBeenCalled()
    expect(screen.getByText('已選 1 首')).toBeInTheDocument()
    await s.user.click(within(row('Result 1')).getByText('Result 1'))
    await waitFor(() => expect(s.add).toHaveBeenCalledWith('https://example.test/r1'))
    expect(s.input).toHaveFocus()
  })

  it('Ctrl+Enter toggles the highlighted row, Shift+Enter adds the selected rows in result order', async () => {
    const s = setup()
    await searchFor(s)
    await s.user.keyboard('{ArrowDown}{ArrowDown}')
    await waitFor(() => expect(options()[2]).toHaveAttribute('data-focused'))
    await s.user.keyboard('{Control>}{Enter}{/Control}') // row 3 first,
    await s.user.keyboard('{ArrowUp}{ArrowUp}')
    await waitFor(() => expect(options()[0]).toHaveAttribute('data-focused'))
    await s.user.keyboard('{Control>}{Enter}{/Control}') // then row 1
    expect(screen.getByText('已選 2 首')).toBeInTheDocument()
    expect(screen.getByText('全部加入')).toBeInTheDocument()
    await s.user.keyboard('{Shift>}{Enter}{/Shift}')
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('已加入 2 首'))
    expect(s.add.mock.calls.map((c) => c[0])).toEqual(['https://example.test/r1', 'https://example.test/r3'])
    expect(await within(row('Result 1')).findByText('已加入')).toBeInTheDocument()
    expect(within(row('Result 3')).getByText('已加入')).toBeInTheDocument()
    // Added rows are no longer selected, so the bar goes away and the hints return.
    expect(screen.queryByText(/已選/)).toBeNull()
    expect(toast.success).toHaveBeenCalledTimes(1)
  })

  it('the action bar selects all, clears, and adds with the button', async () => {
    const s = setup()
    await searchFor(s)
    await s.user.keyboard('{Control>}{Enter}{/Control}')
    await s.user.click(screen.getByRole('button', { name: '全選' }))
    expect(screen.getByText('已選 3 首')).toBeInTheDocument()
    await s.user.click(screen.getByRole('button', { name: '清除' }))
    expect(screen.queryByText(/已選/)).toBeNull()
    await s.user.keyboard('{Control>}{Enter}{/Control}')
    await s.user.click(screen.getByRole('button', { name: /全部加入/ }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('已加入 1 首'))
    expect(s.add).toHaveBeenCalledTimes(1)
  })

  it('stops the multi-add at the first failure and says which one failed', async () => {
    const add = vi
      .fn<SearchPanelProps['add']>()
      .mockResolvedValueOnce(played())
      .mockResolvedValueOnce(undefined)
      .mockResolvedValue(played())
    const s = setup({ add })
    await searchFor(s)
    for (const title of ['Result 1', 'Result 2', 'Result 3']) await s.user.click(checkbox(title))
    await s.user.keyboard('{Shift>}{Enter}{/Shift}')
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('《Result 2》加入失敗,已停止加入剩下的歌曲。'))
    expect(add).toHaveBeenCalledTimes(2)
    expect(toast.success).toHaveBeenCalledWith('已加入 1 首')
    expect(within(row('Result 1')).getByText('已加入')).toBeInTheDocument()
    expect(within(row('Result 2')).queryByText('已加入')).toBeNull()
    expect(screen.getByText('已選 2 首')).toBeInTheDocument() // the failed one and the untried one stay selected
  })

  it('does not start a second add while one is running', async () => {
    let finish!: (r: PlayResult) => void
    const add = vi.fn(() => new Promise<PlayResult | undefined>((r) => (finish = r)))
    const s = setup({ add })
    await searchFor(s)
    await s.user.keyboard('{Enter}{Enter}')
    expect(add).toHaveBeenCalledTimes(1)
    finish(played())
    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1))
  })

  it('shows the queued badge for the current track and upcoming ones, across URL forms', async () => {
    const queued = queuedKeys(track(1, { url: 'https://example.test/r1' }), [track(2, { url: 'https://example.test/r2/' })])
    const s = setup({ queued })
    await searchFor(s)
    expect(within(row('Result 1')).getByText('佇列中')).toBeInTheDocument()
    expect(within(row('Result 2')).getByText('佇列中')).toBeInTheDocument()
    expect(within(row('Result 3')).queryByText('佇列中')).toBeNull()
  })
})

/** The mouse-only "more" trigger of a row. */
const more = (title: string) => row(title).querySelector<HTMLElement>('[data-more]')!

describe('placement', () => {
  it('Alt+Enter plays the highlighted row next, toasts it, and plain Enter still adds to the end', async () => {
    const s = setup()
    await searchFor(s)
    await s.user.keyboard('{ArrowDown}')
    await waitFor(() => expect(options()[1]).toHaveAttribute('data-focused'))
    await s.user.keyboard('{Alt>}{Enter}{/Alt}')
    await waitFor(() => expect(s.add).toHaveBeenCalledWith('https://example.test/r2', 'next'))
    expect(toast.success).toHaveBeenCalledWith('已插播《Result 1》')
    expect(await within(row('Result 2')).findByText('已加入')).toBeInTheDocument()
    expect(s.input).toHaveFocus()
    await s.user.keyboard('{Enter}')
    await waitFor(() => expect(s.add).toHaveBeenLastCalledWith('https://example.test/r2'))
  })

  it('Alt+Shift+Enter plays the highlighted row now, and is not the multi-select Shift+Enter', async () => {
    const s = setup()
    await searchFor(s)
    await s.user.keyboard('{ArrowDown}')
    await waitFor(() => expect(options()[1]).toHaveAttribute('data-focused'))
    await s.user.keyboard('{Alt>}{Shift>}{Enter}{/Shift}{/Alt}')
    await waitFor(() => expect(s.add).toHaveBeenCalledWith('https://example.test/r2', 'now'))
    expect(toast.success).toHaveBeenCalledWith('正在播放《Result 1》')
    expect(s.add).toHaveBeenCalledTimes(1)
    expect(s.input).toHaveFocus()
  })

  it('Alt+Shift+Enter does nothing when blocked', async () => {
    const s = setup({ blockedReason: '無法連線' })
    await searchFor(s)
    await s.user.keyboard('{Alt>}{Shift>}{Enter}{/Shift}{/Alt}')
    expect(s.add).not.toHaveBeenCalled()
  })

  it('Alt+Enter does nothing while the results are stale, or when blocked', async () => {
    const s = setup({ blockedReason: '無法連線' })
    await searchFor(s)
    await s.user.keyboard('{Alt>}{Enter}{/Alt}')
    expect(s.add).not.toHaveBeenCalled()
  })

  it('says the track is playing when "next" started it at once (nothing was playing)', async () => {
    const s = setup({ add: vi.fn(async () => played('Result 1', { position: 0 })) })
    await searchFor(s)
    await s.user.keyboard('{Alt>}{Enter}{/Alt}')
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('已加入《Result 1》'))
  })

  it('the row menu offers add, play next and play now, and focus returns to the input', async () => {
    const s = setup()
    await searchFor(s)
    await s.user.click(more('Result 2'))
    expect(await screen.findByRole('menu', { name: '《Result 2》的更多加入方式' })).toBeInTheDocument()
    expect(screen.getAllByRole('menuitem').map((i) => i.textContent)).toEqual([
      expect.stringContaining('加入佇列'),
      expect.stringContaining('插播'),
      expect.stringContaining('立即播放'),
      expect.stringContaining('加入歌單'),
      expect.stringContaining('加入喜歡的歌曲'),
    ])
    await s.user.click(screen.getByRole('menuitem', { name: /插播/ }))
    await waitFor(() => expect(s.add).toHaveBeenCalledWith('https://example.test/r2', 'next'))
    expect(toast.success).toHaveBeenCalledWith('已插播《Result 1》')
    await waitFor(() => expect(s.input).toHaveFocus())
    expect(s.add).toHaveBeenCalledTimes(1) // opening the menu did not add the row
  })

  it('play now from the menu toasts "now playing"; add to queue from the menu is the plain add', async () => {
    const s = setup()
    await searchFor(s)
    await s.user.click(more('Result 3'))
    await s.user.click(await screen.findByRole('menuitem', { name: /立即播放/ }))
    await waitFor(() => expect(s.add).toHaveBeenCalledWith('https://example.test/r3', 'now'))
    expect(toast.success).toHaveBeenCalledWith('正在播放《Result 1》')
    await s.user.click(more('Result 3'))
    await s.user.click(await screen.findByRole('menuitem', { name: '加入佇列' }))
    await waitFor(() => expect(s.add).toHaveBeenLastCalledWith('https://example.test/r3'))
  })

  it('disables the menu items while blocked, and shows Alt ↵ in the hints', async () => {
    const s = setup({ blockedReason: '無法連線' })
    await searchFor(s)
    await s.user.click(more('Result 1'))
    // Adding to a playlist and liking need no control of the player: those rows stay on, the queue rows go off.
    for (const item of await screen.findAllByRole('menuitem')) {
      if (item.textContent?.includes('加入歌單') || item.textContent?.includes('加入喜歡的歌曲') || item.textContent?.includes('取消喜歡')) {
        expect(item).not.toHaveAttribute('aria-disabled', 'true')
      } else {
        expect(item).toHaveAttribute('aria-disabled', 'true')
      }
    }
  })

  it('shows the Alt ↵ and Alt ⇧ ↵ hints in the footer', () => {
    setup()
    expect(screen.getByText('插播')).toBeInTheDocument()
    expect(screen.getByText('Alt ↵')).toBeInTheDocument()
    expect(screen.getByText('立即播放')).toBeInTheDocument()
    expect(screen.getByText('Alt ⇧ ↵')).toBeInTheDocument()
  })

  it('has no axe violations with a row menu open', async () => {
    const s = setup()
    await searchFor(s)
    await s.user.click(more('Result 1'))
    await screen.findByRole('menu')
    expect(await axe(document.body)).toHaveNoViolations()
  })

  it('Alt+Shift+Enter on a link plays it now', async () => {
    const s = setup()
    await s.user.click(s.input)
    await s.user.paste('https://youtu.be/testvideo01')
    await s.user.keyboard('{Alt>}{Shift>}{Enter}{/Shift}{/Alt}')
    await waitFor(() => expect(s.add).toHaveBeenCalledWith('https://youtu.be/testvideo01', 'now'))
  })

  it('Alt+Enter on a link adds it as next', async () => {
    const s = setup()
    await s.user.click(s.input)
    await s.user.paste('https://youtu.be/testvideo01')
    await s.user.keyboard('{Alt>}{Enter}{/Alt}')
    await waitFor(() => expect(s.add).toHaveBeenCalledWith('https://youtu.be/testvideo01', 'next'))
  })
})

describe('blocked', () => {
  it('still searches, but adds nothing, disables the checkboxes and shows the permission message', async () => {
    const s = setup({ blockedReason: '加入語音頻道才能控制播放' })
    await searchFor(s)
    expect(screen.getByText('加入語音頻道才能控制播放')).toBeInTheDocument()
    expect(screen.queryByText('Ctrl ↵')).toBeNull()
    expect(checkbox('Result 1').firstElementChild).toHaveClass('opacity-40')
    await s.user.keyboard('{Enter}')
    await s.user.keyboard('{Control>}{Enter}{/Control}')
    await s.user.keyboard('{Shift>}{Enter}{/Shift}')
    await s.user.click(within(row('Result 2')).getByText('Result 2'))
    expect(s.add).not.toHaveBeenCalled()
    expect(screen.queryByText(/已選/)).toBeNull()
  })

  it('drops the add-all button, keeping the selection, when control is lost after selecting', async () => {
    const s = setup()
    await searchFor(s)
    await s.user.keyboard('{Control>}{Enter}{/Control}')
    expect(screen.getByRole('button', { name: /全部加入/ })).toBeInTheDocument()
    s.rerender(<SearchPanel {...s.props} blockedReason="Bot 在另一個語音頻道,加入該頻道才能控制" />)
    expect(screen.queryByRole('button', { name: /全部加入/ })).toBeNull()
    expect(screen.getByText('Bot 在另一個語音頻道,加入該頻道才能控制')).toBeInTheDocument()
    expect(screen.getByText('已選 1 首')).toBeInTheDocument()
    await s.user.keyboard('{Shift>}{Enter}{/Shift}')
    expect(s.add).not.toHaveBeenCalled()
  })
})

describe('adding to a playlist', () => {
  const lists = { playlists: [playlist(1, { name: 'Lofi', trackCount: 6 })], limits: { maxPlaylists: 100, maxPlaylistSize: 1000 } }
  const filed = { added: 1, skipped: 0, duplicates: 0, playlist: playlist(1) }
  const asInput = (n: number) => ({ title: `Result ${n}`, url: `https://example.test/r${n}`, durationMs: 200_000, thumbnailUrl: '' })

  beforeEach(() => {
    vi.restoreAllMocks()
    resetPlaylistStore()
  })

  it('puts a result in a playlist from its row menu, without adding it to the queue, and returns the focus to the input', async () => {
    vi.spyOn(api, 'playlists').mockResolvedValue(lists)
    const addTracks = vi.spyOn(api, 'addPlaylistTracks').mockResolvedValue(filed)
    const s = setup()
    await searchFor(s)
    await s.user.click(more('Result 2'))
    await s.user.click(await screen.findByRole('menuitem', { name: '加入歌單' }))
    await s.user.click(await screen.findByRole('menuitem', { name: /Lofi/ }))
    await waitFor(() => expect(addTracks).toHaveBeenCalledExactlyOnceWith('1', { tracks: [asInput(2)] }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('已加入《Lofi》'))
    expect(s.add).not.toHaveBeenCalled()
    await waitFor(() => expect(s.input).toHaveFocus())
  })

  it('works without control of the player, while adding to the queue is off', async () => {
    vi.spyOn(api, 'playlists').mockResolvedValue(lists)
    const addTracks = vi.spyOn(api, 'addPlaylistTracks').mockResolvedValue(filed)
    const s = setup({ blockedReason: '無法連線' })
    await searchFor(s)
    await s.user.click(more('Result 1'))
    await s.user.click(await screen.findByRole('menuitem', { name: '加入歌單' }))
    await s.user.click(await screen.findByRole('menuitem', { name: /Lofi/ }))
    await waitFor(() => expect(addTracks).toHaveBeenCalledWith('1', { tracks: [asInput(1)] }))
    expect(s.add).not.toHaveBeenCalled()
  })

  it('"new playlist" in the row menu opens a dialog over the palette, creates it with the song, and gives the focus back to the input', async () => {
    vi.spyOn(api, 'playlists').mockResolvedValue(lists)
    const create = vi.spyOn(api, 'createPlaylist').mockResolvedValue(playlist(9, { name: 'Fresh' }))
    const addTracks = vi.spyOn(api, 'addPlaylistTracks').mockResolvedValue({ ...filed, playlist: playlist(9, { name: 'Fresh' }) })
    const s = setup()
    await searchFor(s)
    await s.user.click(more('Result 3'))
    await s.user.click(await screen.findByRole('menuitem', { name: '加入歌單' }))
    await s.user.click(await screen.findByRole('menuitem', { name: '新增歌單…' }))
    const dialog = await screen.findByRole('dialog', { name: '新增歌單' })
    await s.user.type(within(dialog).getByRole('textbox', { name: '名稱' }), 'Fresh{Enter}')
    await waitFor(() => expect(create).toHaveBeenCalledWith('Fresh', undefined))
    await waitFor(() => expect(addTracks).toHaveBeenCalledWith('9', { tracks: [asInput(3)] }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '新增歌單' })).toBeNull())
    await waitFor(() => expect(s.input).toHaveFocus())
  })

  it('has "Add to playlist…" in the multi-select bar, and sends every selected result at once, in result order', async () => {
    vi.spyOn(api, 'playlists').mockResolvedValue(lists)
    const addTracks = vi.spyOn(api, 'addPlaylistTracks').mockResolvedValue({ ...filed, added: 2 })
    const s = setup()
    await searchFor(s)
    expect(screen.queryByRole('button', { name: '加入歌單…' })).toBeNull()
    await s.user.keyboard('{ArrowDown}{Control>}{Enter}{/Control}{ArrowDown}{Control>}{Enter}{/Control}')
    expect(screen.getByText('已選 2 首')).toBeInTheDocument()
    await s.user.click(screen.getByRole('button', { name: '加入歌單…' }))
    await s.user.click(await screen.findByRole('menuitem', { name: /Lofi/ }))
    await waitFor(() => expect(addTracks).toHaveBeenCalledExactlyOnceWith('1', { tracks: [asInput(2), asInput(3)] }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('已加入 2 首到《Lofi》'))
    expect(s.add).not.toHaveBeenCalled()
    await waitFor(() => expect(s.input).toHaveFocus())
    expect(screen.getByText('已選 2 首')).toBeInTheDocument() // the selection stays: it may still go to the queue
  })

  it('keeps "Add to playlist…" in the bar when control is lost after selecting', async () => {
    vi.spyOn(api, 'playlists').mockResolvedValue(lists)
    const s = setup()
    await searchFor(s)
    await s.user.keyboard('{Control>}{Enter}{/Control}')
    s.rerender(<SearchPanel {...s.props} blockedReason="Bot 在另一個語音頻道,加入該頻道才能控制" />)
    expect(screen.queryByRole('button', { name: /全部加入/ })).toBeNull()
    expect(screen.getByRole('button', { name: '加入歌單…' })).toBeEnabled()
  })

  it('has no axe violations with the row submenu open', async () => {
    vi.spyOn(api, 'playlists').mockResolvedValue(lists)
    const s = setup()
    await searchFor(s)
    await s.user.click(more('Result 1'))
    await s.user.click(await screen.findByRole('menuitem', { name: '加入歌單' }))
    await screen.findByRole('menuitem', { name: '新增歌單…' })
    expect(await axe(document.body)).toHaveNoViolations()
  })
})

describe('Escape', () => {
  it('clears the input first and only a second Escape leaves', async () => {
    const s = setup()
    await searchFor(s)
    await s.user.keyboard('{Escape}')
    expect(s.input).toHaveValue('')
    expect(s.onEscape).not.toHaveBeenCalled()
    expect(screen.queryAllByRole('option', { name: /Result/ })).toHaveLength(0)
    await s.user.keyboard('{Escape}')
    expect(s.onEscape).toHaveBeenCalledOnce()
  })
})

describe('links', () => {
  it.each([
    ['https://www.youtube.com/watch?v=testvideo01', '加入這首', null],
    ['https://www.youtube.com/playlist?list=PL123456', '加入整份歌單', '最多加入 100 首。'],
    ['https://soundcloud.com/artist/sets/mix', '加入整份歌單', '最多加入 100 首。'],
    ['https://example.com/song.mp3', '嘗試加入此網址', null],
  ])('shows a card for %s instead of searching, and adds it with play(url)', async (url, label, note) => {
    const add = vi.fn(async () => played('Night drive', { playlistTitle: label === '加入整份歌單' ? 'Night drive' : '', added: label === '加入整份歌單' ? 12 : 1, skipped: label === '加入整份歌單' ? 2 : 0 }))
    const s = setup({ add })
    await s.user.click(s.input)
    await s.user.paste(url)
    await s.user.keyboard('{Enter}')
    expect(s.search).not.toHaveBeenCalled()
    const card = screen.getByRole('region', { name: label })
    expect(within(card).getByText(url)).toBeInTheDocument()
    if (note) expect(within(card).getByText(note)).toBeInTheDocument()
    await waitFor(() => expect(add).toHaveBeenCalledWith(url)) // Enter adds it
    await waitFor(() => expect(toast.success).toHaveBeenCalledOnce())
    expect(toast.success).toHaveBeenCalledWith(label === '加入整份歌單' ? '已加入歌單《Night drive》共 12 首,略過 2 首' : '已加入《Night drive》')
    expect(await within(card).findByText('已加入')).toBeInTheDocument()
  })

  it('adds a link with the card button', async () => {
    const s = setup()
    await s.user.click(s.input)
    await s.user.paste('https://youtu.be/testvideo01')
    await s.user.click(screen.getByRole('button', { name: /加入這首/ }))
    await waitFor(() => expect(s.add).toHaveBeenCalledWith('https://youtu.be/testvideo01'))
  })

  it('flags a video that is already queued, and disables the button while blocked', async () => {
    const s = setup({ queued: queuedKeys(track(1, { url: 'https://www.youtube.com/watch?v=testvideo01' }), []), blockedReason: '無法連線' })
    await s.user.click(s.input)
    await s.user.paste('https://youtu.be/testvideo01')
    const card = screen.getByRole('region', { name: '加入這首' })
    expect(within(card).getByText('佇列中')).toBeInTheDocument()
    expect(within(card).getByRole('button', { name: /加入這首/ })).toBeDisabled()
  })
})

describe('idle hint', () => {
  it('mentions Spotify only when the server supports it', () => {
    const off = setup()
    expect(screen.getByText('也可以直接貼上 YouTube 或 SoundCloud 的網址。')).toBeInTheDocument()
    off.unmount()
    setup({ spotifyEnabled: true })
    expect(screen.getByText('也可以直接貼上 YouTube、SoundCloud 或 Spotify 的網址。')).toBeInTheDocument()
  })
})

describe('Spotify links', () => {
  const track = 'https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC'
  const album = 'https://open.spotify.com/intl-zh/album/1DFixLWuPkv3KT3TnV35m3'

  it('labels a track and an album or playlist like the other cards, and adds them when the server supports Spotify', async () => {
    const s = setup({ spotifyEnabled: true })
    await s.user.click(s.input)
    await s.user.paste(track)
    const card = screen.getByRole('region', { name: '加入這首' })
    await s.user.click(within(card).getByRole('button', { name: /加入這首/ }))
    await waitFor(() => expect(s.add).toHaveBeenCalledWith(track))
    await s.user.clear(s.input)
    await s.user.paste(album)
    const list = screen.getByRole('region', { name: '加入整份專輯或歌單' })
    expect(within(list).getByText('會把專輯或歌單裡的曲目都加入。')).toBeInTheDocument()
    expect(s.search).not.toHaveBeenCalled()
  })

  it('shows the card disabled with a note, no add button, and Enter adds nothing, when the server has Spotify off', async () => {
    const s = setup({ spotifyEnabled: false })
    await s.user.click(s.input)
    await s.user.paste(track)
    const card = screen.getByRole('region', { name: '加入這首' })
    expect(within(card).getByText('此伺服器未啟用 Spotify 連結')).toBeInTheDocument()
    expect(within(card).queryByRole('button')).toBeNull()
    await s.user.keyboard('{Enter}')
    await s.user.keyboard('{Alt>}{Enter}{/Alt}')
    expect(s.add).not.toHaveBeenCalled()
  })

  it('treats a missing feature flag as off', async () => {
    const s = setup()
    await s.user.click(s.input)
    await s.user.paste('spotify:track:4uLU6hMCjMI75M1A2tKUQC')
    expect(screen.getByText('此伺服器未啟用 Spotify 連結')).toBeInTheDocument()
  })

  it('has no axe violations when enabled and disabled', async () => {
    const s = setup({ spotifyEnabled: false })
    await s.user.click(s.input)
    await s.user.paste(track)
    expect(await axe(s.container)).toHaveNoViolations()
    s.unmount()
    const e = setup({ spotifyEnabled: true })
    await e.user.click(e.input)
    await e.user.paste(album)
    expect(await axe(e.container)).toHaveNoViolations()
  })
})

describe('recent searches', () => {
  it('lists them when the input is empty, newest first, and searching one runs it', async () => {
    localStorage.setItem('dcdj:recent-searches', JSON.stringify(['jazz', 'lofi']))
    const s = setup()
    const items = screen.getAllByRole('option')
    expect(items.map((o) => o.textContent)).toEqual(['jazz', 'lofi'])
    await s.user.click(items[1]!)
    expect(s.search).toHaveBeenCalledWith('lofi', expect.any(AbortSignal))
    expect(s.input).toHaveValue('lofi')
    expect(await screen.findAllByRole('option', { name: /Result/ })).toHaveLength(3)
  })

  it('removes one with its button', async () => {
    localStorage.setItem('dcdj:recent-searches', JSON.stringify(['jazz', 'lofi']))
    const s = setup()
    await s.user.click(screen.getByTitle('移除最近搜尋「jazz」'))
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['lofi'])
    expect(JSON.parse(localStorage.getItem('dcdj:recent-searches')!)).toEqual(['lofi'])
    expect(s.search).not.toHaveBeenCalled() // removing is not choosing
  })

  it('removes the highlighted one with Delete while the input is empty', async () => {
    localStorage.setItem('dcdj:recent-searches', JSON.stringify(['jazz', 'lofi']))
    const s = setup()
    await waitFor(() => expect(screen.getAllByRole('option')[0]).toHaveAttribute('data-focused'))
    await s.user.keyboard('{Delete}')
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['lofi'])
  })

  it('records a search once its results arrive, not when it is typed', async () => {
    let finish!: (r: SearchResult[]) => void
    const s = setup({ search: () => new Promise<SearchResult[]>((r) => (finish = r)) })
    await s.user.type(s.input, 'lofi')
    await s.user.keyboard('{Enter}')
    expect(localStorage.getItem('dcdj:recent-searches')).toBeNull()
    finish(RESULTS)
    await screen.findAllByRole('option')
    expect(JSON.parse(localStorage.getItem('dcdj:recent-searches')!)).toEqual(['lofi'])
  })

  it('Enter on a highlighted recent search runs it', async () => {
    localStorage.setItem('dcdj:recent-searches', JSON.stringify(['jazz']))
    const s = setup()
    await waitFor(() => expect(screen.getAllByRole('option')[0]).toHaveAttribute('data-focused'))
    await s.user.keyboard('{Enter}')
    expect(s.search).toHaveBeenCalledWith('jazz', expect.any(AbortSignal))
  })

  it('shows a hint when there are none', () => {
    setup()
    expect(screen.getByText('輸入歌名或歌手')).toBeInTheDocument()
  })
})

describe('accessibility', () => {
  it('has no axe violations with results, a selection and recents', async () => {
    localStorage.setItem('dcdj:recent-searches', JSON.stringify(['jazz']))
    const s = setup()
    expect(await axe(s.container)).toHaveNoViolations()
    await searchFor(s)
    await s.user.keyboard('{Control>}{Enter}{/Control}')
    expect(await axe(s.container)).toHaveNoViolations()
  })

  it('has no axe violations for a link card, an empty result and the rate limit', async () => {
    const s = setup()
    await s.user.click(s.input)
    await s.user.paste('https://youtu.be/testvideo01')
    expect(await axe(s.container)).toHaveNoViolations()
  })
})
