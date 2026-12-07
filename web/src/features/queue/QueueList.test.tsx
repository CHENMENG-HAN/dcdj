import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { axe } from 'vitest-axe'
import { describe, expect, it, vi } from 'vitest'
import { useGlobalShortcuts } from '@/app/useGlobalShortcuts.ts'
import { fakeActions, playerState, track } from '@/test/fixtures.ts'
import type { Track } from '@/types.ts'
import { QueueList } from './QueueList.tsx'

const queue = (n: number): Track[] => Array.from({ length: n }, (_, i) => track(i + 1))

interface HostProps {
  initial: Track[]
  disabled?: boolean
  variant?: 'page' | 'compact'
  /** Server behaviour for a removal: resolves (after `gate`, if given) and then the queue loses that position. */
  remove?: (position: number, trackId: string) => Promise<unknown>
}

/** Plays the part of the session hook: removal goes to the "server", and the queue only changes when it says so. */
function Host({ initial, disabled = false, variant, remove }: HostProps) {
  const [q, setQ] = useState(initial)
  const onRemove = async (position: number, trackId: string) => {
    const result = remove ? await remove(position, trackId) : true
    if (result) setQ((cur) => cur.filter((_, i) => i !== position - 1))
    return result
  }
  return <QueueList queue={q} disabled={disabled} variant={variant} onRemove={onRemove} aria-label="接下來" />
}

describe('QueueList', () => {
  it('shows index, title, channel, requester and duration, and a named remove button per row', () => {
    render(<Host initial={queue(2)} />)
    expect(screen.getAllByRole('row')).toHaveLength(2)
    expect(screen.getByText('Song 1')).toHaveAttribute('title', 'Song 1')
    expect(screen.getByText('Channel 1')).toBeInTheDocument()
    expect(screen.getAllByText('Mei')).toHaveLength(2)
    expect(screen.getAllByText('3:51')).toHaveLength(2)
    expect(screen.getByText('1')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '從佇列移除《Song 2》' })).toBeInTheDocument()
  })

  it('has no index or requester column in the compact variant, but the same remove button', () => {
    render(<Host initial={queue(2)} variant="compact" />)
    expect(screen.queryByText('1')).toBeNull()
    expect(screen.getByText('Channel 1 · Mei 點播')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '從佇列移除《Song 1》' })).toBeInTheDocument()
  })

  it('removes with the button, sending the 1-based position, with no toast and no optimistic removal', async () => {
    const remove = vi.fn(async () => true)
    render(<Host initial={queue(3)} remove={remove} />)
    await userEvent.click(screen.getByRole('button', { name: '從佇列移除《Song 2》' }))
    expect(remove).toHaveBeenCalledExactlyOnceWith(2, 't2')
    await waitFor(() => expect(screen.queryByText('Song 2')).toBeNull())
    expect(screen.getAllByRole('row')).toHaveLength(2)
  })

  it('keeps the row, dimmed and with a pending button, until the server answers', async () => {
    let finish!: (v: boolean) => void
    const remove = vi.fn(() => new Promise<boolean>((resolve) => (finish = resolve)))
    render(<Host initial={queue(3)} remove={remove} />)
    const button = screen.getByRole('button', { name: '從佇列移除《Song 2》' })
    await userEvent.click(button)

    expect(screen.getByText('Song 2')).toBeInTheDocument()
    const row = screen.getAllByRole('row')[1]!
    expect(row.className).toContain('opacity-50')
    expect(button).toHaveAttribute('data-pending', 'true')
    expect(button.querySelector('svg')).not.toBeNull()

    // A second removal while one is in flight is ignored: the positions would be stale.
    await userEvent.click(screen.getByRole('button', { name: '從佇列移除《Song 3》' }))
    expect(remove).toHaveBeenCalledOnce()

    await act(async () => finish(true))
    await waitFor(() => expect(screen.queryByText('Song 2')).toBeNull())
    expect(screen.getAllByRole('row')[1]!.className).not.toContain('opacity-50')
  })

  it('goes back to normal when the removal fails (the hook shows the toast)', async () => {
    const remove = vi.fn(async () => undefined)
    render(<Host initial={queue(2)} remove={remove} />)
    const button = screen.getByRole('button', { name: '從佇列移除《Song 1》' })
    await userEvent.click(button)
    await waitFor(() => expect(button).not.toHaveAttribute('data-pending'))
    expect(screen.getByText('Song 1')).toBeInTheDocument()
    expect(screen.getAllByRole('row')[0]!.className).not.toContain('opacity-50')
    // and it can be tried again
    await userEvent.click(button)
    expect(remove).toHaveBeenCalledTimes(2)
  })

  it('removes the focused row with Delete and with Backspace', async () => {
    const remove = vi.fn(async () => true)
    render(<Host initial={queue(4)} remove={remove} />)
    await userEvent.tab()
    expect(screen.getAllByRole('row')[0]).toHaveFocus()
    await userEvent.keyboard('{ArrowDown}')
    await userEvent.keyboard('{Delete}')
    expect(remove).toHaveBeenLastCalledWith(2, 't2')
    await waitFor(() => expect(screen.queryByText('Song 2')).toBeNull())
    await waitFor(() => expect(screen.getAllByRole('row')[1]).toHaveFocus())
    await userEvent.keyboard('{Backspace}')
    await waitFor(() => expect(remove).toHaveBeenLastCalledWith(2, 't3'))
    await waitFor(() => expect(screen.queryByText('Song 3')).toBeNull())
  })

  it('moves focus to the row now at the same index, the last row, or the empty state', async () => {
    render(<Host initial={queue(3)} />)
    await userEvent.tab()
    await userEvent.keyboard('{ArrowDown}{Delete}') // remove Song 2
    await waitFor(() => expect(screen.getAllByRole('row')[1]).toHaveFocus())
    expect(screen.getAllByRole('row')[1]).toHaveTextContent('Song 3')

    await userEvent.keyboard('{Delete}') // remove Song 3, the last row
    await waitFor(() => expect(screen.getAllByRole('row')).toHaveLength(1))
    expect(screen.getAllByRole('row')[0]).toHaveFocus()

    await userEvent.keyboard('{Delete}') // remove the only row
    await waitFor(() => expect(screen.queryByRole('grid')).toBeNull())
    expect(screen.getByText('接下來沒有歌曲').closest('[tabindex="-1"]')).toHaveFocus()
  })

  it('moves focus after a click on the remove button too', async () => {
    render(<Host initial={queue(3)} />)
    await userEvent.click(screen.getByRole('button', { name: '從佇列移除《Song 1》' }))
    await waitFor(() => expect(screen.getAllByRole('row')[0]).toHaveFocus())
    expect(screen.getAllByRole('row')[0]).toHaveTextContent('Song 2')
  })

  it('does nothing for Enter and Space on a row', async () => {
    const remove = vi.fn(async () => true)
    render(<Host initial={queue(2)} remove={remove} />)
    await userEvent.tab()
    await userEvent.keyboard('{Enter} ')
    expect(remove).not.toHaveBeenCalled()
    expect(screen.getAllByRole('row')).toHaveLength(2)
  })

  it('moves between rows with the arrows and Home/End', async () => {
    render(<Host initial={queue(3)} />)
    await userEvent.tab()
    await userEvent.keyboard('{ArrowDown}{ArrowDown}')
    expect(screen.getAllByRole('row')[2]).toHaveFocus()
    await userEvent.keyboard('{Home}')
    expect(screen.getAllByRole('row')[0]).toHaveFocus()
    await userEvent.keyboard('{End}')
    expect(screen.getAllByRole('row')[2]).toHaveFocus()
  })

  it('does not trigger the global seek or volume shortcuts with the arrows', async () => {
    const actions = fakeActions()
    function App() {
      useGlobalShortcuts({
        player: playerState(),
        blocked: false,
        hasTrack: true,
        modalOpen: false,
        actions,
        onToggleFullscreen: () => {},
        onToggleHelp: () => {},
        onOpenSearch: () => {},
        onGoHome: () => {},
        onGoQueue: () => {},
        onGoSearch: () => {},
        onGoHistory: () => {},
        onGoPlaylists: () => {},
        onGoCharts: () => {},
      })
      return <Host initial={queue(3)} />
    }
    render(<App />)
    await userEvent.tab()
    await userEvent.keyboard('{ArrowDown}{ArrowDown}{ArrowDown}{ArrowUp}{ArrowLeft}{ArrowRight}{Home}{End}')
    expect(actions.seek).not.toHaveBeenCalled()
  })

  it('disables removing, but still lists and navigates, while blocked', async () => {
    const remove = vi.fn(async () => true)
    render(<Host initial={queue(2)} remove={remove} disabled />)
    expect(screen.getByRole('button', { name: '從佇列移除《Song 1》' })).toBeDisabled()
    await userEvent.tab()
    await userEvent.keyboard('{Delete}')
    expect(remove).not.toHaveBeenCalled()
    expect(screen.getAllByRole('row')).toHaveLength(2)
  })

  it('shows the empty state with the /play hint', () => {
    render(<Host initial={[]} />)
    expect(screen.getByText('接下來沒有歌曲')).toBeInTheDocument()
    expect(screen.getByText(/\/play/)).toBeInTheDocument()
    expect(screen.queryByRole('grid')).toBeNull()
  })

  it('shows a short empty line in the compact variant', () => {
    render(<Host initial={[]} variant="compact" />)
    expect(screen.getByText('接下來沒有歌曲')).toBeInTheDocument()
    expect(screen.queryByText(/\/play/)).toBeNull()
  })

  it('copes with the same song queued twice', async () => {
    const remove = vi.fn(async () => true)
    render(<Host initial={[track(1), track(2), track(1)]} remove={remove} />)
    await userEvent.click(screen.getAllByRole('button', { name: '從佇列移除《Song 1》' })[1]!)
    expect(remove).toHaveBeenCalledWith(3, 't1')
  })

  it('has no axe violations (list, empty, blocked, pending)', async () => {
    const view = render(<Host initial={queue(3)} />)
    expect(await axe(view.container)).toHaveNoViolations()
    view.unmount()
    const blocked = render(<Host initial={queue(3)} disabled />)
    expect(await axe(blocked.container)).toHaveNoViolations()
    blocked.unmount()
    const compact = render(<Host initial={queue(3)} variant="compact" />)
    expect(await axe(compact.container)).toHaveNoViolations()
    compact.unmount()
    const empty = render(<Host initial={[]} />)
    expect(await axe(empty.container)).toHaveNoViolations()
  })
})

describe('QueueList empty state search button', () => {
  it('offers a primary 搜尋歌曲 button that opens search', async () => {
    const onSearch = vi.fn()
    render(<QueueList queue={[]} disabled={false} onRemove={vi.fn()} onSearch={onSearch} aria-label="接下來" />)
    await userEvent.click(screen.getByRole('button', { name: '搜尋歌曲' }))
    expect(onSearch).toHaveBeenCalledOnce()
  })

  it('has no button without a handler (the full-screen panel)', () => {
    render(<QueueList queue={[]} disabled={false} onRemove={vi.fn()} aria-label="接下來" />)
    expect(screen.queryByRole('button', { name: '搜尋歌曲' })).toBeNull()
  })
})
