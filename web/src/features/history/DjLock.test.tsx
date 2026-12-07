import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { api, type HistoryPage as Page, type PlayResult } from '@/api/client.ts'
import { resetFavoritesStore } from '@/lib/favoritesStore.ts'
import type { HistoryItem } from '@/types.ts'
import { HistoryPage } from './HistoryPage.tsx'

vi.mock('@/ui/Toast.tsx', async (orig) => {
  const real = await orig<typeof import('@/ui/Toast.tsx')>()
  return { ...real, toast: { message: vi.fn(), success: vi.fn(), error: vi.fn() } }
})

const entry: HistoryItem = { id: 'h1', title: 'Song 1', url: 'https://example.test/1', durationMs: 200_000, requestedBy: { id: 'autoplay', name: 'Autoplay' }, playedAt: new Date().toISOString() }
const result: PlayResult = { track: { id: 't', title: 'Song 1', url: 'u', durationMs: 1, requestedBy: { id: 'u1', name: 'Mei' } }, position: 3, added: 1, skipped: 0 }

beforeEach(() => {
  vi.restoreAllMocks()
  vi.clearAllMocks()
  resetFavoritesStore()
})

async function setup(djLocked: boolean) {
  vi.spyOn(api, 'favorites').mockResolvedValue({ trackCount: 0, durationMs: 0, covers: [], tracks: [], limit: 1000 })
  const load = vi.fn(async (): Promise<Page> => ({ items: [entry], nextBefore: null }))
  const play = vi.fn(async (): Promise<PlayResult | undefined> => result)
  render(<HistoryPage load={load} play={play} blockedReason={null} djLocked={djLocked} refreshKey={null} />)
  const grid = await screen.findByRole('grid', { name: '播放歷史' })
  await within(grid).findAllByRole('row')
  return { play }
}

describe('history when DJ mode locks the viewer out', () => {
  it('shows an Autoplay entry with its sparkle and name', async () => {
    await setup(true)
    expect(screen.getByText('自動播放')).toBeInTheDocument()
  })

  it('turns play next and play now off in the row menu, and keeps adding to the end', async () => {
    const { play } = await setup(true)
    await userEvent.click(screen.getByRole('button', { name: '《Song 1》的更多加入方式' }))
    expect(screen.getByRole('menuitem', { name: /加入佇列/ })).toBeEnabled()
    expect(screen.getByRole('menuitem', { name: /插播/ })).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByRole('menuitem', { name: /立即播放/ })).toHaveAttribute('aria-disabled', 'true')
    await userEvent.click(screen.getByRole('menuitem', { name: /加入佇列/ }))
    await waitFor(() => expect(play).toHaveBeenCalledWith('h1', 'end'))
  })

  it('ignores Alt+Enter and Alt+Shift+Enter on a row', async () => {
    const { play } = await setup(true)
    document.querySelector<HTMLElement>('[role="row"][data-key]')!.focus()
    await userEvent.keyboard('{Alt>}{Enter}{/Alt}')
    await userEvent.keyboard('{Alt>}{Shift>}{Enter}{/Shift}{/Alt}')
    expect(play).not.toHaveBeenCalled()
  })

  it('leaves play next on for a DJ', async () => {
    const { play } = await setup(false)
    document.querySelector<HTMLElement>('[role="row"][data-key]')!.focus()
    await userEvent.keyboard('{Alt>}{Enter}{/Alt}')
    await waitFor(() => expect(play).toHaveBeenCalledWith('h1', 'next'))
  })
})
