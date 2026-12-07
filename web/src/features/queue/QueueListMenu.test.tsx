import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ComponentProps } from 'react'
import { axe } from 'vitest-axe'
import { describe, expect, it, vi } from 'vitest'
import type { Track } from '@/types.ts'
import { track } from '@/test/fixtures.ts'
import { QueueList } from './QueueList.tsx'

const queue = (n: number): Track[] => Array.from({ length: n }, (_, i) => track(i + 1))

function setup(over: Partial<ComponentProps<typeof QueueList>> = {}) {
  const onMove = vi.fn(async () => true)
  const onJump = vi.fn(async () => true)
  const view = render(<QueueList queue={queue(3)} disabled={false} onRemove={() => true} onMove={onMove} onJump={onJump} aria-label="接下來" {...over} />)
  return { ...view, onMove, onJump }
}

const menuButton = (n: number) => screen.getByRole('button', { name: `《Song ${n}》的更多操作` })

describe('QueueList row menu', () => {
  it('has a named menu button on every row, next to remove', () => {
    setup()
    for (const n of [1, 2, 3]) expect(menuButton(n)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '從佇列移除《Song 1》' })).toBeInTheDocument()
  })

  it('moves a row to the top through the move API (position 1, with the track id)', async () => {
    const s = setup()
    await userEvent.click(menuButton(3))
    await userEvent.click(screen.getByRole('menuitem', { name: '移到最前面' }))
    expect(s.onMove).toHaveBeenCalledExactlyOnceWith(3, 1, 't3')
  })

  it('leaves "move to top" out of the first row, which still offers "play now"', async () => {
    setup()
    await userEvent.click(menuButton(1))
    expect(screen.queryByRole('menuitem', { name: '移到最前面' })).toBeNull()
    expect(screen.getByRole('menuitem', { name: '立即播放' })).toBeInTheDocument()
  })

  it('plays a row now with its position and track id', async () => {
    const s = setup()
    await userEvent.click(menuButton(2))
    await userEvent.click(screen.getByRole('menuitem', { name: '立即播放' }))
    expect(s.onJump).toHaveBeenCalledExactlyOnceWith(2, 't2')
  })

  it('opens from the keyboard and picks with Enter', async () => {
    const s = setup()
    menuButton(2).focus()
    await userEvent.keyboard('{Enter}')
    expect(await screen.findByRole('menu', { name: '《Song 2》的更多操作' })).toBeInTheDocument()
    await userEvent.keyboard('{ArrowDown}{Enter}')
    expect(s.onJump.mock.calls.length + s.onMove.mock.calls.length).toBe(1)
  })

  it('keeps the menu while the viewer cannot control playback, with the playback items off and "add to playlist" on', async () => {
    const s = setup({ disabled: true })
    await userEvent.click(menuButton(2))
    expect(screen.getByRole('menuitem', { name: '移到最前面' })).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByRole('menuitem', { name: '立即播放' })).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByRole('menuitem', { name: '加入歌單' })).not.toHaveAttribute('aria-disabled', 'true')
    await userEvent.click(screen.getByRole('menuitem', { name: '立即播放' }))
    expect(s.onJump).not.toHaveBeenCalled()
  })

  it('offers only "add to playlist" without move or jump handlers, and works in the compact variant', async () => {
    const view = setup({ onMove: undefined, onJump: undefined })
    await userEvent.click(menuButton(1))
    expect(screen.getAllByRole('menuitem').map((i) => i.textContent)).toEqual(['加入歌單'])
    await userEvent.keyboard('{Escape}')
    view.unmount()
    setup({ variant: 'compact' })
    expect(menuButton(2)).toBeInTheDocument()
  })

  it('has no axe violations, closed and open', async () => {
    const s = setup()
    expect(await axe(s.container)).toHaveNoViolations()
    await userEvent.click(menuButton(2))
    expect(await axe(document.body)).toHaveNoViolations()
  })
})
