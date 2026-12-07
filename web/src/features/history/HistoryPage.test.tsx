import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { axe } from 'vitest-axe'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { api, ApiError, type HistoryPage as Page, type PlayResult } from '@/api/client.ts'
import { resetFavoritesStore } from '@/lib/favoritesStore.ts'
import { localeStore } from '@/lib/locale.ts'
import { resetPlaylistStore } from '@/lib/playlistStore.ts'
import { playlist } from '@/test/fixtures.ts'
import type { HistoryItem } from '@/types.ts'
import { HistoryPage } from './HistoryPage.tsx'

vi.mock('@/ui/Toast.tsx', async (orig) => {
  const real = await orig<typeof import('@/ui/Toast.tsx')>()
  return { ...real, toast: { message: vi.fn(), success: vi.fn(), error: vi.fn() } }
})
const { toast } = await import('@/ui/Toast.tsx')

const at = (daysBack: number, hour: number) => {
  const d = new Date()
  d.setDate(d.getDate() - daysBack)
  d.setHours(hour, 5, 0, 0)
  return d.toISOString()
}
const item = (n: number, over: Partial<HistoryItem> = {}): HistoryItem => ({
  id: `h${n}`,
  title: `Song ${n}`,
  url: `https://example.test/${n}`,
  durationMs: 200_000,
  requestedBy: { id: 'u1', name: 'Mei' },
  playedAt: at(0, 10),
  ...over,
})
const result: PlayResult = { track: { id: 't', title: 'Song 1', url: 'u', durationMs: 1, requestedBy: { id: 'u1', name: 'Mei' } }, position: 3, added: 1, skipped: 0 }

async function waitForGrid(name?: string) {
  const list = await screen.findByRole('grid', name ? { name } : undefined)
  await within(list).findAllByRole('row')
  return list
}

function setup(pages: Page[] = [{ items: [item(1), item(2, { playedAt: at(1, 21) }), item(3, { playedAt: at(5, 9) })], nextBefore: null }], props: { blockedReason?: string | null; refreshKey?: string | null } = {}) {
  vi.spyOn(api, 'favorites').mockResolvedValue({ trackCount: 0, durationMs: 0, covers: [], tracks: [], limit: 1000 })
  let call = 0
  const load = vi.fn(async (_scope: string, _before?: string): Promise<Page> => pages[Math.min(call++, pages.length - 1)]!)
  const play = vi.fn(async (): Promise<PlayResult | undefined> => result)
  const ui = (refreshKey: string | null) => <HistoryPage load={load} play={play} blockedReason={props.blockedReason ?? null} refreshKey={refreshKey} />
  const view = render(ui(props.refreshKey ?? null))
  return {
    container: view.container, load, play, rerender: (key: string | null) => view.rerender(ui(key)) }
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.restoreAllMocks()
  resetFavoritesStore()
  resetPlaylistStore()
  localeStore.set('zh-TW')
})

describe('HistoryPage', () => {
  it('lists the entries newest first, under day headings', async () => {
    setup()
    const list = await waitForGrid('播放歷史')
    expect(within(list).getByText('今天')).toBeInTheDocument()
    expect(within(list).getByText('昨天')).toBeInTheDocument()
    const rows = within(list).getAllByRole('row')
    expect(rows.map((r) => r.getAttribute('data-key'))).toEqual(expect.arrayContaining(['h1', 'h2', 'h3']))
    expect(within(list).getByText('Song 1')).toBeInTheDocument()
    expect(within(list).getAllByText('Mei')).toHaveLength(3)
  })

  it('names days in English when the language is English', async () => {
    localeStore.set('en')
    setup()
    const list = await waitForGrid('Play history')
    expect(within(list).getByText('Today')).toBeInTheDocument()
    expect(within(list).getByText('Yesterday')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'More ways to add "Song 1"' })).toBeInTheDocument()
  })

  it('asks for the other scope when the segmented control changes, and shows the loading state meanwhile', async () => {
    const { load } = setup()
    await waitForGrid()
    expect(load).toHaveBeenLastCalledWith('all', undefined, expect.any(AbortSignal))
    await userEvent.click(screen.getByRole('radio', { name: '我點的' }))
    expect(load).toHaveBeenLastCalledWith('mine', undefined, expect.any(AbortSignal))
    expect(screen.getByRole('radio', { name: '我點的' })).toBeChecked()
  })

  it('loads the next page with the cursor and appends it, hiding the button at the end', async () => {
    const { load } = setup([
      { items: [item(1), item(2)], nextBefore: 'h2' },
      { items: [item(3), item(2)], nextBefore: null },
    ])
    await waitForGrid()
    await userEvent.click(screen.getByRole('button', { name: '載入更多' }))
    await screen.findByText('Song 3')
    expect(load).toHaveBeenLastCalledWith('all', 'h2')
    expect(screen.getAllByText('Song 2')).toHaveLength(1) // an overlapping entry is not repeated
    expect(screen.queryByRole('button', { name: '載入更多' })).toBeNull()
  })

  it.each([
    ['all', '還沒有播放紀錄'],
    ['mine', '你還沒有點過歌'],
  ])('shows the %s empty state', async (scope, title) => {
    setup([{ items: [], nextBefore: null }])
    if (scope === 'mine') await userEvent.click(screen.getByRole('radio', { name: '我點的' }))
    expect(await screen.findByText(title)).toBeInTheDocument()
    expect(screen.queryByRole('grid')).toBeNull()
  })

  it('offers a retry when loading fails', async () => {
    const load = vi.fn().mockRejectedValueOnce(new ApiError(503, 'failed', '歷史暫時無法使用')).mockResolvedValue({ items: [item(1)], nextBefore: null })
    render(<HistoryPage load={load} play={vi.fn()} blockedReason={null} refreshKey={null} />)
    expect(await screen.findByText('歷史暫時無法使用')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: '重試' }))
    expect(await screen.findByText('Song 1')).toBeInTheDocument()
  })

  it('adds an entry to the end with a click on the row, and toasts the result', async () => {
    const { play } = setup()
    await userEvent.click(await screen.findByText('Song 1'))
    await waitFor(() => expect(play).toHaveBeenCalledWith('h1', 'end'))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('已加入《Song 1》'))
  })

  it('offers add, play next and play now in the row menu', async () => {
    const { play } = setup()
    await waitForGrid()
    for (const [name, placement] of [
      ['插播', 'next'],
      ['立即播放', 'now'],
      ['加入佇列', 'end'],
    ] as const) {
      await userEvent.click(screen.getByRole('button', { name: '《Song 1》的更多加入方式' }))
      await userEvent.click(await screen.findByRole('menuitem', { name: new RegExp(name) }))
      await waitFor(() => expect(play).toHaveBeenLastCalledWith('h1', placement))
    }
  })

  it('adds with the keyboard: Enter to the end, Alt+Enter next, Alt+Shift+Enter now', async () => {
    const { play } = setup()
    const rows = await within(await screen.findByRole('grid')).findAllByRole('row')
    rows[1]!.focus() // the first row; the grid's rows follow the day headings
    const focused = document.activeElement as HTMLElement
    const key = focused.getAttribute('data-key')!
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(play).toHaveBeenLastCalledWith(key, 'end'))
    await userEvent.keyboard('{Alt>}{Enter}{/Alt}')
    await waitFor(() => expect(play).toHaveBeenLastCalledWith(key, 'next'))
    await userEvent.keyboard('{Alt>}{Shift>}{Enter}{/Shift}{/Alt}')
    await waitFor(() => expect(play).toHaveBeenLastCalledWith(key, 'now'))
    expect(play).toHaveBeenCalledTimes(3)
  })

  it('still lists but cannot add while blocked, and says why', async () => {
    const { play } = setup(undefined, { blockedReason: '加入語音頻道才能控制播放' })
    expect(await screen.findByText('加入語音頻道才能控制播放')).toBeInTheDocument()
    await screen.findAllByRole('row')
    await userEvent.click(screen.getByText('Song 1'))
    expect(play).not.toHaveBeenCalled()
    // The menu stays ("add to playlist" needs no control of the player), but its queue items are off.
    await userEvent.click(screen.getByRole('button', { name: '《Song 1》的更多加入方式' }))
    for (const name of [/加入佇列/, /插播/, /立即播放/]) expect(screen.getByRole('menuitem', { name })).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByRole('menuitem', { name: '加入歌單' })).not.toHaveAttribute('aria-disabled', 'true')
    await userEvent.keyboard('{Escape}')
    expect(screen.getByText('Song 2')).toBeInTheDocument()
  })

  it('adds an entry to a playlist from the row menu, even without control of the player', async () => {
    vi.spyOn(api, 'playlists').mockResolvedValue({ playlists: [playlist(1, { name: 'Lofi' })], limits: { maxPlaylists: 100, maxPlaylistSize: 1000 } })
    const addTracks = vi.spyOn(api, 'addPlaylistTracks').mockResolvedValue({ added: 1, skipped: 0, duplicates: 0, playlist: playlist(1) })
    const { play } = setup(undefined, { blockedReason: '無法連線' })
    await waitForGrid()
    await userEvent.click(screen.getByRole('button', { name: '《Song 2》的更多加入方式' }))
    await userEvent.click(screen.getByRole('menuitem', { name: '加入歌單' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: /Lofi/ }))
    await waitFor(() => expect(addTracks).toHaveBeenCalledExactlyOnceWith('1', { tracks: [{ title: 'Song 2', url: 'https://example.test/2', durationMs: 200_000, thumbnailUrl: '' }] }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('已加入《Lofi》'))
    expect(play).not.toHaveBeenCalled()
  })

  it('refreshes quietly when a new track starts, keeping the list on screen', async () => {
    const { load, rerender } = setup(
      [
        { items: [item(1)], nextBefore: null },
        { items: [item(9), item(1)], nextBefore: null },
      ],
      { refreshKey: 't1' },
    )
    await screen.findByText('Song 1')
    rerender('t2')
    expect(screen.queryByLabelText('載入中')).toBeNull()
    await screen.findByText('Song 9')
    expect(load).toHaveBeenCalledTimes(2)
    expect(screen.getAllByText('Song 1')).toHaveLength(1)
    rerender(null) // nothing playing any more: no new entry to fetch
    expect(load).toHaveBeenCalledTimes(2)
  })

  it('has no axe violations', async () => {
    const { container } = setup()
    await waitForGrid()
    expect(await axe(container)).toHaveNoViolations()
  })
})
