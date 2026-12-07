import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { axe } from 'vitest-axe'
import { describe, expect, it, vi } from 'vitest'
import { useGlobalShortcuts } from '@/app/useGlobalShortcuts.ts'
import { fakeActions, playerState, track } from '@/test/fixtures.ts'
import type { Track } from '@/types.ts'
import { QueueList } from './QueueList.tsx'

const queue = (n: number): Track[] => Array.from({ length: n }, (_, i) => track(i + 1))
const titles = () => screen.getAllByRole('row').map((r) => /Song \d/.exec(r.textContent ?? '')![0])
const handles = () => screen.queryAllByRole('button', { name: /^拖曳/ })

/** What the real server does with a move, applied to a queue. */
const applyMove = (cur: Track[], from: number, to: number) => {
  const next = cur.slice()
  next.splice(to - 1, 0, ...next.splice(from - 1, 1))
  return next
}

interface HostProps {
  initial?: Track[]
  disabled?: boolean
  variant?: 'page' | 'compact'
  /** What the "server" answers; without it the host accepts and applies the move, like the real one. */
  move?: (from: number, to: number, trackId: string) => Promise<unknown>
  /** Lets a test push queues as the server would. */
  expose?: (set: (q: Track[]) => void) => void
  withMove?: boolean
}

function Host({ initial = queue(4), disabled = false, variant, move, expose, withMove = true }: HostProps) {
  const [q, setQ] = useState(initial)
  expose?.(setQ)
  const onMove = async (from: number, to: number, trackId: string) => {
    // With its own `move`, the test plays the server and pushes queues itself (via `expose`).
    if (move) return move(from, to, trackId)
    setQ((cur) => applyMove(cur, from, to))
    return true
  }
  return <QueueList queue={q} disabled={disabled} variant={variant} onRemove={vi.fn()} onMove={withMove ? onMove : undefined} aria-label="接下來" />
}

describe('QueueList reordering', () => {
  it('has a named drag handle on every row, in both variants', () => {
    const page = render(<Host />)
    expect(handles().map((h) => h.getAttribute('aria-label'))).toEqual([
      '拖曳《Song 1》調整順序',
      '拖曳《Song 2》調整順序',
      '拖曳《Song 3》調整順序',
      '拖曳《Song 4》調整順序',
    ])
    page.unmount()
    render(<Host variant="compact" />)
    expect(handles()).toHaveLength(4)
  })

  it('has no handles, and does not reorder, without onMove or while blocked', async () => {
    const view = render(<Host withMove={false} />)
    expect(handles()).toHaveLength(0)
    await userEvent.tab()
    await userEvent.keyboard('{Control>}{ArrowDown}{/Control}')
    expect(titles()).toEqual(['Song 1', 'Song 2', 'Song 3', 'Song 4'])
    view.unmount()

    const move = vi.fn(async () => true)
    render(<Host disabled move={move} />)
    expect(handles()).toHaveLength(0)
    await userEvent.tab()
    await userEvent.keyboard('{Control>}{ArrowDown}{/Control}')
    expect(move).not.toHaveBeenCalled()
    expect(titles()).toEqual(['Song 1', 'Song 2', 'Song 3', 'Song 4'])
  })

  it('Ctrl+Down moves the focused row down one place: the list reorders at once, the request has from, to and the track id', async () => {
    let finish!: (v: boolean) => void
    const move = vi.fn(() => new Promise<boolean>((resolve) => (finish = resolve)))
    render(<Host move={move} />)
    await userEvent.tab()
    await userEvent.keyboard('{Control>}{ArrowDown}{/Control}')
    expect(move).toHaveBeenCalledExactlyOnceWith(1, 2, 't1')
    // Not yet answered by the server, and the list already shows the new order, with the numbers following.
    expect(titles()).toEqual(['Song 2', 'Song 1', 'Song 3', 'Song 4'])
    expect(screen.getAllByRole('row')[1]).toHaveTextContent('2')
    await act(async () => finish(true))
    expect(titles()).toEqual(['Song 2', 'Song 1', 'Song 3', 'Song 4'])
  })

  it('keeps focus on the moved row, so the key can be pressed again', async () => {
    const move = vi.fn(async () => true)
    render(<Host move={move} />)
    await userEvent.tab()
    await userEvent.keyboard('{Control>}{ArrowDown}{/Control}')
    await waitFor(() => expect(screen.getAllByRole('row')[1]).toHaveFocus())
    expect(screen.getAllByRole('row')[1]).toHaveTextContent('Song 1')
    await userEvent.keyboard('{Control>}{ArrowDown}{/Control}')
    expect(move).toHaveBeenLastCalledWith(2, 3, 't1')
    await waitFor(() => expect(titles()).toEqual(['Song 2', 'Song 3', 'Song 1', 'Song 4']))
    await waitFor(() => expect(screen.getAllByRole('row')[2]).toHaveFocus())
    await userEvent.keyboard('{Control>}{ArrowUp}{/Control}')
    expect(move).toHaveBeenLastCalledWith(3, 2, 't1')
    await waitFor(() => expect(titles()).toEqual(['Song 2', 'Song 1', 'Song 3', 'Song 4']))
  })

  it('does nothing at the edges', async () => {
    const move = vi.fn(async () => true)
    render(<Host move={move} />)
    await userEvent.tab()
    await userEvent.keyboard('{Control>}{ArrowUp}{/Control}')
    expect(move).not.toHaveBeenCalled()
    await waitFor(() => expect(screen.getAllByRole('row')[0]).toHaveFocus())
    await userEvent.keyboard('{End}{Control>}{ArrowDown}{/Control}')
    expect(move).not.toHaveBeenCalled()
    expect(titles()).toEqual(['Song 1', 'Song 2', 'Song 3', 'Song 4'])
  })

  it('does not trigger the global shortcuts, and a plain arrow still just navigates', async () => {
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
      return <Host />
    }
    render(<App />)
    await userEvent.tab()
    await userEvent.keyboard('{Control>}{ArrowDown}{ArrowUp}{/Control}')
    expect(actions.seek).not.toHaveBeenCalled()
    await waitFor(() => expect(screen.getAllByRole('row')[0]).toHaveFocus())
    const before = titles()
    await userEvent.keyboard('{ArrowDown}')
    expect(titles()).toEqual(before)
    await waitFor(() => expect(screen.getAllByRole('row')[1]).toHaveFocus())
  })

  it('reverts to the server order when the move fails', async () => {
    const move = vi.fn(async () => undefined)
    render(<Host move={move} />)
    await userEvent.tab()
    await userEvent.keyboard('{Control>}{ArrowDown}{/Control}')
    expect(move).toHaveBeenCalledOnce()
    await waitFor(() => expect(titles()).toEqual(['Song 1', 'Song 2', 'Song 3', 'Song 4']))
  })

  it('the server wins: a queue that is not our move replaces the local order', async () => {
    let finish!: (v: boolean) => void
    let push!: (q: Track[]) => void
    render(<Host move={() => new Promise<boolean>((resolve) => (finish = resolve))} expose={(set) => (push = set)} />)
    await userEvent.tab()
    await userEvent.keyboard('{Control>}{ArrowDown}{/Control}')
    expect(titles()).toEqual(['Song 2', 'Song 1', 'Song 3', 'Song 4'])
    // Someone else reorders (or a track ended) before the server answers ours.
    act(() => push([track(4), track(3), track(2), track(1)]))
    expect(titles()).toEqual(['Song 4', 'Song 3', 'Song 2', 'Song 1'])
    await act(async () => finish(true))
    expect(titles()).toEqual(['Song 4', 'Song 3', 'Song 2', 'Song 1'])
  })

  it('a new array with the same tracks is not news, and the server queue holding our move settles quietly', async () => {
    let finish!: (v: boolean) => void
    let push!: (q: Track[]) => void
    render(<Host move={() => new Promise<boolean>((resolve) => (finish = resolve))} expose={(set) => (push = set)} />)
    await userEvent.tab()
    await userEvent.keyboard('{Control>}{ArrowDown}{/Control}')
    // The same four tracks in the old order (a volume change pushes a whole new state): the local order stays.
    act(() => push(queue(4)))
    expect(titles()).toEqual(['Song 2', 'Song 1', 'Song 3', 'Song 4'])
    // Then the server's queue with our move in it.
    act(() => push([track(2), track(1), track(3), track(4)]))
    expect(titles()).toEqual(['Song 2', 'Song 1', 'Song 3', 'Song 4'])
    await act(async () => finish(false))
    // A failure now would revert to what the server last said, which already has the move.
    expect(titles()).toEqual(['Song 2', 'Song 1', 'Song 3', 'Song 4'])
  })

  it('stacks several moves before the server answers, and does not jump back while their echoes arrive', async () => {
    const answers: ((v: boolean) => void)[] = []
    let push!: (q: Track[]) => void
    const move = vi.fn(() => new Promise<boolean>((resolve) => answers.push(resolve)))
    render(<Host move={move} expose={(set) => (push = set)} />)
    await userEvent.tab()
    await userEvent.keyboard('{Control>}{ArrowDown}{ArrowDown}{/Control}')
    expect(move.mock.calls.map((c) => c.slice(0, 3))).toEqual([
      [1, 2, 't1'],
      [2, 3, 't1'],
    ])
    expect(titles()).toEqual(['Song 2', 'Song 3', 'Song 1', 'Song 4'])
    // The first echo arrives while the second move is still on its way: no jump back.
    act(() => push([track(2), track(1), track(3), track(4)]))
    expect(titles()).toEqual(['Song 2', 'Song 3', 'Song 1', 'Song 4'])
    act(() => push([track(2), track(3), track(1), track(4)]))
    expect(titles()).toEqual(['Song 2', 'Song 3', 'Song 1', 'Song 4'])
    await act(async () => answers.forEach((a) => a(true)))
    expect(titles()).toEqual(['Song 2', 'Song 3', 'Song 1', 'Song 4'])
  })

  it('gives up waiting for a server queue that never comes, and shows what the server last said', async () => {
    vi.useFakeTimers()
    try {
      // The server accepts but nothing pushes a new queue.
      render(<QueueList queue={queue(3)} disabled={false} onRemove={vi.fn()} onMove={async () => true} aria-label="接下來" />)
      screen.getAllByRole('row')[0]!.focus()
      fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown', ctrlKey: true })
      await act(async () => void (await vi.advanceTimersByTimeAsync(0)))
      expect(titles()).toEqual(['Song 2', 'Song 1', 'Song 3'])
      await act(async () => void (await vi.advanceTimersByTimeAsync(3100)))
      expect(titles()).toEqual(['Song 1', 'Song 2', 'Song 3'])
    } finally {
      vi.useRealTimers()
    }
  })

  it('removing still works next to reordering, and uses the position on screen', async () => {
    const remove = vi.fn(async (_position: number, _trackId: string) => true)
    function RemoveHost() {
      const [q, setQ] = useState(queue(3))
      return (
        <QueueList
          queue={q}
          disabled={false}
          onRemove={async (p, id) => {
            await remove(p, id)
            setQ((cur) => cur.filter((_, i) => i !== p - 1))
            return true
          }}
          onMove={async (from, to) => {
            setQ((cur) => applyMove(cur, from, to))
            return true
          }}
          aria-label="接下來"
        />
      )
    }
    render(<RemoveHost />)
    await userEvent.tab()
    await userEvent.keyboard('{Control>}{ArrowDown}{/Control}')
    await waitFor(() => expect(titles()).toEqual(['Song 2', 'Song 1', 'Song 3']))
    await userEvent.click(screen.getByRole('button', { name: '從佇列移除《Song 1》' }))
    expect(remove).toHaveBeenCalledWith(2, 't1')
    await waitFor(() => expect(titles()).toEqual(['Song 2', 'Song 3']))
  })

  it('has no axe violations with handles', async () => {
    const { container } = render(<Host />)
    expect(await axe(container)).toHaveNoViolations()
  })
})
