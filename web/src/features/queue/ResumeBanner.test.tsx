import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { axe } from 'vitest-axe'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { localeStore } from '@/lib/locale.ts'
import { playerState } from '@/test/fixtures.ts'
import type { Resumable } from '@/types.ts'
import { QueuePage } from './QueuePage.tsx'
import { ResumeBanner } from '@/ui/index.ts'

const saved = (over: Partial<Resumable> = {}): Resumable => ({
  count: 5,
  title: 'Old song',
  thumbnailUrl: null,
  savedAt: new Date(Date.now() - 12 * 60_000).toISOString(),
  ...over,
})

beforeEach(() => localeStore.set('zh-TW'))

describe('ResumeBanner', () => {
  it('says how many songs are waiting, what was playing and how long ago', () => {
    render(<ResumeBanner resumable={saved()} onResume={vi.fn()} onDiscard={vi.fn()} />)
    const region = screen.getByRole('region', { name: '上次的佇列還在（5 首）' })
    expect(region).toHaveTextContent('停在《Old song》 · 12 分鐘前')
    expect(screen.getByRole('button', { name: '繼續播放' })).toBeEnabled()
    expect(screen.getByRole('button', { name: '捨棄' })).toBeEnabled()
  })

  it('is localized and pluralized in English', () => {
    localeStore.set('en')
    render(<ResumeBanner resumable={saved({ count: 1 })} onResume={vi.fn()} onDiscard={vi.fn()} />)
    expect(screen.getByRole('region', { name: 'Your last queue is still here (1 song)' })).toHaveTextContent('Stopped at "Old song" · 12 min. ago')
    expect(screen.getByRole('button', { name: 'Resume' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Discard' })).toBeInTheDocument()
  })

  it('leaves out the title when the saved queue has none', () => {
    render(<ResumeBanner resumable={saved({ title: null })} onResume={vi.fn()} onDiscard={vi.fn()} />)
    expect(screen.getByRole('region')).toHaveTextContent(/上次的佇列還在（5 首）12 分鐘前捨棄/)
  })

  it('resumes and discards, one at a time', async () => {
    let finish!: () => void
    const onResume = vi.fn(() => new Promise<void>((r) => (finish = r)))
    const onDiscard = vi.fn(async () => true)
    render(<ResumeBanner resumable={saved()} onResume={onResume} onDiscard={onDiscard} />)
    await userEvent.click(screen.getByRole('button', { name: '繼續播放' }))
    expect(onResume).toHaveBeenCalledOnce()
    await waitFor(() => expect(screen.getByRole('button', { name: '捨棄' })).toBeDisabled())
    await userEvent.click(screen.getByRole('button', { name: '捨棄' }))
    expect(onDiscard).not.toHaveBeenCalled() // busy
    await act(async () => finish())
    await waitFor(() => expect(screen.getByRole('button', { name: '捨棄' })).toBeEnabled())
    await userEvent.click(screen.getByRole('button', { name: '捨棄' }))
    await waitFor(() => expect(onDiscard).toHaveBeenCalledOnce())
    // Let the finished discard settle, so a late second call would show up too.
    await waitFor(() => expect(screen.getByRole('button', { name: '捨棄' })).toBeEnabled())
    expect(onDiscard).toHaveBeenCalledOnce()
  })

  it('turns resuming off with the reason when the viewer cannot control, but still allows discarding', () => {
    render(<ResumeBanner resumable={saved()} blockedReason="加入語音頻道才能控制播放" onResume={vi.fn()} onDiscard={vi.fn()} />)
    expect(screen.getByText('加入語音頻道才能控制播放')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '繼續播放' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '捨棄' })).toBeEnabled()
  })

  it('has no axe violations', async () => {
    const view = render(<ResumeBanner resumable={saved()} onResume={vi.fn()} onDiscard={vi.fn()} />)
    expect(await axe(view.container)).toHaveNoViolations()
  })
})

describe('QueuePage resume banner', () => {
  const idle = (resumable: Resumable | null | undefined) => playerState({ current: null, queue: [], resumable })

  it('shows the banner only while the player reports something resumable', () => {
    const resume = { blockedReason: null, onResume: vi.fn(), onDiscard: vi.fn() }
    const view = render(<QueuePage player={idle(saved())} disabled={false} onRemove={() => true} resume={resume} />)
    expect(screen.getByRole('region', { name: /上次的佇列還在/ })).toBeInTheDocument()
    view.rerender(<QueuePage player={idle(null)} disabled={false} onRemove={() => true} resume={resume} />)
    expect(screen.queryByRole('region', { name: /上次的佇列還在/ })).toBeNull()
    view.rerender(<QueuePage player={idle(undefined)} disabled={false} onRemove={() => true} resume={resume} />)
    expect(screen.queryByRole('region', { name: /上次的佇列還在/ })).toBeNull()
  })
})
