import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { axe } from 'vitest-axe'
import { describe, expect, it, vi } from 'vitest'
import { canManageTrack } from '@/lib/requester.ts'
import { fakeActions, playerState, track } from '@/test/fixtures.ts'
import type { Track } from '@/types.ts'
import { QueueList } from './QueueList.tsx'
import { QueuePage } from './QueuePage.tsx'
import { ResumeBanner } from '@/ui/index.ts'
import { Requester } from '@/ui/index.ts'

const OTHERS = '只有 DJ 可以操作別人點的歌'
const REASON = '只有 DJ 可以操作'

const mine = track(1, { requestedBy: { id: 'me', name: 'Me' } })
const theirs = track(2, { requestedBy: { id: 'u2', name: 'Other' } })
const auto = track(3, { requestedBy: { id: 'autoplay', name: 'Autoplay' } })
const queue: Track[] = [mine, theirs, auto]

const viewer = (dj: boolean) => ({ dj, userId: 'me' })
const canManage = (dj: boolean) => (t: Track) => canManageTrack(t, viewer(dj))

describe('canManageTrack', () => {
  it('lets a DJ touch anything, and everyone else only their own tracks and Autoplay\'s', () => {
    expect([mine, theirs, auto].map((t) => canManageTrack(t, viewer(true)))).toEqual([true, true, true])
    expect([mine, theirs, auto].map((t) => canManageTrack(t, viewer(false)))).toEqual([true, false, true])
  })
})

function list(dj: boolean, onRemove = vi.fn(async () => true), onMove = vi.fn(async () => true), onJump = vi.fn(async () => true)) {
  const view = render(<QueueList queue={queue} disabled={false} canManage={canManage(dj)} onRemove={onRemove} onMove={onMove} onJump={onJump} aria-label="接下來" />)
  return { ...view, onRemove, onMove, onJump }
}

describe('QueueList when DJ mode locks the viewer out', () => {
  it('turns off remove and the playback items of the row menu on somebody else\'s track only, and says why', async () => {
    list(false)
    expect(screen.getByRole('button', { name: '從佇列移除《Song 1》' })).toBeEnabled()
    expect(screen.getByRole('button', { name: '從佇列移除《Song 2》' })).toBeDisabled()
    // The row menu stays ("add to playlist" is the viewer's own business): its playback items go off.
    await userEvent.click(screen.getByRole('button', { name: '《Song 2》的更多操作' }))
    expect(screen.getByRole('menuitem', { name: '立即播放' })).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByRole('menuitem', { name: '加入歌單' })).not.toHaveAttribute('aria-disabled', 'true')
    await userEvent.keyboard('{Escape}')
    // An Autoplay track is fair game.
    expect(screen.getByRole('button', { name: '從佇列移除《Song 3》' })).toBeEnabled()
    expect(screen.getAllByRole('group', { name: OTHERS })).toHaveLength(1)
  })

  it('leaves everything on for a DJ', () => {
    list(true)
    for (const n of [1, 2, 3]) expect(screen.getByRole('button', { name: `從佇列移除《Song ${n}》` })).toBeEnabled()
    expect(screen.queryByRole('group', { name: OTHERS })).toBeNull()
  })

  it('has no drag handle on a locked row (others keep theirs)', () => {
    list(false)
    const rows = screen.getAllByRole('row')
    expect(rows[0]!.querySelector('[slot="drag"]:not([hidden])')).not.toBeNull()
    expect(rows[1]!.querySelector('[slot="drag"]:not([hidden])')).toBeNull()
  })

  it('removes the viewer\'s own track', async () => {
    const { onRemove } = list(false)
    await userEvent.click(screen.getByRole('button', { name: '從佇列移除《Song 1》' }))
    expect(onRemove).toHaveBeenCalledWith(1, 't1')
  })

  it('ignores Delete and Ctrl+Arrow on somebody else\'s track, without calling the server', async () => {
    const { onRemove, onMove } = list(false)
    screen.getAllByRole('row')[1]!.focus()
    await userEvent.keyboard('{Delete}')
    await userEvent.keyboard('{Control>}{ArrowDown}{/Control}')
    await userEvent.keyboard('{Control>}{ArrowUp}{/Control}')
    expect(onRemove).not.toHaveBeenCalled()
    expect(onMove).not.toHaveBeenCalled()
  })

  it('still reorders the viewer\'s own track with Ctrl+Arrow, and deletes it with Delete', async () => {
    const { onRemove, onMove } = list(false)
    screen.getAllByRole('row')[0]!.focus()
    await userEvent.keyboard('{Control>}{ArrowDown}{/Control}')
    await waitFor(() => expect(onMove).toHaveBeenCalledWith(1, 2, 't1'))
    await userEvent.keyboard('{Delete}')
    await waitFor(() => expect(onRemove).toHaveBeenCalled())
  })

  it('has no axe violations', async () => {
    const { container } = list(false)
    expect(await axe(container)).toHaveNoViolations()
  })
})

describe('QueuePage and the saved-queue banner when DJ mode locks the viewer out', () => {
  it('turns off Clear queue, with the reason', () => {
    const actions = fakeActions()
    render(<QueuePage player={playerState({ queue })} disabled={false} djLocked onRemove={actions.remove} onClear={actions.clear} canManage={canManage(false)} />)
    expect(screen.getByRole('button', { name: '清空佇列' })).toBeDisabled()
    expect(screen.getByRole('group', { name: REASON })).toBeInTheDocument()
  })

  it('shows Clear queue as usual to a DJ', () => {
    const actions = fakeActions()
    render(<QueuePage player={playerState({ queue })} disabled={false} onRemove={actions.remove} onClear={actions.clear} />)
    expect(screen.getByRole('button', { name: '清空佇列' })).toBeEnabled()
  })

  it('turns off both banner buttons and says why', () => {
    const saved = { count: 2, title: 'Old', thumbnailUrl: null, savedAt: new Date().toISOString() }
    render(<ResumeBanner resumable={saved} djLocked onResume={vi.fn()} onDiscard={vi.fn()} />)
    expect(screen.getByRole('button', { name: '繼續播放' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '捨棄' })).toBeDisabled()
    expect(screen.getByText(REASON)).toBeInTheDocument()
  })
})

describe('the Autoplay requester', () => {
  it('shows a sparkle and the localized name instead of an avatar and "Autoplay"', () => {
    const { container } = render(<Requester member={{ id: 'autoplay', name: 'Autoplay' }} />)
    expect(screen.getByText('自動播放')).toBeInTheDocument()
    expect(container.querySelector('[data-autoplay] svg')).not.toBeNull()
    expect(container.querySelector('img')).toBeNull()
  })

  it('shows a person as before', () => {
    const { container } = render(<Requester member={{ id: 'u1', name: 'Mei', avatarUrl: 'https://cdn.test/a.png' }} />)
    expect(screen.getByText('Mei')).toBeInTheDocument()
    expect(container.querySelector('img')).not.toBeNull()
    expect(container.querySelector('[data-autoplay]')).toBeNull()
  })

  it('appears in queue rows', () => {
    render(<QueueList queue={[auto]} disabled={false} onRemove={vi.fn()} aria-label="接下來" />)
    expect(screen.getByText('自動播放')).toBeInTheDocument()
  })

  it('has no axe violations', async () => {
    const { container } = render(<Requester member={{ id: 'autoplay', name: 'Autoplay' }} />)
    expect(await axe(container)).toHaveNoViolations()
  })
})
