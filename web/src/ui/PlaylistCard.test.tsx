import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { axe } from 'vitest-axe'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { localeStore } from '@/lib/locale.ts'
import { playlist } from '@/test/fixtures.ts'
import { PlaylistCard } from './PlaylistCard.tsx'
import { SongCard } from './SongCard.tsx'

beforeEach(() => localeStore.set('zh-TW'))

const handlers = { onOpen: vi.fn(), onAdd: vi.fn(), onShuffle: vi.fn() }

describe('PlaylistCard', () => {
  it('has the queue items only when it is given no owner actions', async () => {
    render(<PlaylistCard playlist={playlist(1, { name: 'Lofi' })} queueDisabled={false} {...handlers} />)
    await userEvent.click(screen.getByRole('button', { name: '《Lofi》的更多操作' }))
    expect(screen.getAllByRole('menuitem').map((m) => m.textContent)).toEqual(['加入佇列', '隨機加入'])
  })

  it('adds the owner actions it is given, and sharing sits before rename', async () => {
    render(<PlaylistCard playlist={playlist(1, { name: 'Lofi' })} queueDisabled={false} {...handlers} onShare={vi.fn()} onRename={vi.fn()} onDuplicate={vi.fn()} onDelete={vi.fn()} />)
    await userEvent.click(screen.getByRole('button', { name: '《Lofi》的更多操作' }))
    expect(screen.getAllByRole('menuitem').map((m) => m.textContent)).toEqual(['加入佇列', '隨機加入', '公開設定…', '重新命名…', '複製', '刪除…'])
  })

  it('offers "copy to my playlists" for a playlist somebody else shared', async () => {
    const onCopy = vi.fn()
    render(<PlaylistCard playlist={playlist(1, { name: 'Lofi' })} queueDisabled={false} {...handlers} onCopy={onCopy} />)
    await userEvent.click(screen.getByRole('button', { name: '《Lofi》的更多操作' }))
    await userEvent.click(screen.getByRole('menuitem', { name: '複製到我的歌單' }))
    expect(onCopy).toHaveBeenCalledOnce()
  })

  it('shows the owner under the name when there is one', () => {
    render(<PlaylistCard playlist={playlist(1, { name: 'Night' })} owner={{ id: 'u9', name: 'Aiko' }} queueDisabled={false} {...handlers} />)
    expect(within(screen.getByRole('button', { name: /^Night/ })).getByText('Aiko')).toBeInTheDocument()
  })

  it('marks a shared playlist with a globe that says how many servers', async () => {
    const { rerender } = render(<PlaylistCard playlist={playlist(1, { sharedGuildIds: [] })} queueDisabled={false} {...handlers} />)
    expect(screen.queryByRole('img', { name: /公開到/ })).toBeNull()
    rerender(<PlaylistCard playlist={playlist(1, { sharedGuildIds: ['1', '2'] })} queueDisabled={false} {...handlers} />)
    expect(screen.getByRole('img', { name: '公開到 2 個伺服器' })).toBeInTheDocument()
    await userEvent.hover(screen.getByRole('img', { name: '公開到 2 個伺服器' }))
    expect(await screen.findByRole('tooltip')).toHaveTextContent('公開到 2 個伺服器')
  })

  it('turns the queue items off but leaves the others on', async () => {
    render(<PlaylistCard playlist={playlist(1, { name: 'Lofi' })} queueDisabled {...handlers} onShare={vi.fn()} />)
    await userEvent.click(screen.getByRole('button', { name: '《Lofi》的更多操作' }))
    expect(screen.getByRole('menuitem', { name: '加入佇列' })).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByRole('menuitem', { name: '公開設定…' })).not.toHaveAttribute('aria-disabled', 'true')
  })

  it('has no axe violations', async () => {
    const { container } = render(<PlaylistCard playlist={playlist(1, { name: 'Lofi', sharedGuildIds: ['1'] })} owner={{ id: 'u9', name: 'Aiko' }} queueDisabled={false} {...handlers} />)
    expect(await axe(container)).toHaveNoViolations()
  })
})

describe('SongCard', () => {
  it('is one button with a one-line title (full text in title), that presses', async () => {
    const onPress = vi.fn()
    render(<SongCard title="A very long song title" subtitle={<span>Mei</span>} detail="3 分鐘前" onPress={onPress} />)
    const card = screen.getByRole('button', { name: /A very long song title/ })
    expect(within(card).getByText('A very long song title')).toHaveAttribute('title', 'A very long song title')
    expect(within(card).getByText('A very long song title').className).toContain('truncate')
    await userEvent.click(card)
    expect(onPress).toHaveBeenCalledOnce()
  })

  it('without an action it stays focusable and readable, and does nothing', async () => {
    render(<SongCard title="Song" />)
    const card = screen.getByRole('button', { name: /Song/ })
    expect(card).toHaveAttribute('aria-disabled', 'true')
    await userEvent.tab()
    expect(card).toHaveFocus()
  })

  it('has no axe violations', async () => {
    const { container } = render(<SongCard title="Song" subtitle={<span>Mei</span>} onPress={vi.fn()} />)
    expect(await axe(container)).toHaveNoViolations()
  })
})
