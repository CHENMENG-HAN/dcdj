import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { axe } from 'vitest-axe'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { themeStore } from '@/lib/theme.ts'
import { guild } from '@/test/fixtures.ts'
import { AppShell } from './AppShell.tsx'
import { Sidebar } from './Sidebar.tsx'

function setup(page: 'home' | 'queue' | 'search' | 'history' | 'charts' | 'playlists' = 'queue') {
  const onGoHome = vi.fn()
  const onGoQueue = vi.fn()
  const onGoSearch = vi.fn()
  const onGoHistory = vi.fn()
  const onGoPlaylists = vi.fn()
  const onGoCharts = vi.fn()
  render(
    <Sidebar guilds={[guild(1)]} currentGuild={guild(1)} user={{ id: '1', name: 'Mei' }} page={page} onGoHome={onGoHome} onGoQueue={onGoQueue} onGoSearch={onGoSearch} onGoHistory={onGoHistory} onGoCharts={onGoCharts} onGoPlaylists={onGoPlaylists} onSelectGuild={() => {}} onLogout={() => {}} />,
  )
  return { onGoHome, onGoQueue, onGoSearch, onGoHistory, onGoCharts, onGoPlaylists }
}

describe('Sidebar navigation', () => {
  it('marks the current page and navigates with the other entry', async () => {
    const { onGoQueue, onGoSearch } = setup('queue')
    expect(screen.getByRole('button', { name: /^佇列/ })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('button', { name: /^搜尋/ })).not.toHaveAttribute('aria-current')
    await userEvent.click(screen.getByRole('button', { name: /^搜尋/ }))
    expect(onGoSearch).toHaveBeenCalledOnce()
    expect(onGoQueue).not.toHaveBeenCalled()
  })

  it('shows the search entry as active on the search page', async () => {
    const { onGoQueue } = setup('search')
    expect(screen.getByRole('button', { name: /^搜尋/ })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('button', { name: /^佇列/ })).not.toHaveAttribute('aria-current')
    await userEvent.click(screen.getByRole('button', { name: /^佇列/ }))
    expect(onGoQueue).toHaveBeenCalledOnce()
  })

  it('has a history entry that navigates and is current on the history page', async () => {
    const { onGoHistory } = setup('history')
    expect(screen.getByRole('button', { name: /^歷史/ })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('button', { name: /^佇列/ })).not.toHaveAttribute('aria-current')
    await userEvent.click(screen.getByRole('button', { name: /^歷史/ }))
    expect(onGoHistory).toHaveBeenCalledOnce()
  })

  it('has a charts entry right after history that navigates and is current on the charts page', async () => {
    const { onGoCharts } = setup('charts')
    const entries = within(screen.getByRole('navigation')).getAllByRole('button')
    const names = entries.map((e) => e.textContent ?? '')
    expect(names.findIndex((n) => n.startsWith('排行榜'))).toBe(names.findIndex((n) => n.startsWith('歷史')) + 1)
    expect(screen.getByRole('button', { name: '排行榜' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('button', { name: /^歷史/ })).not.toHaveAttribute('aria-current')
    await userEvent.click(screen.getByRole('button', { name: '排行榜' }))
    expect(onGoCharts).toHaveBeenCalledOnce()
  })

  it('has the home entry first, current on the home page, that navigates', async () => {
    const { onGoHome } = setup('home')
    const entries = within(screen.getByRole('navigation')).getAllByRole('button')
    expect(entries[0]).toHaveTextContent('首頁')
    expect(screen.getByRole('button', { name: '首頁' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('button', { name: /^佇列/ })).not.toHaveAttribute('aria-current')
    await userEvent.click(screen.getByRole('button', { name: '首頁' }))
    expect(onGoHome).toHaveBeenCalledOnce()
  })

  it('has a playlists entry and a favorites entry that navigate and mark the active page', async () => {
    const { onGoPlaylists } = setup('playlists')
    const entries = within(screen.getByRole('navigation')).getAllByRole('button')
    expect(entries.map((b) => b.textContent)).toEqual(['首頁', expect.stringMatching(/^佇列/), expect.stringMatching(/^搜尋/), '歷史', '排行榜', '猜歌', '歌單', '喜歡的歌曲'])
    expect(screen.getByRole('button', { name: '歌單' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('button', { name: /^佇列/ })).not.toHaveAttribute('aria-current')
    await userEvent.click(screen.getByRole('button', { name: '歌單' }))
    expect(onGoPlaylists).toHaveBeenCalledOnce()
  })

  it('has no axe violations', async () => {
    setup()
    expect(await axe(document.body)).toHaveNoViolations()
  })
})

describe('AppShell search trigger', () => {
  it('is an enabled button with the / hint that opens search', async () => {
    const onSearch = vi.fn()
    render(
      <AppShell sidebar={null} title="佇列" playerBar={null} onSearch={onSearch}>
        x
      </AppShell>,
    )
    const trigger = screen.getByRole('button', { name: '搜尋歌曲' })
    expect(trigger).toBeEnabled()
    expect(trigger).toHaveTextContent('/')
    await userEvent.click(trigger)
    expect(onSearch).toHaveBeenCalledOnce()
  })

  it('is left out when there is no handler (the search page)', () => {
    render(
      <AppShell sidebar={null} title="搜尋" playerBar={null}>
        x
      </AppShell>,
    )
    expect(screen.queryByRole('button', { name: '搜尋歌曲' })).toBeNull()
  })
})

describe('Sidebar theme toggle', () => {
  const original = window.matchMedia
  beforeEach(() => {
    window.localStorage.clear()
    document.documentElement.removeAttribute('data-theme')
    themeStore.value = undefined
  })
  afterEach(() => {
    window.matchMedia = original
  })
  const systemLight = (light: boolean) => {
    window.matchMedia = ((query: string) => ({ matches: light, media: query, addEventListener() {}, removeEventListener() {} })) as unknown as typeof matchMedia
  }

  it('is a moon in light mode that switches to dark, and saves the choice', async () => {
    systemLight(true)
    setup()
    const toggle = screen.getByRole('button', { name: '切換為深色' })
    expect(screen.queryByRole('button', { name: '切換為淺色' })).toBeNull()
    await userEvent.click(toggle)
    expect(document.documentElement).toHaveAttribute('data-theme', 'dark')
    expect(window.localStorage.getItem('dcdj:theme')).toBe('dark')
    // Now it offers the way back.
    expect(screen.getByRole('button', { name: '切換為淺色' })).toBeInTheDocument()
  })

  it('is a sun in dark mode that switches to light', async () => {
    systemLight(false)
    setup()
    await userEvent.click(screen.getByRole('button', { name: '切換為淺色' }))
    expect(document.documentElement).toHaveAttribute('data-theme', 'light')
    expect(window.localStorage.getItem('dcdj:theme')).toBe('light')
    expect(screen.getByRole('button', { name: '切換為深色' })).toBeInTheDocument()
  })

  it('goes by the effective scheme, not the stored preference', async () => {
    systemLight(true)
    window.localStorage.setItem('dcdj:theme', 'dark')
    setup()
    expect(screen.getByRole('button', { name: '切換為淺色' })).toBeInTheDocument()
  })

  it('has no axe violations', async () => {
    systemLight(true)
    setup()
    expect(await axe(document.body)).toHaveNoViolations()
  })
})
