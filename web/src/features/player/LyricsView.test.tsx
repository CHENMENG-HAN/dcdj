import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { axe } from 'vitest-axe'
import { describe, expect, it, vi } from 'vitest'
import type { Lyrics } from '@/api/client.ts'
import { LyricsView, type LyricsViewProps } from './LyricsView.tsx'
import { activeLineIndex, LEAD_MS } from './lyricsTiming.ts'

const lines = [
  { timeMs: 1000, text: 'one' },
  { timeMs: 5000, text: 'two' },
  { timeMs: 9000, text: 'three' },
]
const synced: Lyrics = { trackId: 't1', url: 'https://example.test/1', status: 'synced', lines, match: { trackName: 'Song', artistName: 'Singer' } }

function view(over: Partial<LyricsViewProps> = {}) {
  const props: LyricsViewProps = {
    state: { kind: 'ready', lyrics: synced },
    onRetry: vi.fn(),
    onReport: vi.fn(),
    positionMs: 6000,
    paused: true,
    canSeek: true,
    onSeek: vi.fn(),
    ...over,
  }
  return { props, ...render(<LyricsView {...props} />) }
}
const current = () => screen.getAllByRole('listitem').filter((li) => li.getAttribute('aria-current') === 'true')

describe('activeLineIndex', () => {
  it('is the line before the first one starting after position + LEAD_MS', () => {
    expect(activeLineIndex(lines, 6000)).toBe(1)
    expect(activeLineIndex(lines, 9000 - LEAD_MS)).toBe(2) // lights up LEAD_MS early
    expect(activeLineIndex(lines, 9000 - LEAD_MS - 1)).toBe(1)
    expect(activeLineIndex(lines, 60_000)).toBe(2)
  })
  it('has no active line before the first one', () => {
    expect(activeLineIndex(lines, 0)).toBe(-1)
    expect(activeLineIndex(lines, 1000 - LEAD_MS - 1)).toBe(-1)
    expect(activeLineIndex(lines, 1000 - LEAD_MS)).toBe(0)
    expect(activeLineIndex([], 5000)).toBe(-1)
  })
})

describe('LyricsView', () => {
  it('marks the active line with aria-current in a list, with no live region', () => {
    view()
    expect(screen.getByRole('list')).toBeInTheDocument()
    expect(current()).toHaveLength(1)
    expect(current()[0]).toHaveTextContent('two')
    expect(document.querySelector('[aria-live]')).toBeNull()
  })

  it('shows an empty line as a labelled note icon, not a glyph', () => {
    view({ state: { kind: 'ready', lyrics: { ...synced, lines: [{ timeMs: 1000, text: 'one' }, { timeMs: 3000, text: '' }, { timeMs: 5000, text: 'two' }] } } })
    expect(screen.getAllByRole('listitem')[1]).not.toHaveTextContent('♪')
    expect(screen.getByRole('img', { name: '間奏' })).toBeInTheDocument()
  })

  it('highlights nothing before the first line', () => {
    view({ positionMs: 0 })
    expect(current()).toHaveLength(0)
  })

  it('seeks to a line when it is pressed', async () => {
    const { props } = view()
    await userEvent.click(screen.getByRole('button', { name: 'three' }))
    expect(props.onSeek).toHaveBeenCalledWith(9000)
  })

  it('shows plain text, not buttons, without permission to seek', () => {
    view({ canSeek: false })
    expect(screen.queryByRole('button', { name: 'one' })).toBeNull()
    expect(screen.getByText('one')).toBeInTheDocument()
  })

  it('credits LRCLIB in a new-tab link and names the matched song', () => {
    view()
    const link = screen.getByRole('link', { name: 'LRCLIB' })
    expect(link).toHaveAttribute('href', 'https://lrclib.net')
    expect(link).toHaveAttribute('target', '_blank')
    expect(link).toHaveAttribute('rel', 'noopener noreferrer')
    expect(screen.getByText(/Singer – Song/)).toBeInTheDocument()
  })

  it('reports wrong lyrics', async () => {
    const { props } = view()
    await userEvent.click(screen.getByRole('button', { name: '歌詞不對' }))
    expect(props.onReport).toHaveBeenCalled()
  })

  it('shows plain lyrics as paragraphs with a note and no highlight', () => {
    view({ state: { kind: 'ready', lyrics: { trackId: 't1', url: 'https://example.test/1', status: 'plain', plain: 'a\nb\n\nc' } } })
    expect(screen.getByText('此歌詞未同步')).toBeInTheDocument()
    expect(screen.getAllByText(/^[ac]/).filter((e) => e.tagName === 'P' && e.className.includes('text-md'))).toHaveLength(2)
    expect(document.querySelector('[aria-current]')).toBeNull()
    expect(screen.queryByRole('list')).toBeNull()
  })

  it('shows the empty, loading and error states', async () => {
    const { props, rerender } = view({ state: { kind: 'ready', lyrics: { trackId: 't1', url: 'https://example.test/1', status: 'instrumental' } } })
    expect(screen.getByText('純音樂')).toBeInTheDocument()
    expect(screen.getByText('這首歌沒有歌詞。')).toBeInTheDocument()
    rerender(<LyricsView {...props} state={{ kind: 'ready', lyrics: { trackId: 't1', url: 'https://example.test/1', status: 'none' } }} />)
    expect(screen.getByText('找不到歌詞')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '歌詞不對' })).toBeNull()
    rerender(<LyricsView {...props} state={{ kind: 'loading' }} />)
    expect(document.querySelectorAll('[data-skeleton]')).toHaveLength(3)
    rerender(<LyricsView {...props} state={{ kind: 'nothing' }} />)
    expect(screen.getByText('沒有正在播放的歌曲')).toBeInTheDocument()
    rerender(<LyricsView {...props} state={{ kind: 'error' }} />)
    expect(screen.getByText('無法載入歌詞')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: '重試' }))
    expect(props.onRetry).toHaveBeenCalled()
  })

  it('offers a way back after the viewer scrolls, and hides it again after 3 seconds', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      view()
      expect(screen.queryByRole('button', { name: '回到目前位置' })).toBeNull()
      const box = screen.getByRole('list').parentElement!
      act(() => void box.dispatchEvent(new WheelEvent('wheel', { bubbles: true })))
      expect(await screen.findByRole('button', { name: '回到目前位置' })).toBeInTheDocument()
      await act(async () => {
        await vi.advanceTimersByTimeAsync(3100)
      })
      expect(screen.queryByRole('button', { name: '回到目前位置' })).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  describe('keys and auto-follow', () => {
    const back = () => screen.queryByRole('button', { name: '回到目前位置' })
    const press = (target: Element, init: KeyboardEventInit) => act(() => void target.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, ...init })))

    it.each(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'])('%s scrolls the box and pauses following', (key) => {
      view()
      press(screen.getByRole('list').parentElement!, { key })
      expect(back()).not.toBeNull()
    })

    it('Space pauses following when focus is in the scroll area but not on a line button', () => {
      view({ canSeek: false })
      press(screen.getByRole('list').parentElement!, { key: ' ' })
      expect(back()).not.toBeNull()
    })

    it.each([
      ['Tab', {}],
      ['Shift', { shiftKey: true }],
      ['L', { shiftKey: true }],
      ['Escape', {}],
      ['q', {}],
      ['ArrowDown', { ctrlKey: true }],
      ['Home', { altKey: true }],
    ])('%s does not pause following', (key, init) => {
      view()
      press(screen.getByRole('list').parentElement!, { key, ...init })
      expect(back()).toBeNull()
    })

    it('Enter and Space on a line button are a seek, not a scroll', () => {
      view()
      const line = screen.getByRole('button', { name: 'two' })
      press(line, { key: 'Enter' })
      press(line, { key: ' ' })
      expect(back()).toBeNull()
    })
  })

  it('has no axe violations', async () => {
    const { container } = view()
    expect(await axe(container)).toHaveNoViolations()
  })

  it('shows YouTube attribution without LRCLIB link when source is youtube', () => {
    view({
      state: {
        kind: 'ready',
        lyrics: {
          trackId: 't1',
          url: 'https://example.test/1',
          status: 'synced',
          source: 'youtube',
          lang: 'zh-Hant',
          lines,
          available: [{ source: 'youtube', lang: 'zh-Hant', label: '繁體中文' }],
        },
      },
    })
    expect(screen.getByText('YouTube 字幕')).toBeInTheDocument()
    expect(screen.getByText(/繁體中文/)).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'LRCLIB' })).toBeNull()
    expect(screen.queryByRole('button', { name: /歌詞來源/ })).toBeNull()
  })

  it('renders a source switcher menu when 2+ sources are available and passes axe', async () => {
    const onSelectSource = vi.fn()
    const { container } = view({
      onSelectSource,
      state: {
        kind: 'ready',
        lyrics: {
          ...synced,
          source: 'lrclib',
          available: [
            { source: 'lrclib', label: 'LRCLIB' },
            { source: 'youtube', lang: 'ja', label: '日本語' },
            { source: 'youtube', lang: 'zh-Hant', label: '繁體中文' },
          ],
        },
      },
    })
    const trigger = screen.getByRole('button', { name: '歌詞來源：LRCLIB' })
    expect(trigger).toBeInTheDocument()
    expect(await axe(container)).toHaveNoViolations()

    await userEvent.click(trigger)
    const menu = screen.getByRole('menu', { name: '歌詞來源：LRCLIB' })
    expect(menu).toBeInTheDocument()
    await userEvent.click(screen.getByRole('menuitemradio', { name: /繁體中文/ }))
    expect(onSelectSource).toHaveBeenCalledWith({ source: 'youtube', lang: 'zh-Hant' })
  })

  it('uses fallback label and selects no option when source is undefined', async () => {
    view({
      onSelectSource: vi.fn(),
      state: {
        kind: 'ready',
        lyrics: {
          trackId: 't1',
          url: 'https://example.test/1',
          status: 'none',
          available: [
            { source: 'lrclib', label: 'LRCLIB' },
            { source: 'youtube', lang: 'ja', label: '日本語' },
          ],
        },
      },
    })
    const trigger = screen.getByRole('button', { name: '歌詞來源：歌詞來源' })
    await userEvent.click(trigger)
    expect(screen.queryAllByRole('menuitemradio')).toHaveLength(0)
    expect(screen.getAllByRole('menuitem')).toHaveLength(2)
  })
})
