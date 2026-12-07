import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { axe } from 'vitest-axe'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { api, ApiError, type ChartRequestersView, type ChartTracksView, type PlayResult } from '@/api/client.ts'
import { resetFavoritesStore } from '@/lib/favoritesStore.ts'
import { localeStore } from '@/lib/locale.ts'
import { resetPlaylistStore } from '@/lib/playlistStore.ts'
import { chartTrack, playlist } from '@/test/fixtures.ts'
import type { ChartKind, ChartRange, ChartRequester } from '@/types.ts'
import { ChartsPage, type ChartsPageProps } from './ChartsPage.tsx'

vi.mock('@/ui/Toast.tsx', async (orig) => {
  const real = await orig<typeof import('@/ui/Toast.tsx')>()
  return { ...real, toast: { message: vi.fn(), success: vi.fn(), error: vi.fn() } }
})
const { toast } = await import('@/ui/Toast.tsx')

const result: PlayResult = { track: { id: 't', title: 'Chart Song 1', url: 'u', durationMs: 1, requestedBy: { id: 'u1', name: 'Mei' } }, position: 3, added: 1, skipped: 0 }
const person = (n: number, over: Partial<ChartRequester> = {}): ChartRequester => ({ rank: n, user: { id: `u${n}`, name: `Person ${n}` }, plays: 10 - n, listenedMs: n * 3_600_000, ...over })

interface Answers {
  tracks?: Partial<Record<ChartRange, ChartTracksView>>
  requesters?: Partial<Record<ChartRange, ChartRequestersView | ApiError>>
  tracksError?: ApiError
}
const tracksView = (n = 4, over: Partial<ChartTracksView> = {}): ChartTracksView => ({ items: Array.from({ length: n }, (_, i) => chartTrack(i + 1)), requestersEnabled: true, ...over })

async function waitForGrid(name?: string) {
  const list = await screen.findByRole('grid', name ? { name } : undefined)
  await within(list).findAllByRole('row')
  return list
}

function setup(answers: Answers = {}, { refreshKey: firstKey = null, ...props }: Partial<ChartsPageProps> = {}) {
  vi.spyOn(api, 'favorites').mockResolvedValue({ trackCount: 0, durationMs: 0, covers: [], tracks: [], limit: 1000 })
  const load = vi.fn(async (kind: ChartKind, range: ChartRange, _signal?: AbortSignal) => {
    if (kind === 'tracks') {
      if (answers.tracksError) throw answers.tracksError
      return answers.tracks?.[range] ?? tracksView()
    }
    const a = answers.requesters?.[range] ?? { items: [person(1), person(2), person(3)] }
    if (a instanceof ApiError) throw a
    return a
  })
  const play = vi.fn(async (): Promise<PlayResult | undefined> => result)
  const ui = (refreshKey: string | null) => <ChartsPage load={load as ChartsPageProps['load']} play={play} viewerId="u2" blockedReason={null} refreshKey={refreshKey} {...props} />
  const view = render(ui(firstKey))
  return { ...view, load, play, rerender: (key: string | null) => view.rerender(ui(key)) }
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.restoreAllMocks()
  resetFavoritesStore()
  resetPlaylistStore()
  localeStore.set('zh-TW')
})

describe('ChartsPage: the song ranking', () => {
  it('asks for this week first and lists the songs with rank, title and play count', async () => {
    const { load } = setup()
    const list = await waitForGrid('歌曲排行')
    expect(load).toHaveBeenCalledWith('tracks', 'week', expect.any(AbortSignal))
    const rows = within(list).getAllByRole('row')
    expect(rows.map((r) => r.getAttribute('data-key'))).toEqual(['https://example.test/c1', 'https://example.test/c2', 'https://example.test/c3', 'https://example.test/c4'])
    expect(rows[0]).toHaveTextContent('Chart Song 1')
    expect(rows[0]).toHaveTextContent('9 次')
    expect(rows[3]).toHaveTextContent('6 次')
    expect(screen.getByRole('radio', { name: '歌曲' })).toBeChecked()
    expect(screen.getByRole('radio', { name: '本週' })).toBeChecked()
  })

  it('shows ties as they come: the same rank twice, then the skipped one', async () => {
    setup({ tracks: { week: { requestersEnabled: true, items: [chartTrack(1, { rank: 1 }), chartTrack(2, { rank: 1 }), chartTrack(3, { rank: 3 }), chartTrack(4, { rank: 4 })] } } })
    const rows = await within(await screen.findByRole('grid', { name: '歌曲排行' })).findAllByRole('row')
    const ranks = rows.map((r) => within(r).getAllByText(/^\d+$/)[0]!)
    expect(ranks.map((r) => r.textContent)).toEqual(['1', '1', '3', '4'])
    // The first three places are bold; the fourth is not. No medals.
    expect(ranks[0]).toHaveClass('font-semibold', 'tabular-nums')
    expect(ranks[2]).toHaveClass('font-semibold')
    expect(ranks[3]).not.toHaveClass('font-semibold')
  })

  it('names the range in English too', async () => {
    localeStore.set('en')
    setup()
    await waitForGrid('Most played songs')
    expect(screen.getByRole('radio', { name: 'This week' })).toBeChecked()
    expect(screen.getByRole('radio', { name: 'Requesters' })).toBeInTheDocument()
    expect(screen.getByRole('row', { name: /Chart Song 1/ })).toHaveTextContent('9 plays')
  })

  it.each([
    ['本月', 'month'],
    ['全部', 'all'],
  ] as const)('loads %s when the range changes and shows the loading state meanwhile', async (name, range) => {
    const { load } = setup({ tracks: { [range]: tracksView(2) } })
    await waitForGrid()
    await userEvent.click(screen.getByRole('radio', { name }))
    expect(load).toHaveBeenLastCalledWith('tracks', range, expect.any(AbortSignal))
    expect(screen.getByRole('radio', { name })).toBeChecked()
    await waitFor(() => expect(within(screen.getByRole('grid')).getAllByRole('row')).toHaveLength(2))
  })

  it('shows the empty state when nothing played in the range', async () => {
    setup({ tracks: { week: { items: [], requestersEnabled: true } } })
    expect(await screen.findByText('這段時間還沒有播放紀錄')).toBeInTheDocument()
    expect(screen.getByText('播完 30 秒以上的歌才會算進排行。')).toBeInTheDocument()
    expect(screen.queryByRole('grid')).toBeNull()
  })

  it('offers a retry when loading fails', async () => {
    const load = vi.fn().mockRejectedValueOnce(new ApiError(503, 'failed', '排行榜暫時無法使用')).mockResolvedValue(tracksView(1))
    render(<ChartsPage load={load} play={vi.fn()} viewerId="u2" blockedReason={null} refreshKey={null} />)
    expect(await screen.findByText('排行榜暫時無法使用')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: '重試' }))
    expect(await screen.findByText('Chart Song 1')).toBeInTheDocument()
  })

  it('refreshes quietly when a new track starts, keeping the list on screen', async () => {
    const { load, rerender } = setup(undefined, { refreshKey: 't1' })
    await waitForGrid()
    rerender('t2')
    expect(screen.queryByLabelText('載入中')).toBeNull()
    await waitFor(() => expect(load).toHaveBeenCalledTimes(2))
    expect(screen.getByRole('grid')).toBeInTheDocument()
    rerender(null) // nothing playing: nothing new to count
    expect(load).toHaveBeenCalledTimes(2)
  })
})

describe('ChartsPage: adding songs', () => {
  it('adds a song to the end with a click on the row, and toasts the result', async () => {
    const { play } = setup()
    await userEvent.click(await screen.findByText('Chart Song 1'))
    await waitFor(() => expect(play).toHaveBeenCalledWith('https://example.test/c1', 'end'))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('已加入《Chart Song 1》'))
  })

  it('offers add, play next and play now in the row menu', async () => {
    const { play } = setup()
    await waitForGrid()
    for (const [name, placement] of [
      ['插播', 'next'],
      ['立即播放', 'now'],
      ['加入佇列', 'end'],
    ] as const) {
      await userEvent.click(screen.getByRole('button', { name: '《Chart Song 1》的更多加入方式' }))
      await userEvent.click(await screen.findByRole('menuitem', { name: new RegExp(name) }))
      await waitFor(() => expect(play).toHaveBeenLastCalledWith('https://example.test/c1', placement))
    }
  })

  it('adds with the keyboard: Enter to the end, Alt+Enter next, Alt+Shift+Enter now', async () => {
    const { play } = setup()
    const rows = await within(await screen.findByRole('grid')).findAllByRole('row')
    rows[1]!.focus()
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(play).toHaveBeenLastCalledWith('https://example.test/c2', 'end'))
    await userEvent.keyboard('{Alt>}{Enter}{/Alt}')
    await waitFor(() => expect(play).toHaveBeenLastCalledWith('https://example.test/c2', 'next'))
    await userEvent.keyboard('{Alt>}{Shift>}{Enter}{/Shift}{/Alt}')
    await waitFor(() => expect(play).toHaveBeenLastCalledWith('https://example.test/c2', 'now'))
    expect(play).toHaveBeenCalledTimes(3)
  })

  it('still lists but cannot add while blocked, says why, and keeps "add to playlist"', async () => {
    const { play } = setup(undefined, { blockedReason: '加入語音頻道才能控制播放' })
    expect(await screen.findByText('加入語音頻道才能控制播放')).toBeInTheDocument()
    await screen.findAllByRole('row')
    await userEvent.click(screen.getByText('Chart Song 1'))
    expect(play).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: '《Chart Song 1》的更多加入方式' }))
    for (const name of [/加入佇列/, /插播/, /立即播放/]) expect(screen.getByRole('menuitem', { name })).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByRole('menuitem', { name: '加入歌單' })).not.toHaveAttribute('aria-disabled', 'true')
  })

  it('in DJ mode a non-DJ can add at the end but not play next or now', async () => {
    const { play } = setup(undefined, { djLocked: true })
    const rows = await within(await screen.findByRole('grid')).findAllByRole('row')
    await userEvent.click(screen.getByRole('button', { name: '《Chart Song 1》的更多加入方式' }))
    expect(screen.getByRole('menuitem', { name: /插播/ })).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByRole('menuitem', { name: /立即播放/ })).toHaveAttribute('aria-disabled', 'true')
    await userEvent.click(screen.getByRole('menuitem', { name: /加入佇列/ }))
    await waitFor(() => expect(play).toHaveBeenCalledWith('https://example.test/c1', 'end'))
    rows[0]!.focus()
    await userEvent.keyboard('{Alt>}{Enter}{/Alt}')
    await userEvent.keyboard('{Alt>}{Shift>}{Enter}{/Shift}{/Alt}')
    expect(play).toHaveBeenCalledTimes(1)
  })

  it('adds a song to a playlist from the row menu, even without control of the player', async () => {
    vi.spyOn(api, 'playlists').mockResolvedValue({ playlists: [playlist(1, { name: 'Lofi' })], limits: { maxPlaylists: 100, maxPlaylistSize: 1000 } })
    const addTracks = vi.spyOn(api, 'addPlaylistTracks').mockResolvedValue({ added: 1, skipped: 0, duplicates: 0, playlist: playlist(1) })
    const { play } = setup(undefined, { blockedReason: '無法連線' })
    await waitForGrid()
    await userEvent.click(screen.getByRole('button', { name: '《Chart Song 2》的更多加入方式' }))
    await userEvent.click(screen.getByRole('menuitem', { name: '加入歌單' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: /Lofi/ }))
    await waitFor(() => expect(addTracks).toHaveBeenCalledExactlyOnceWith('1', { tracks: [{ title: 'Chart Song 2', url: 'https://example.test/c2', durationMs: 200_000, thumbnailUrl: '' }] }))
    expect(play).not.toHaveBeenCalled()
  })
})

describe('ChartsPage: the requester ranking', () => {
  async function openRequesters(answers: Answers = {}, props: Partial<ChartsPageProps> = {}) {
    const ctx = setup(answers, props)
    await waitForGrid()
    await userEvent.click(screen.getByRole('radio', { name: '點歌者' }))
    await screen.findByRole('list', { name: '點歌者排行' })
    return ctx
  }

  it('lists rank, name and "N 首 · total time", and asks for the same range', async () => {
    const { load } = await openRequesters()
    expect(load).toHaveBeenLastCalledWith('requesters', 'week', expect.any(AbortSignal))
    const items = within(screen.getByRole('list', { name: '點歌者排行' })).getAllByRole('listitem')
    expect(items).toHaveLength(3)
    expect(items[0]).toHaveTextContent('1')
    expect(items[0]).toHaveTextContent('Person 1')
    expect(items[0]).toHaveTextContent('9 首 · 1 小時')
    expect(items[2]).toHaveTextContent('7 首 · 3 小時')
  })

  it('shows only the count when the listening time is unknown', async () => {
    await openRequesters({ requesters: { week: { items: [person(1, { listenedMs: 0 })] } } })
    expect(within(screen.getByRole('list', { name: '點歌者排行' })).getByRole('listitem')).toHaveTextContent(/9 首$/)
  })

  it('tints the viewer\'s own row and marks it, and the rows are not buttons', async () => {
    await openRequesters()
    const items = within(screen.getByRole('list', { name: '點歌者排行' })).getAllByRole('listitem')
    expect(items[1]).toHaveClass('bg-surface-2')
    expect(items[1]).toHaveAttribute('aria-current', 'true')
    expect(items[1]).toHaveTextContent('你')
    expect(items[0]).not.toHaveClass('bg-surface-2')
    expect(items[0]).not.toHaveAttribute('aria-current')
    expect(within(screen.getByRole('list', { name: '點歌者排行' })).queryByRole('button')).toBeNull()
  })

  it('keeps the range when switching kinds, and keeps the kind when switching range', async () => {
    const { load } = await openRequesters()
    await userEvent.click(screen.getByRole('radio', { name: '全部' }))
    await waitFor(() => expect(load).toHaveBeenLastCalledWith('requesters', 'all', expect.any(AbortSignal)))
    await userEvent.click(screen.getByRole('radio', { name: '歌曲' }))
    await waitFor(() => expect(load).toHaveBeenLastCalledWith('tracks', 'all', expect.any(AbortSignal)))
  })

  it('shows the empty state for an empty ranking', async () => {
    const ctx = setup({ requesters: { week: { items: [] } } })
    await waitForGrid()
    await userEvent.click(screen.getByRole('radio', { name: '點歌者' }))
    expect(await screen.findByText('這段時間還沒有播放紀錄')).toBeInTheDocument()
    expect(ctx.load).toHaveBeenLastCalledWith('requesters', 'week', expect.any(AbortSignal))
  })

  it('hides the requester option when the song ranking says the server turned it off', async () => {
    setup({ tracks: { week: tracksView(2, { requestersEnabled: false }) } })
    await waitForGrid()
    expect(screen.queryByRole('radio', { name: '點歌者' })).toBeNull()
    expect(screen.queryByRole('radiogroup', { name: '排行種類' })).toBeNull()
    expect(screen.getByRole('radio', { name: '本週' })).toBeInTheDocument()
  })

  it('falls back to the song ranking when the requester ranking answers 404 disabled', async () => {
    const answers: Answers = { requesters: { week: new ApiError(404, 'disabled', '這個伺服器沒有開啟點歌者排行。') } }
    const ctx = setup(answers)
    await waitForGrid()
    answers.tracks = { week: tracksView(4, { requestersEnabled: false }) } // what the server says from now on
    await userEvent.click(screen.getByRole('radio', { name: '點歌者' }))
    await waitFor(() => expect(screen.queryByRole('radio', { name: '點歌者' })).toBeNull())
    await waitFor(() => expect(ctx.load).toHaveBeenLastCalledWith('tracks', 'week', expect.any(AbortSignal)))
    expect(await waitForGrid('歌曲排行')).toBeInTheDocument()
    expect(toast.error).not.toHaveBeenCalled()
  })
})

describe('ChartsPage: accessibility', () => {
  it('has no axe violations in either ranking', async () => {
    const { container } = setup()
    await waitForGrid()
    expect(await axe(container)).toHaveNoViolations()
    await userEvent.click(screen.getByRole('radio', { name: '點歌者' }))
    await screen.findByRole('list', { name: '點歌者排行' })
    expect(await axe(container)).toHaveNoViolations()
  })
})
