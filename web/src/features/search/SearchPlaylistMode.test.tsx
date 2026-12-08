import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { axe } from 'vitest-axe'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { api, ApiError, type Placement, type PlayResult } from '@/api/client.ts'
import { resetPlaylistStore } from '@/lib/playlistStore.ts'
import { playlist } from '@/test/fixtures.ts'
import type { SearchResult } from '@/types.ts'
import { toast } from '@/ui/Toast.tsx'
import { SearchPanel, type SearchPanelProps } from './SearchPanel.tsx'
import { createSearchCache } from './searchCache.ts'
import { queuedKeys, trackKey } from './trackKey.ts'

vi.mock('@/ui/Toast.tsx', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/ui/Toast.tsx')>()),
  toast: { message: vi.fn(), success: vi.fn(), error: vi.fn() },
}))

// Playlist mode (DESIGN.md "Search and command palette", add-to-playlist mode): the same panel, picks go to a playlist.

const hit = (n: number): SearchResult => ({ id: `r${n}`, title: `Result ${n}`, url: `https://example.test/r${n}`, durationMs: 200_000, channel: `Channel ${n}` })
const RESULTS = [hit(1), hit(2), hit(3)]
const asInput = (n: number) => ({ title: `Result ${n}`, url: `https://example.test/r${n}`, durationMs: 200_000, thumbnailUrl: '' })
const filed = (over = {}) => ({ added: 1, skipped: 0, duplicates: 0, playlist: playlist(7, { name: 'Lofi' }), ...over })

function setup(over: Partial<SearchPanelProps> = {}) {
  const search = vi.fn(async (_q: string, _signal: AbortSignal) => RESULTS)
  const add = vi.fn(async (_q: string, _placement?: Placement): Promise<PlayResult | undefined> => undefined)
  const props: SearchPanelProps = {
    variant: 'palette',
    cache: createSearchCache(),
    search,
    add,
    queued: queuedKeys(null, []),
    blockedReason: null,
    onEscape: vi.fn(),
    target: { kind: 'playlist', id: '7', name: 'Lofi' },
    listed: new Set(),
    ...over,
  }
  const view = render(<SearchPanel {...props} />)
  const user = userEvent.setup()
  const input = screen.getByRole('searchbox')
  return { ...view, user, input, search, add: props.add, props }
}

async function searchFor(s: ReturnType<typeof setup>) {
  await s.user.type(s.input, 'lofi')
  await s.user.keyboard('{Enter}')
  await screen.findAllByRole('option')
}
const row = (title: string) => screen.getByRole('option', { name: new RegExp(title) })

const swallowActNoise = (e: ErrorEvent) => /Should not already be working/.test(e.message) && e.preventDefault()
beforeAll(() => window.addEventListener('error', swallowActNoise))
afterAll(() => window.removeEventListener('error', swallowActNoise))

beforeEach(() => {
  vi.restoreAllMocks()
  vi.clearAllMocks()
  localStorage.clear()
  resetPlaylistStore()
})

describe('playlist mode', () => {
  it('names the playlist above the input and in the placeholder', () => {
    const s = setup()
    expect(screen.getByText('加入到《Lofi》')).toBeInTheDocument()
    expect(s.input).toHaveAttribute('placeholder', '搜尋歌曲加入《Lofi》,或貼上網址')
  })

  it('Enter adds the highlighted result to the playlist, not to the queue, and keeps the panel open', async () => {
    const addTracks = vi.spyOn(api, 'addPlaylistTracks').mockResolvedValue(filed())
    const s = setup()
    await searchFor(s)
    await s.user.keyboard('{Enter}')
    await waitFor(() => expect(addTracks).toHaveBeenCalledExactlyOnceWith('7', { tracks: [asInput(1)] }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('已加入《Lofi》'))
    expect(s.add).not.toHaveBeenCalled()
    expect(s.props.onEscape).not.toHaveBeenCalled()
    expect(await within(row('Result 1')).findByText('已加入')).toBeInTheDocument()
  })

  it('clicking a row adds it to the playlist', async () => {
    const addTracks = vi.spyOn(api, 'addPlaylistTracks').mockResolvedValue(filed())
    const s = setup()
    await searchFor(s)
    await s.user.click(row('Result 2'))
    await waitFor(() => expect(addTracks).toHaveBeenCalledExactlyOnceWith('7', { tracks: [asInput(2)] }))
    expect(s.add).not.toHaveBeenCalled()
  })

  it('shows "in playlist" for songs the playlist has, and only toasts when one is added again', async () => {
    const addTracks = vi.spyOn(api, 'addPlaylistTracks').mockResolvedValue(filed())
    const s = setup({ listed: new Set([trackKey('https://example.test/r1')]) })
    await searchFor(s)
    expect(within(row('Result 1')).getByText('在歌單中')).toBeInTheDocument()
    expect(within(row('Result 1')).queryByText('佇列中')).toBeNull()
    expect(within(row('Result 2')).queryByText('在歌單中')).toBeNull()
    await s.user.click(row('Result 1'))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('已在《Lofi》中'))
    expect(addTracks).not.toHaveBeenCalled()
  })

  it('does not show queued songs as queued', async () => {
    const s = setup({ queued: new Set([trackKey('https://example.test/r1')]) })
    await searchFor(s)
    expect(within(row('Result 1')).queryByText('佇列中')).toBeNull()
  })

  it('sends every selected result in one request, in result order', async () => {
    const addTracks = vi.spyOn(api, 'addPlaylistTracks').mockResolvedValue(filed({ added: 2 }))
    const s = setup()
    await searchFor(s)
    await s.user.keyboard('{Control>}{Enter}{/Control}{ArrowDown}{ArrowDown}{Control>}{Enter}{/Control}')
    expect(screen.getByText('已選 2 首')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '加入歌單…' })).toBeNull()
    await s.user.click(screen.getByRole('button', { name: /全部加入/ }))
    await waitFor(() => expect(addTracks).toHaveBeenCalledExactlyOnceWith('7', { tracks: [asInput(1), asInput(3)] }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('已加入 2 首到《Lofi》'))
    expect(s.add).not.toHaveBeenCalled()
  })

  it('a pasted link has an "add to playlist" button that sends { url }', async () => {
    const addTracks = vi.spyOn(api, 'addPlaylistTracks').mockResolvedValue(filed())
    const s = setup()
    await s.user.click(s.input)
    await s.user.paste('https://youtu.be/testvideo01')
    const card = screen.getByRole('region', { name: '加入歌單' })
    await s.user.click(within(card).getByRole('button', { name: /加入歌單/ }))
    await waitFor(() => expect(addTracks).toHaveBeenCalledExactlyOnceWith('7', { url: 'https://youtu.be/testvideo01' }))
    expect(s.add).not.toHaveBeenCalled()
  })

  it('has no placement: no row menu, no Alt+Enter, no Alt hints', async () => {
    const addTracks = vi.spyOn(api, 'addPlaylistTracks').mockResolvedValue(filed())
    const s = setup()
    await searchFor(s)
    expect(row('Result 1').querySelector('[data-more]')).toBeNull()
    expect(screen.queryByText('Alt ↵')).toBeNull()
    expect(screen.queryByText('Alt ⇧ ↵')).toBeNull()
    await s.user.keyboard('{Alt>}{Enter}{/Alt}')
    await s.user.keyboard('{Alt>}{Shift>}{Enter}{/Shift}{/Alt}')
    expect(addTracks).not.toHaveBeenCalled()
    expect(s.add).not.toHaveBeenCalled()
  })

  it('needs no control: no permission message, and adding works while the queue is blocked', async () => {
    const addTracks = vi.spyOn(api, 'addPlaylistTracks').mockResolvedValue(filed())
    const s = setup({ blockedReason: '加入語音頻道才能控制播放', djLocked: true })
    expect(screen.queryByText('加入語音頻道才能控制播放')).toBeNull()
    await searchFor(s)
    await s.user.keyboard('{Enter}')
    await waitFor(() => expect(addTracks).toHaveBeenCalledOnce())
  })

  it('leaves no mark when the request fails', async () => {
    vi.spyOn(api, 'addPlaylistTracks').mockRejectedValue(new ApiError(500, 'x', '失敗了'))
    const s = setup()
    await searchFor(s)
    await s.user.keyboard('{Enter}')
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('失敗了'))
    expect(within(row('Result 1')).queryByText('已加入')).toBeNull()
  })

  it('has no axe violations', async () => {
    const s = setup()
    await searchFor(s)
    expect(await axe(s.container)).toHaveNoViolations()
  })
})

describe('switching modes with a shared results cache', () => {
  it('a query searched in normal mode shows playlist-mode rows (no menu, "in playlist" badge) when searched again for a playlist', async () => {
    const cache = createSearchCache()
    const first = setup({ target: undefined, cache })
    await searchFor(first)
    expect(row('Result 1').querySelector('[data-more]')).not.toBeNull()
    first.unmount()

    const second = setup({ cache, listed: new Set([trackKey('https://example.test/r1')]) })
    await searchFor(second)
    for (const r of RESULTS) expect(screen.getByRole('option', { name: new RegExp(r.title) }).querySelector('[data-more]')).toBeNull()
    expect(within(row('Result 1')).getByText('在歌單中')).toBeInTheDocument()
  })

  it('the badge appears when the songs of the playlist arrive after the rows are shown', async () => {
    const s = setup({ listed: new Set() })
    await searchFor(s)
    expect(within(row('Result 1')).queryByText('在歌單中')).toBeNull()
    s.rerender(<SearchPanel {...s.props} listed={new Set([trackKey('https://example.test/r1')])} />)
    expect(within(row('Result 1')).getByText('在歌單中')).toBeInTheDocument()
  })
})

describe('normal mode (no target)', () => {
  it('has no playlist line and adds to the queue', async () => {
    const add = vi.fn(async (_q: string, _p?: Placement): Promise<PlayResult | undefined> => undefined)
    const s = setup({ target: undefined, add })
    expect(screen.queryByText(/加入到《/)).toBeNull()
    expect(s.input).toHaveAttribute('placeholder', '搜尋歌曲,或貼上網址')
    await searchFor(s)
    await act(async () => {})
    await s.user.keyboard('{Enter}')
    await waitFor(() => expect(add).toHaveBeenCalledWith('https://example.test/r1'))
  })
})
