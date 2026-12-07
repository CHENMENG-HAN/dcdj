import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { axe } from 'vitest-axe'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { localeStore } from '@/lib/locale.ts'
import { CardRow } from './CardRow.tsx'
import { PlaylistCard } from './PlaylistCard.tsx'
import { SongCard } from './SongCard.tsx'

beforeEach(() => localeStore.set('zh-TW'))
afterEach(() => vi.restoreAllMocks())

/** jsdom has no layout: give the scroller the geometry a real one would have, and report a scroll. */
function layout(list: HTMLElement, { scrollWidth, clientWidth, scrollLeft }: { scrollWidth: number; clientWidth: number; scrollLeft: number }) {
  Object.defineProperty(list, 'scrollWidth', { configurable: true, value: scrollWidth })
  Object.defineProperty(list, 'clientWidth', { configurable: true, value: clientWidth })
  list.scrollLeft = scrollLeft
  act(() => {
    list.dispatchEvent(new Event('scroll'))
  })
}

function Row({ action = true }: { action?: boolean }) {
  return (
    <CardRow title="最近播過" action={action ? { label: '查看全部', ariaLabel: '查看全部最近播過', onPress: vi.fn() } : undefined}>
      {['a', 'b', 'c'].map((id) => (
        <SongCard key={id} title={`Song ${id}`} onPress={vi.fn()} />
      ))}
    </CardRow>
  )
}

describe('CardRow', () => {
  it('is a labelled section with a heading and a list of cards, one item per card', () => {
    render(<Row />)
    const section = screen.getByRole('region', { name: '最近播過' })
    expect(within(section).getByRole('heading', { name: '最近播過' })).toBeInTheDocument()
    const list = within(section).getByRole('list', { name: '最近播過' })
    expect(within(list).getAllByRole('listitem')).toHaveLength(3)
    expect(within(list).getAllByRole('button').map((b) => b.textContent)).toEqual(['Song a', 'Song b', 'Song c'])
  })

  it('scrolls sideways with snap, and never wider than its box', () => {
    render(<Row />)
    const list = screen.getByRole('list', { name: '最近播過' })
    expect(list.className).toContain('overflow-x-auto')
    expect(list.className).toContain('snap-x')
    expect(list.className).toContain('snap-proximity')
    // every card is a snap point
    for (const item of within(list).getAllByRole('listitem')) expect(item.className).toContain('snap-start')
  })

  it('shows the "see all" button only when there is somewhere to go', async () => {
    const { rerender } = render(<Row action />)
    expect(screen.getByRole('button', { name: '查看全部最近播過' })).toHaveTextContent('查看全部')
    rerender(<Row action={false} />)
    expect(screen.queryByRole('button', { name: /查看全部/ })).toBeNull()
  })

  it('calls the "see all" action', async () => {
    const onPress = vi.fn()
    render(
      <CardRow title="我的歌單" action={{ label: '查看全部', onPress }}>
        <SongCard title="x" />
      </CardRow>,
    )
    await userEvent.click(screen.getByRole('button', { name: '查看全部' }))
    expect(onPress).toHaveBeenCalledOnce()
  })

  it('has arrows that are off at both ends when everything fits', () => {
    render(<Row />)
    const list = screen.getByRole('list', { name: '最近播過' })
    layout(list, { scrollWidth: 300, clientWidth: 300, scrollLeft: 0 })
    expect(screen.getByRole('button', { name: '向左捲動' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '向右捲動' })).toBeDisabled()
  })

  it('enables the right arrow at the start and the left one at the end, and scrolls by most of a screen', async () => {
    render(<Row />)
    const list = screen.getByRole('list', { name: '最近播過' })
    const scrollBy = vi.fn()
    list.scrollBy = scrollBy as unknown as typeof list.scrollBy
    layout(list, { scrollWidth: 1000, clientWidth: 400, scrollLeft: 0 })
    expect(screen.getByRole('button', { name: '向左捲動' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '向右捲動' })).toBeEnabled()
    await userEvent.click(screen.getByRole('button', { name: '向右捲動' }))
    expect(scrollBy).toHaveBeenLastCalledWith(expect.objectContaining({ left: 320 }))

    layout(list, { scrollWidth: 1000, clientWidth: 400, scrollLeft: 300 })
    expect(screen.getByRole('button', { name: '向左捲動' })).toBeEnabled()
    expect(screen.getByRole('button', { name: '向右捲動' })).toBeEnabled()

    layout(list, { scrollWidth: 1000, clientWidth: 400, scrollLeft: 600 })
    expect(screen.getByRole('button', { name: '向右捲動' })).toBeDisabled()
    await userEvent.click(screen.getByRole('button', { name: '向左捲動' }))
    expect(scrollBy).toHaveBeenLastCalledWith(expect.objectContaining({ left: -320 }))
  })

  it('leaves the arrows out of the Tab order: the keyboard goes from card to card', async () => {
    render(<Row />)
    layout(screen.getByRole('list', { name: '最近播過' }), { scrollWidth: 1000, clientWidth: 400, scrollLeft: 100 })
    expect(screen.getByRole('button', { name: '向左捲動' })).toHaveAttribute('tabindex', '-1')
    expect(screen.getByRole('button', { name: '向右捲動' })).toHaveAttribute('tabindex', '-1')
    await userEvent.tab() // "see all"
    await userEvent.tab()
    expect(screen.getByRole('button', { name: 'Song a' })).toHaveFocus()
    await userEvent.tab()
    expect(screen.getByRole('button', { name: 'Song b' })).toHaveFocus()
    await userEvent.tab()
    expect(screen.getByRole('button', { name: 'Song c' })).toHaveFocus()
  })

  it('brings a card that takes focus fully into view', async () => {
    const scrollIntoView = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => {})
    render(<Row />)
    act(() => screen.getByRole('button', { name: 'Song b' }).focus())
    expect(scrollIntoView).toHaveBeenCalledWith(expect.objectContaining({ inline: 'nearest', block: 'nearest' }))
    expect(scrollIntoView.mock.contexts.at(-1)).toBe(screen.getByRole('button', { name: 'Song b' }).closest('li'))
  })

  it('has no axe violations, with song cards and playlist cards', async () => {
    const { container } = render(
      <>
        <Row />
        <CardRow title="歌單">
          <PlaylistCard playlist={{ id: '1', name: 'Lofi', description: '', trackCount: 3, durationMs: 600_000, covers: [], createdAt: '', updatedAt: '', sharedGuildIds: ['1'] }} queueDisabled={false} onOpen={vi.fn()} onAdd={vi.fn()} onShuffle={vi.fn()} />
        </CardRow>
      </>,
    )
    expect(await axe(container)).toHaveNoViolations()
  })
})
