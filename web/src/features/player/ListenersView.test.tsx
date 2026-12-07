import { act, render, screen, within } from '@testing-library/react'
import { axe } from 'vitest-axe'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Listener, RoomActivity } from '@/types.ts'
import { ListenersView } from './ListenersView.tsx'

const listener = (id: string, name: string, over: Partial<Listener> = {}): Listener => ({
  id,
  name,
  dj: false,
  inWeb: false,
  ...over,
})

describe('ListenersView', () => {
  afterEach(() => {
    document.documentElement.removeAttribute('data-theme')
    vi.useRealTimers()
  })

  it('renders an empty state when nobody is in the voice channel', async () => {
    const { container } = render(<ListenersView listeners={[]} viewerId="u1" />)
    expect(screen.getByText('目前沒有聽眾')).toBeInTheDocument()
    expect(screen.getByText('語音頻道裡的成員會顯示在這裡。')).toBeInTheDocument()
    expect(screen.queryByRole('list')).toBeNull()
    expect(await axe(container)).toHaveNoViolations()
  })

  it('orders the viewer first, highlights their row, and shows DJ and web indicators', async () => {
    const list: Listener[] = [
      listener('u2', 'Aiko', { dj: true, inWeb: true, avatarUrl: 'https://cdn.discordapp.com/embed/avatars/1.png' }),
      listener('u3', 'Marcus', { dj: false, inWeb: false }),
      listener('u1', 'Dev User', { dj: false, inWeb: true }),
    ]
    const { container } = render(<ListenersView listeners={list} viewerId="u1" />)

    const items = screen.getByRole('list', { name: '聽眾名單' }).querySelectorAll('li')
    expect(items).toHaveLength(3)
    expect(items[0]).toHaveTextContent('Dev User')
    expect(items[0]).toHaveTextContent('你')
    expect(items[0]).toHaveAttribute('aria-current', 'true')
    expect(items[0]).toHaveClass('bg-surface-2')

    // Preserves server order for everyone else.
    expect(items[1]).toHaveTextContent('Aiko')
    expect(items[1]).toHaveTextContent('DJ')
    expect(items[1]).not.toHaveAttribute('aria-current')
    expect(items[2]).toHaveTextContent('Marcus')
    expect(items[2]).not.toHaveTextContent('DJ')

    // Web console indicator appears only for inWeb listeners.
    expect(screen.getAllByRole('img', { name: '正在使用網頁版' })).toHaveLength(2)
    expect(items[2]?.querySelector('[role="img"]')).toBeNull()

    // Initial fallback renders when avatarUrl is absent.
    expect(items[0]).toHaveTextContent('D')
    expect(items[1]?.querySelector('img')).toHaveAttribute('src', 'https://cdn.discordapp.com/embed/avatars/1.png')

    expect(await axe(container)).toHaveNoViolations()
  })

  it('shows the voice channel header (with fallback), requester badge, and temporary live activity row highlight', () => {
    vi.useFakeTimers()
    const list: Listener[] = [
      listener('u1', 'Mei', { inWeb: true }),
      listener('u2', 'Aiko', { dj: true, inWeb: true }),
    ]
    const { rerender } = render(<ListenersView listeners={list} viewerId="u1" requesterId="u2" />)
    expect(screen.getByText('語音頻道')).toBeInTheDocument()

    rerender(
      <ListenersView
        listeners={list}
        viewerId="u1"
        voiceChannelName="Music Lounge"
        requesterId="u2"
        liveActivity={{ seq: 1, activity: { id: 'a1', kind: 'like', actor: { id: 'u2', name: 'Aiko' }, at: '2026-11-24T06:00:00.000Z' } }}
      />,
    )
    expect(screen.getByText('Music Lounge')).toBeInTheDocument()
    const items = screen.getByRole('list', { name: '聽眾名單' }).querySelectorAll('li')
    expect(items[1]).toHaveTextContent('點歌者')
    expect(items[1]).toHaveAttribute('data-highlighted', 'true')
    expect(items[1]).toHaveClass('bg-accent-soft')

    act(() => void vi.advanceTimersByTime(1600))
    expect(items[1]).not.toHaveAttribute('data-highlighted')
  })

  it('renders up to 20 room activity entries including viewer own actions and omits section when empty', async () => {
    const list: Listener[] = [
      listener('u1', 'Mei', { inWeb: true }),
      listener('u2', 'Aiko', { dj: true }),
    ]
    const activities: RoomActivity[] = Array.from({ length: 24 }, (_, i) => ({
      id: `act-${i}`,
      kind: i === 0 ? 'like' : 'play',
      title: `Song ${i}`,
      actor: i === 0 ? { id: 'u1', name: 'Mei' } : { id: 'u2', name: 'Aiko' },
      at: new Date(Date.now() - i * 60_000).toISOString(),
    }))

    const { rerender } = render(<ListenersView listeners={list} viewerId="u1" roomActivities={[]} />)
    expect(screen.queryByRole('heading', { name: '房間動態' })).toBeNull()

    rerender(<ListenersView listeners={list} viewerId="u1" voiceChannelName="Lounge" requesterId="u2" roomActivities={activities} />)
    const logList = screen.getByRole('list', { name: '房間動態' })
    const logItems = within(logList).getAllByRole('listitem')
    expect(logItems).toHaveLength(20)
    expect(logItems[0]).toHaveTextContent('Mei 收藏了這首歌')
    expect(logItems[1]).toHaveTextContent('Aiko 點播了《Song 1》')
  })

  it.each(['dark', 'light'] as const)('has no axe violations with channel header and activity log in %s theme', async (theme) => {
    document.documentElement.setAttribute('data-theme', theme)
    const list: Listener[] = [
      listener('u1', 'Mei', { inWeb: true }),
      listener('u2', 'Aiko', { dj: true }),
    ]
    const activities: RoomActivity[] = [
      { id: 'a1', kind: 'join', actor: { id: 'u2', name: 'Aiko' }, at: new Date().toISOString() },
    ]
    const { container } = render(<ListenersView listeners={list} viewerId="u1" voiceChannelName="Lounge" requesterId="u2" roomActivities={activities} />)
    expect(await axe(container)).toHaveNoViolations()
  })
})
