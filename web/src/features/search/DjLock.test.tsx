import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Placement, PlayResult } from '@/api/client.ts'
import { track } from '@/test/fixtures.ts'
import type { SearchResult } from '@/types.ts'
import { SearchPanel } from './SearchPanel.tsx'
import { createSearchCache } from './searchCache.ts'
import { queuedKeys } from './trackKey.ts'

vi.mock('@/ui/Toast.tsx', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/ui/Toast.tsx')>()),
  toast: { message: vi.fn(), success: vi.fn(), error: vi.fn() },
}))

const RESULTS: SearchResult[] = [{ id: 'r1', title: 'Result 1', url: 'https://example.test/r1', durationMs: 200_000, channel: 'Channel 1' }]

// See SearchPanel.test.tsx: jsdom noise from React Aria's virtual focus, not a real failure.
const swallowActNoise = (e: ErrorEvent) => /Should not already be working/.test(e.message) && e.preventDefault()
beforeAll(() => window.addEventListener('error', swallowActNoise))
afterAll(() => window.removeEventListener('error', swallowActNoise))
beforeEach(() => localStorage.clear())

async function setup(djLocked: boolean) {
  const add = vi.fn(async (_q: string, _p?: Placement): Promise<PlayResult | undefined> => ({ track: track(1), position: 1, added: 1, skipped: 0 }))
  render(<SearchPanel variant="palette" djLocked={djLocked} cache={createSearchCache()} search={async () => RESULTS} add={add} queued={queuedKeys(null, [])} blockedReason={null} onEscape={vi.fn()} />)
  const user = userEvent.setup()
  await user.type(screen.getByRole('searchbox', { name: '搜尋歌曲或貼上網址' }), 'lofi')
  await user.keyboard('{Enter}')
  await screen.findAllByRole('option')
  await waitFor(() => expect(screen.getAllByRole('option')[0]).toHaveAttribute('data-focused'))
  return { add, user }
}

describe('search when DJ mode locks the viewer out', () => {
  it('still adds to the end with Enter', async () => {
    const { add, user } = await setup(true)
    await user.keyboard('{Enter}')
    await waitFor(() => expect(add).toHaveBeenCalledWith('https://example.test/r1'))
  })

  it('ignores Alt+Enter (play next) and Alt+Shift+Enter (play now)', async () => {
    const { add, user } = await setup(true)
    await user.keyboard('{Alt>}{Enter}{/Alt}')
    await user.keyboard('{Alt>}{Shift>}{Enter}{/Shift}{/Alt}')
    expect(add).not.toHaveBeenCalled()
  })

  it('hides the Alt hints from the footer', async () => {
    await setup(true)
    expect(screen.queryByText('插播')).toBeNull()
    expect(screen.queryByText('立即播放')).toBeNull()
  })

  it('plays next on Alt+Enter for a DJ, with the hint shown', async () => {
    const { add, user } = await setup(false)
    expect(screen.getByText('插播')).toBeInTheDocument()
    await user.keyboard('{Alt>}{Enter}{/Alt}')
    await waitFor(() => expect(add).toHaveBeenCalledWith('https://example.test/r1', 'next'))
  })
})
