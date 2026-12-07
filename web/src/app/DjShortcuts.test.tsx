import { render } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { fakeActions, playerState } from '@/test/fixtures.ts'
import { useGlobalShortcuts, type ShortcutContext } from './useGlobalShortcuts.ts'

function Harness({ context }: { context: ShortcutContext }) {
  useGlobalShortcuts(context)
  return null
}

function setup(overrides: Partial<ShortcutContext> = {}) {
  const actions = fakeActions()
  const context: ShortcutContext = {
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
    ...overrides,
  }
  const view = render(<Harness context={context} />)
  return { actions, context, unmount: view.unmount }
}

describe('shortcuts when DJ mode locks the viewer out', () => {
  it('does nothing for shuffle, loop, autoplay and seek', async () => {
    const { actions } = setup({ djLocked: true })
    const keys = ['s', 'l', 'a', '{ArrowLeft}', '{ArrowRight}']
    for (const key of keys) await userEvent.keyboard(key)
    expect(actions.shuffle).not.toHaveBeenCalled()
    expect(actions.setLoop).not.toHaveBeenCalled()
    expect(actions.setAutoplay).not.toHaveBeenCalled()
    expect(actions.seek).not.toHaveBeenCalled()
  })

  it('still plays/pauses, goes to the previous track and toggles full screen', async () => {
    const { actions, context } = setup({ djLocked: true })
    await userEvent.keyboard(' ')
    await userEvent.keyboard('{Shift>}{ArrowLeft}{/Shift}')
    await userEvent.keyboard('f')
    expect(actions.togglePause).toHaveBeenCalledOnce()
    expect(actions.previous).toHaveBeenCalledOnce()
    expect(context.onToggleFullscreen).toHaveBeenCalledOnce()
  })

  it('skips the viewer own (or Autoplay) track, but not somebody else one', async () => {
    const own = setup({ djLocked: true, canSkip: true })
    await userEvent.keyboard('{Shift>}{ArrowRight}{/Shift}')
    expect(own.actions.skip).toHaveBeenCalledOnce()
    own.unmount()
    const other = setup({ djLocked: true, canSkip: false })
    await userEvent.keyboard('{Shift>}{ArrowRight}{/Shift}')
    expect(other.actions.skip).not.toHaveBeenCalled()
  })

  it('leaves every shortcut working for a DJ', async () => {
    const { actions } = setup({ djLocked: false, canSkip: true })
    await userEvent.keyboard('s')
    await userEvent.keyboard('{ArrowRight}')
    expect(actions.shuffle).toHaveBeenCalledOnce()
    expect(actions.seek).toHaveBeenCalledOnce()
  })
})
