import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { useGlobalShortcuts } from '@/app/useGlobalShortcuts.ts'
import { fakeActions, playerState } from '@/test/fixtures.ts'
import { track } from '@/test/fixtures.ts'
import type { SearchResult } from '@/types.ts'
import { SearchPanel } from './SearchPanel.tsx'
import { createSearchCache } from './searchCache.ts'
import { queuedKeys } from './trackKey.ts'

const RESULTS: SearchResult[] = [{ id: 'r1', title: 'Result 1', url: 'https://example.test/r1', durationMs: 200_000, channel: 'Channel 1' }]

// See SearchPanel.test.tsx: jsdom noise from React Aria's virtual focus, not a real failure.
const swallowActNoise = (e: ErrorEvent) => /Should not already be working/.test(e.message) && e.preventDefault()
beforeAll(() => window.addEventListener('error', swallowActNoise))
afterAll(() => window.removeEventListener('error', swallowActNoise))
beforeEach(() => localStorage.clear())

function Harness({ actions }: { actions: ReturnType<typeof fakeActions> }) {
  useGlobalShortcuts({
    player: playerState(),
    blocked: false,
    hasTrack: true,
    modalOpen: false,
    actions,
    onToggleFullscreen: vi.fn(),
    onToggleHelp: vi.fn(),
    onOpenSearch: vi.fn(),
    onGoHome: vi.fn(),
    onGoQueue: vi.fn(),
    onGoSearch: vi.fn(),
    onGoHistory: vi.fn(),
    onGoPlaylists: vi.fn(),
    onGoCharts: vi.fn(),
  })
  return (
    <SearchPanel
      variant="palette"
      cache={createSearchCache()}
      search={async () => RESULTS}
      add={async () => ({ track: track(1), position: 1, added: 1, skipped: 0 })}
      queued={queuedKeys(null, [])}
      blockedReason={null}
      onEscape={vi.fn()}
    />
  )
}

// Autocomplete forwards each keydown of the input as a cloned event dispatched on the collection;
// the global handler used to take that clone for a shortcut and cancel the real keystroke.
describe('shortcut letters typed into the search input', () => {
  it.each([
    ['recent searches shown', true],
    ['no collection rendered', false],
  ])('are typed, not run as shortcuts (%s)', async (_name, withRecent) => {
    if (withRecent) localStorage.setItem('dcdj:recent-searches', JSON.stringify(['jazz', 'lofi']))
    const actions = fakeActions()
    render(<Harness actions={actions} />)
    if (withRecent) expect(screen.getAllByRole('option')).toHaveLength(2)
    const input = screen.getByRole('searchbox', { name: '搜尋歌曲或貼上網址' })
    const user = userEvent.setup()
    await user.click(input)
    await user.keyboard('smlf ')
    expect(input).toHaveValue('smlf ')
    expect(actions.shuffle).not.toHaveBeenCalled()
    expect(actions.setLoop).not.toHaveBeenCalled()
    expect(actions.togglePause).not.toHaveBeenCalled()
  })

  it('still reach the global handler from a forwarded event when no field has focus', async () => {
    const actions = fakeActions()
    render(<Harness actions={actions} />)
    await userEvent.keyboard('s')
    expect(actions.shuffle).toHaveBeenCalledTimes(1)
  })
})
