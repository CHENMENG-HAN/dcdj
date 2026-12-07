import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fakeActions, playerState } from '@/test/fixtures.ts'
import { useGlobalShortcuts, type ShortcutContext } from './useGlobalShortcuts.ts'

function Harness({ context }: { context: ShortcutContext }) {
  useGlobalShortcuts(context)
  return (
    <>
      <input aria-label="field" />
      <div role="grid" aria-label="list">
        <div role="row" tabIndex={0}>
          row
        </div>
      </div>
    </>
  )
}

function setup(overrides: Partial<ShortcutContext> = {}) {
  const actions = fakeActions()
  const onToggleFullscreen = vi.fn()
  const onToggleHelp = vi.fn()
  const onOpenSearch = vi.fn()
  const onGoHome = vi.fn()
  const onGoQueue = vi.fn()
  const onGoSearch = vi.fn()
  const onGoHistory = vi.fn()
  const onGoPlaylists = vi.fn()
  const onGoCharts = vi.fn()
  const context: ShortcutContext = {
    player: playerState(),
    blocked: false,
    hasTrack: true,
    modalOpen: false,
    actions,
    onToggleFullscreen,
    onToggleHelp,
    onOpenSearch,
    onGoHome,
    onGoQueue,
    onGoSearch,
    onGoHistory,
    onGoPlaylists,
    onGoCharts,
    ...overrides,
  }
  const view = render(<Harness context={context} />)
  return {
    actions,
    onToggleFullscreen,
    onToggleHelp,
    onOpenSearch,
    onGoHome,
    onGoQueue,
    onGoSearch,
    onGoHistory,
    onGoPlaylists,
    onGoCharts,
    rerender: (next: Partial<ShortcutContext>) => view.rerender(<Harness context={{ ...context, ...next }} />),
  }
}

afterEach(() => vi.restoreAllMocks())

describe('global shortcuts', () => {
  it('during a quiz game no playback key works, and G Z opens the quiz', async () => {
    const onGoQuiz = vi.fn()
    const { actions } = setup({ quizLock: true, onGoQuiz })
    await userEvent.keyboard(' ')
    await userEvent.keyboard('{Shift>}{ArrowRight}{/Shift}')
    await userEvent.keyboard('s')
    expect(actions.togglePause).not.toHaveBeenCalled()
    expect(actions.skip).not.toHaveBeenCalled()
    expect(actions.shuffle).not.toHaveBeenCalled()
    await userEvent.keyboard('gz')
    expect(onGoQuiz).toHaveBeenCalledOnce()
  })

  it('plays/pauses with Space and skips or goes to the previous track with Shift+arrows', async () => {
    const { actions } = setup()
    await userEvent.keyboard(' ')
    expect(actions.togglePause).toHaveBeenCalledOnce()
    await userEvent.keyboard('{Shift>}{ArrowRight}{/Shift}')
    expect(actions.skip).toHaveBeenCalledOnce()
    await userEvent.keyboard('{Shift>}{ArrowLeft}{/Shift}')
    expect(actions.previous).toHaveBeenCalledOnce()
    expect(actions.seek).not.toHaveBeenCalled()
  })

  it('seeks 10 seconds with the arrows, kept inside the track', async () => {
    const { actions, rerender } = setup({ player: playerState({ positionMs: 42_000 }) })
    await userEvent.keyboard('{ArrowRight}')
    expect(actions.seek).toHaveBeenLastCalledWith(52_000)
    await userEvent.keyboard('{ArrowLeft}')
    expect(actions.seek).toHaveBeenLastCalledWith(32_000)
    rerender({ player: playerState({ positionMs: 5_000 }) })
    await userEvent.keyboard('{ArrowLeft}')
    expect(actions.seek).toHaveBeenLastCalledWith(0)
    rerender({ player: playerState({ positionMs: 229_000 }) })
    await userEvent.keyboard('{ArrowRight}')
    expect(actions.seek).toHaveBeenLastCalledWith(231_000)
  })

  it('shuffles with S and cycles the loop mode with L', async () => {
    const { actions, rerender } = setup()
    await userEvent.keyboard('s')
    expect(actions.shuffle).toHaveBeenCalledOnce()
    await userEvent.keyboard('l')
    expect(actions.setLoop).toHaveBeenLastCalledWith('track')
    rerender({ player: playerState({ loop: 'track' }) })
    await userEvent.keyboard('l')
    expect(actions.setLoop).toHaveBeenLastCalledWith('queue')
    rerender({ player: playerState({ loop: 'queue' }) })
    await userEvent.keyboard('l')
    expect(actions.setLoop).toHaveBeenLastCalledWith('off')
  })

  it('toggles autoplay with A, from what the player says', async () => {
    const { actions, rerender } = setup()
    await userEvent.keyboard('a')
    expect(actions.setAutoplay).toHaveBeenLastCalledWith(true)
    rerender({ player: playerState({ autoplay: true }) })
    await userEvent.keyboard('a')
    expect(actions.setAutoplay).toHaveBeenLastCalledWith(false)
  })

  it('does not toggle autoplay while typing, when blocked, or with a modifier', async () => {
    const { actions, rerender } = setup()
    await userEvent.click(document.querySelector('input')!)
    await userEvent.keyboard('a')
    expect(actions.setAutoplay).not.toHaveBeenCalled()
    ;(document.activeElement as HTMLElement).blur()
    await userEvent.keyboard('{Control>}a{/Control}')
    expect(actions.setAutoplay).not.toHaveBeenCalled()
    rerender({ blocked: true })
    await userEvent.keyboard('a')
    expect(actions.setAutoplay).not.toHaveBeenCalled()
  })

  it('toggles full screen with F and the help panel with ?', async () => {
    const { onToggleFullscreen, onToggleHelp } = setup()
    await userEvent.keyboard('f')
    expect(onToggleFullscreen).toHaveBeenCalledOnce()
    await userEvent.keyboard('?')
    expect(onToggleHelp).toHaveBeenCalledOnce()
  })

  it('ignores keys typed into a text field', async () => {
    const { actions, onToggleFullscreen } = setup()
    await userEvent.click(document.querySelector('input')!)
    await userEvent.keyboard(' sf{ArrowRight}')
    expect(actions.togglePause).not.toHaveBeenCalled()
    expect(actions.shuffle).not.toHaveBeenCalled()
    expect(actions.seek).not.toHaveBeenCalled()
    expect(onToggleFullscreen).not.toHaveBeenCalled()
  })

  it('leaves plain arrows to a focused list, but not Shift+arrows or other keys', async () => {
    const { actions } = setup()
    await userEvent.click(screen.getByRole('row'))
    await userEvent.keyboard('{ArrowUp}{ArrowDown}{ArrowLeft}{ArrowRight}')
    expect(actions.seek).not.toHaveBeenCalled()
    await userEvent.keyboard('{Shift>}{ArrowRight}{/Shift}')
    expect(actions.skip).toHaveBeenCalledOnce()
    await userEvent.keyboard('s')
    expect(actions.shuffle).toHaveBeenCalledOnce()
  })

  it('ignores combinations with Ctrl or Meta', async () => {
    const { actions } = setup()
    await userEvent.keyboard('{Control>}s{/Control}')
    await userEvent.keyboard('{Meta>}l{/Meta}')
    expect(actions.shuffle).not.toHaveBeenCalled()
    expect(actions.setLoop).not.toHaveBeenCalled()
  })

  it('only lets F and ? through while controls are blocked', async () => {
    const { actions, onToggleFullscreen, onToggleHelp } = setup({ blocked: true })
    await userEvent.keyboard(' sl{ArrowRight}')
    expect(actions.togglePause).not.toHaveBeenCalled()
    expect(actions.shuffle).not.toHaveBeenCalled()
    expect(actions.setLoop).not.toHaveBeenCalled()
    expect(actions.seek).not.toHaveBeenCalled()
    await userEvent.keyboard('f?')
    expect(onToggleFullscreen).toHaveBeenCalledOnce()
    expect(onToggleHelp).toHaveBeenCalledOnce()
  })

  it('does not seek or pause when nothing is playing', async () => {
    const { actions } = setup({ hasTrack: false, player: playerState({ current: null }) })
    await userEvent.keyboard(' {ArrowRight}')
    expect(actions.togglePause).not.toHaveBeenCalled()
    expect(actions.seek).not.toHaveBeenCalled()
  })

  it('leaves everything but ? alone while a modal is open', async () => {
    const { actions, onToggleHelp } = setup({ modalOpen: true })
    await userEvent.keyboard('s')
    expect(actions.shuffle).not.toHaveBeenCalled()
    await userEvent.keyboard('?')
    expect(onToggleHelp).toHaveBeenCalledOnce()
  })

  it('opens search with / and Ctrl+K, even with nothing playing or while controls are blocked', async () => {
    const { onOpenSearch } = setup({ blocked: true, hasTrack: false })
    await userEvent.keyboard('/')
    await userEvent.keyboard('{Control>}k{/Control}')
    expect(onOpenSearch).toHaveBeenCalledTimes(2)
  })

  it('does not open search from a text field, or while a modal (the palette itself) is open', async () => {
    const { onOpenSearch, rerender } = setup()
    await userEvent.click(document.querySelector('input')!)
    await userEvent.keyboard('/{Control>}k{/Control}')
    expect(onOpenSearch).not.toHaveBeenCalled()
    await userEvent.click(document.body)
    rerender({ modalOpen: true })
    await userEvent.keyboard('/{Control>}k{/Control}')
    expect(onOpenSearch).not.toHaveBeenCalled()
  })

  it('goes to the queue with G then Q and to search with G then S', async () => {
    const { onGoQueue, onGoSearch, actions } = setup()
    await userEvent.keyboard('gq')
    expect(onGoQueue).toHaveBeenCalledOnce()
    await userEvent.keyboard('gs')
    expect(onGoSearch).toHaveBeenCalledOnce()
    expect(actions.shuffle).not.toHaveBeenCalled() // the S of G S is not shuffle
  })

  it('goes to the home page with G then O', async () => {
    const { onGoHome, actions } = setup()
    await userEvent.keyboard('go')
    expect(onGoHome).toHaveBeenCalledOnce()
    expect(actions.shuffle).not.toHaveBeenCalled()
  })

  it('goes to the history page with G then H', async () => {
    const { onGoHistory, actions } = setup()
    await userEvent.keyboard('gh')
    expect(onGoHistory).toHaveBeenCalledOnce()
    expect(actions.shuffle).not.toHaveBeenCalled()
  })

  it('goes to the charts page with G then C', async () => {
    const { onGoCharts, actions } = setup()
    await userEvent.keyboard('gc')
    expect(onGoCharts).toHaveBeenCalledOnce()
    expect(actions.shuffle).not.toHaveBeenCalled()
  })

  it('goes to the playlists page with G then P', async () => {
    const { onGoPlaylists, actions } = setup()
    await userEvent.keyboard('gp')
    expect(onGoPlaylists).toHaveBeenCalledOnce()
    expect(actions.shuffle).not.toHaveBeenCalled()
  })

  it('needs the second key within a second, and a lone S still shuffles', async () => {
    let now = 10_000
    vi.spyOn(Date, 'now').mockImplementation(() => now)
    const { onGoQueue, onGoSearch, actions } = setup()
    await userEvent.keyboard('g')
    now += 1_001
    await userEvent.keyboard('q')
    expect(onGoQueue).not.toHaveBeenCalled()
    await userEvent.keyboard('s')
    expect(actions.shuffle).toHaveBeenCalledOnce()
    await userEvent.keyboard('g')
    now += 999
    await userEvent.keyboard('s')
    expect(onGoSearch).toHaveBeenCalledOnce()
  })

  it('forgets a G when another key comes first, and ignores sequences in text fields and modals', async () => {
    const { onGoQueue, rerender } = setup()
    await userEvent.keyboard('gxq')
    expect(onGoQueue).not.toHaveBeenCalled()
    await userEvent.click(document.querySelector('input')!)
    await userEvent.keyboard('gq')
    expect(onGoQueue).not.toHaveBeenCalled()
    await userEvent.click(document.body)
    rerender({ modalOpen: true })
    await userEvent.keyboard('gq')
    expect(onGoQueue).not.toHaveBeenCalled()
  })
})
