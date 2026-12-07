import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { axe } from 'vitest-axe'
import { describe, expect, it, vi } from 'vitest'
import { fakeActions, playerState } from '@/test/fixtures.ts'
import { FullScreenPlayer } from './FullScreenPlayer.tsx'
import { PlayerBar } from './PlayerBar.tsx'

const REASON = '只有 DJ 可以操作'
const OTHERS = '只有 DJ 可以操作別人點的歌'

function bar(props: { djLocked?: boolean; canSkip?: boolean; disabled?: boolean } = {}) {
  const actions = fakeActions()
  const view = render(<PlayerBar player={playerState()} disabled={props.disabled ?? false} actions={actions} djLocked={props.djLocked} canSkip={props.canSkip} onExpand={vi.fn()} />)
  return { ...view, actions }
}

describe('player bar when DJ mode locks the viewer out', () => {
  it('turns shuffle, loop and the seek bar off, keeping play/pause, previous and skip of an own track', async () => {
    const { actions } = bar({ djLocked: true })
    expect(screen.getByRole('button', { name: '隨機排序' })).toBeDisabled()
    expect(screen.getByRole('button', { name: /循環模式/ })).toBeDisabled()
    expect(screen.getByRole('button', { name: '自動播放' })).toBeDisabled()
    expect(screen.getByRole('slider', { name: '播放進度' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '暫停' })).toBeEnabled()
    expect(screen.getByRole('button', { name: '上一首' })).toBeEnabled()
    expect(screen.getByRole('button', { name: '下一首' })).toBeEnabled()
    await userEvent.click(screen.getByRole('button', { name: '暫停' }))
    await userEvent.click(screen.getByRole('button', { name: '上一首' }))
    await userEvent.click(screen.getByRole('button', { name: '下一首' }))
    expect(actions.togglePause).toHaveBeenCalledOnce()
    expect(actions.previous).toHaveBeenCalledOnce()
    expect(actions.skip).toHaveBeenCalledOnce()
  })

  it('names the reason on each locked control (a focusable group that carries the tooltip)', () => {
    bar({ djLocked: true })
    // autoplay, shuffle, loop and seek bar
    expect(screen.getAllByRole('group', { name: REASON })).toHaveLength(4)
    expect(within(screen.getAllByRole('group', { name: REASON })[0]!).getByRole('button', { name: '隨機排序' })).toBeDisabled()
    expect(within(screen.getAllByRole('group', { name: REASON })[3]!).getByRole('button', { name: '自動播放' })).toBeDisabled()
  })

  it('explains the reason on keyboard focus with a tooltip', async () => {
    bar({ djLocked: true })
    await userEvent.tab() // the cover/title button
    const shuffleGroup = screen.getAllByRole('group', { name: REASON })[0]!
    shuffleGroup.focus()
    expect(await screen.findByRole('tooltip')).toHaveTextContent(REASON)
  })

  it('turns skip off, with its own reason, when the current track is somebody else\'s', () => {
    const { actions } = bar({ djLocked: true, canSkip: false })
    expect(screen.getByRole('button', { name: '下一首' })).toBeDisabled()
    expect(screen.getByRole('group', { name: OTHERS })).toBeInTheDocument()
    expect(actions.skip).not.toHaveBeenCalled()
  })

  it('does not add DJ reasons when no restriction applies', () => {
    bar()
    expect(screen.queryByRole('group', { name: REASON })).toBeNull()
    expect(screen.getByRole('button', { name: '隨機排序' })).toBeEnabled()
  })

  it('stays quiet about DJ when the viewer is blocked for another reason (the banner explains that)', () => {
    bar({ djLocked: true, disabled: true })
    expect(screen.queryByRole('group', { name: REASON })).toBeNull()
    expect(screen.getByRole('button', { name: '隨機排序' })).toBeDisabled()
  })

  it('has no axe violations while locked', async () => {
    const { container } = bar({ djLocked: true, canSkip: false })
    expect(await axe(container)).toHaveNoViolations()
  })
})

describe('full-screen player when DJ mode locks the viewer out', () => {
  function full(props: { djLocked?: boolean; canSkip?: boolean } = {}) {
    const actions = fakeActions()
    const view = render(<FullScreenPlayer player={playerState()} disabled={false} actions={actions} djLocked={props.djLocked} canSkip={props.canSkip} onClose={vi.fn()} upNext={null} />)
    return { ...view, actions }
  }

  it('locks shuffle, loop and seek, keeps play/pause and previous', () => {
    full({ djLocked: true })
    expect(screen.getByRole('button', { name: '隨機排序' })).toBeDisabled()
    expect(screen.getByRole('button', { name: /循環模式/ })).toBeDisabled()
    expect(screen.getByRole('slider', { name: '播放進度' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '暫停' })).toBeEnabled()
    expect(screen.getByRole('button', { name: '上一首' })).toBeEnabled()
    expect(screen.getAllByRole('group', { name: REASON }).length).toBeGreaterThanOrEqual(3)
  })

  it('locks skip on somebody else\'s track', () => {
    full({ djLocked: true, canSkip: false })
    expect(screen.getByRole('button', { name: '下一首' })).toBeDisabled()
  })
})
