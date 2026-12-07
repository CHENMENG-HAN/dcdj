import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/api/client.ts'
import { localeStore } from '@/lib/locale.ts'
import { stopPrefsSync } from '@/lib/prefsSync.ts'
import { themeStore } from '@/lib/theme.ts'
import { guild, playerState } from '@/test/fixtures.ts'

const api = vi.hoisted(() => ({
  me: vi.fn(),
  logout: vi.fn(),
  guilds: vi.fn(),
  guild: vi.fn(),
  play: vi.fn(),
  pause: vi.fn(),
  resume: vi.fn(),
  skip: vi.fn(),
  stop: vi.fn(),
  shuffle: vi.fn(),
  setLoop: vi.fn(),
  seek: vi.fn(),
  remove: vi.fn(),
  search: vi.fn(),
  putPrefs: vi.fn(),
  getSettings: vi.fn(),
  putSettings: vi.fn(),
  admin: vi.fn(),
  home: vi.fn(),
}))
vi.mock('@/api/client.ts', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/api/client.ts')>()), api }))
vi.mock('@/api/stream.ts', () => ({ connectStream: vi.fn(() => () => {}) }))

import App from './App.tsx'
import { readLastGuild, rememberGuild } from '@/lib/lastGuild.ts'

const guilds = [guild(1), guild(2, { name: '實驗室' })]
const G1 = guilds[0]!.id
const G2 = guilds[1]!.id

// App lazy-loads GuildPage. Under load, Vite transforming that module on first use can take longer
// than findBy's 1s timeout, which made the first test that opens a server flaky. Load it up front
// so every lazy() import here resolves at once.
beforeAll(async () => {
  await import('@/app/GuildPage.tsx')
}, 30_000)

beforeEach(() => {
  api.me.mockResolvedValue({ id: 'u1', name: 'Mei' })
  api.guilds.mockResolvedValue(guilds)
  api.guild.mockImplementation(async (id: string) => ({ guild: guilds.find((g) => g.id === id), block: null, state: playerState() }))
  api.home.mockResolvedValue({ shared: [], mine: [], recent: [] })
})

afterEach(() => {
  stopPrefsSync()
  themeStore.value = undefined
  document.documentElement.removeAttribute('data-theme')
  vi.clearAllMocks()
  window.localStorage.clear()
  window.history.replaceState(null, '', '/')
})

describe('entry flow', () => {
  it('shows the login screen when signed out, with returnTo for a guild link', async () => {
    api.me.mockRejectedValue(new ApiError(401, 'unauthenticated', 'x'))
    window.history.replaceState(null, '', `/g/${G1}`)
    render(<App />)
    expect(await screen.findByRole('heading', { name: 'dcdj' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '使用 Discord 登入' })).toHaveAttribute('href', `/auth/login?returnTo=${encodeURIComponent(`/g/${G1}`)}`)
  })

  it('shows the login notice and strips the flag from the URL', async () => {
    api.me.mockRejectedValue(new ApiError(401, 'unauthenticated', 'x'))
    window.history.replaceState(null, '', '/?login=denied')
    render(<App />)
    expect(await screen.findByRole('alert')).toHaveTextContent('你取消了登入')
    expect(window.location.search).toBe('')
  })

  it('goes straight to the remembered server when it is still in the list', async () => {
    rememberGuild(G2)
    render(<App />)
    await waitFor(() => expect(window.location.pathname).toBe(`/g/${G2}`))
    expect(await screen.findByRole('region', { name: '播放器' })).toBeInTheDocument()
    expect(api.guild).toHaveBeenCalledWith(G2)
  })

  it('shows the picker when nothing is remembered, and remembers the chosen server', async () => {
    render(<App />)
    await userEvent.click(await screen.findByRole('link', { name: /實驗室/ }))
    await waitFor(() => expect(window.location.pathname).toBe(`/g/${G2}`))
    await screen.findByRole('region', { name: '播放器' })
    await waitFor(() => expect(readLastGuild()).toBe(G2))
  })

  it('shows the picker when the remembered server is gone', async () => {
    rememberGuild('999999999999999999')
    render(<App />)
    expect(await screen.findByRole('heading', { name: '選擇伺服器' })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/')
  })

  it('falls back to the picker with a toast when access to the server is lost', async () => {
    rememberGuild(G1)
    api.guild.mockRejectedValue(new ApiError(404, 'not_found', 'x'))
    render(<App />)
    expect(await screen.findByRole('heading', { name: '選擇伺服器' })).toBeInTheDocument()
    expect(await screen.findByText('你已經無法存取這個伺服器')).toBeInTheDocument()
    expect(window.location.pathname).toBe('/')
    expect(readLastGuild()).toBeNull()
  })

  it('signs out from the user menu', async () => {
    rememberGuild(G1)
    api.logout.mockResolvedValue(undefined)
    render(<App />)
    await userEvent.click(await screen.findByRole('button', { name: 'Mei' }))
    await userEvent.click(screen.getByRole('menuitem', { name: '登出' }))
    expect(await screen.findByRole('heading', { name: 'dcdj' })).toBeInTheDocument()
    expect(api.logout).toHaveBeenCalled()
  })
})

describe('home page', () => {
  it('is where a server opens, with the rows the server sent and a way to the queue', async () => {
    rememberGuild(G1)
    api.home.mockResolvedValue({
      shared: [],
      mine: [{ id: '5', name: 'Lofi', description: '', trackCount: 3, durationMs: 600_000, covers: [], createdAt: '2026-11-01T10:00:00.000Z', updatedAt: '2026-11-02T10:00:00.000Z', sharedGuildIds: [] }],
      recent: [],
    })
    render(<App />)
    expect(await screen.findByRole('heading', { name: '首頁', level: 1 })).toBeInTheDocument()
    expect(window.location.pathname).toBe(`/g/${G1}`)
    expect(await screen.findByRole('heading', { name: '我的歌單' })).toBeInTheDocument()
    expect(api.home).toHaveBeenCalledWith(G1, expect.any(AbortSignal))
    expect(screen.getByRole('button', { name: /^首頁/ })).toHaveAttribute('aria-current', 'page')
    await userEvent.click(screen.getByRole('button', { name: '開啟佇列' }))
    await waitFor(() => expect(window.location.pathname).toBe(`/g/${G1}/queue`))
    expect(await screen.findByRole('grid', { name: '接下來' })).toBeInTheDocument()
  })
})

describe('keyboard navigation between pages', () => {
  it('G then O goes home from the queue and G then Q comes back', async () => {
    rememberGuild(G1)
    window.history.replaceState(null, '', `/g/${G1}/queue`)
    render(<App />)
    await screen.findByRole('grid', { name: '接下來' })
    await userEvent.keyboard('go')
    await waitFor(() => expect(window.location.pathname).toBe(`/g/${G1}`))
    expect(await screen.findByRole('heading', { name: '首頁', level: 1 })).toBeInTheDocument()
    await userEvent.keyboard('gq')
    await waitFor(() => expect(window.location.pathname).toBe(`/g/${G1}/queue`))
  })
})

describe('queue page', () => {
  it('lists the upcoming tracks with a count in the sidebar and a summary under the title', async () => {
    rememberGuild(G1)
    window.history.replaceState(null, '', `/g/${G1}/queue`)
    render(<App />)
    await screen.findByRole('grid', { name: '接下來' })
    expect(await screen.findAllByRole('row')).toHaveLength(2)
    expect(screen.getByText('接下來 2 首 · 共 8 分鐘')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^佇列s*2$/ })).toBeInTheDocument()
    expect(screen.getByRole('region', { name: '正在播放' })).toHaveTextContent('Song 1')
  })

  it('removes by position and track id through the API and waits for the server to change the list', async () => {
    rememberGuild(G1)
    window.history.replaceState(null, '', `/g/${G1}/queue`)
    api.remove.mockResolvedValue(undefined)
    render(<App />)
    await userEvent.click(await screen.findByRole('button', { name: '從佇列移除《Song 3》' }))
    expect(api.remove).toHaveBeenCalledExactlyOnceWith(G1, 2, 't3')
    // No optimistic update: the stream is mocked, so the row stays (pending) until the server says otherwise.
    expect(screen.getByText('Song 3')).toBeInTheDocument()
  })

  it('shows the empty state and omits the summary when nothing is queued', async () => {
    rememberGuild(G1)
    window.history.replaceState(null, '', `/g/${G1}/queue`)
    api.guild.mockImplementation(async (id: string) => ({ guild: guilds.find((g) => g.id === id), block: null, state: playerState({ queue: [] }) }))
    render(<App />)
    // once on the now-playing card (nothing follows) and once as the list's empty state
    await waitFor(() => expect(screen.getAllByText('接下來沒有歌曲')).toHaveLength(2))
    expect(screen.queryByText(/首 · 共/)).toBeNull()
    expect(screen.getByRole('button', { name: '佇列' })).toBeInTheDocument()
  })

  it('disables removal while the viewer cannot control playback', async () => {
    rememberGuild(G1)
    window.history.replaceState(null, '', `/g/${G1}/queue`)
    api.guild.mockImplementation(async (id: string) => ({ guild: guilds.find((g) => g.id === id), block: 'join-voice', state: playerState() }))
    render(<App />)
    expect(await screen.findByRole('button', { name: '從佇列移除《Song 2》' })).toBeDisabled()
  })
})

describe('language switch', () => {
  it('re-renders in place: same DOM, no refetch, new language', async () => {
    rememberGuild(G1)
    render(<App />)
    const player = await screen.findByRole('region', { name: '播放器' })
    const meCalls = api.me.mock.calls.length
    const guildCalls = api.guild.mock.calls.length

    act(() => localeStore.set('en'))

    expect(await screen.findByRole('region', { name: 'Player' })).toBe(player)
    expect(player.isConnected).toBe(true)
    expect(api.me).toHaveBeenCalledTimes(meCalls)
    expect(api.guild).toHaveBeenCalledTimes(guildCalls)
    expect(screen.queryByRole('region', { name: '播放器' })).toBeNull()
  })
})

describe('settings and preferences', () => {
  it('applies the preferences the server stored for the viewer, over what this browser remembered', async () => {
    api.me.mockResolvedValue({ id: 'u1', name: 'Mei', prefs: { theme: 'dark', locale: 'zh-TW', upNextOpen: true } })
    window.localStorage.setItem('dcdj:theme', 'light')
    themeStore.value = undefined
    rememberGuild(G1)
    render(<App />)
    await screen.findByRole('region', { name: '播放器' })
    expect(document.documentElement).toHaveAttribute('data-theme', 'dark')
    expect(window.localStorage.getItem('dcdj:up-next-open')).toBe('true')
  })

  it('saves a change made from the sidebar toggle to the server', async () => {
    api.me.mockResolvedValue({ id: 'u1', name: 'Mei', prefs: { theme: 'light', locale: 'zh-TW', upNextOpen: false } })
    api.putPrefs.mockResolvedValue(undefined)
    rememberGuild(G1)
    render(<App />)
    await userEvent.click(await screen.findByRole('button', { name: '切換為深色' }))
    expect(api.putPrefs).toHaveBeenCalledWith({ theme: 'dark' })
  })

  it('opens the settings from the user menu, and Back returns to the server', async () => {
    rememberGuild(G1)
    render(<App />)
    await userEvent.click(await screen.findByRole('button', { name: 'Mei' }))
    await userEvent.click(screen.getByRole('menuitem', { name: '設定' }))
    expect(await screen.findByRole('heading', { name: '設定', level: 1 })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/settings/personal')
    expect(screen.queryByRole('tab', { name: '系統' })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: '返回' }))
    await waitFor(() => expect(window.location.pathname).toBe(`/g/${G1}`))
    expect(await screen.findByRole('region', { name: '播放器' })).toBeInTheDocument()
  })

  it('shows the System tab to the owner on a direct link', async () => {
    api.me.mockResolvedValue({ id: 'u1', name: 'Mei', owner: true })
    api.admin.mockReturnValue(new Promise(() => {}))
    window.history.replaceState(null, '', '/settings/system')
    render(<App />)
    expect(await screen.findByRole('tab', { name: '系統' })).toHaveAttribute('aria-selected', 'true')
  })

  it('sends a non-owner from the System link to Personal', async () => {
    window.history.replaceState(null, '', '/settings/system')
    render(<App />)
    await waitFor(() => expect(window.location.pathname).toBe('/settings/personal'))
    expect(screen.queryByRole('tab', { name: '系統' })).toBeNull()
  })

  it('lands on the server settings of the last opened server', async () => {
    api.getSettings.mockResolvedValue({ settings: { djEnabled: false, djRoleId: null, autoplay: true, defaultVolume: 100, idleLeaveSeconds: 300, loudnorm: false, showRequesterChart: true }, canEdit: true, roles: [] })
    rememberGuild(G2)
    window.history.replaceState(null, '', '/settings/server')
    render(<App />)
    await waitFor(() => expect(window.location.pathname).toBe(`/settings/server/${G2}`))
    expect(await screen.findByRole('switch', { name: '自動播放' })).toBeChecked()
    expect(api.getSettings).toHaveBeenCalledWith(G2)
  })
})
