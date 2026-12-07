import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { axe } from 'vitest-axe'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError, type AdminView, type GuildSettings, type GuildSettingsView, type Me } from '@/api/client.ts'
import { rememberUpNextOpen, readUpNextOpen } from '@/features/player/upNextPref.ts'
import { localeStore } from '@/lib/locale.ts'
import { setPrefsApi, startPrefsSync, stopPrefsSync } from '@/lib/prefsSync.ts'
import { resetShareLikeActivityStore } from '@/lib/shareLikeActivityPref.ts'
import { themeStore } from '@/lib/theme.ts'
import { guild } from '@/test/fixtures.ts'
import { toast } from '@/ui/Toast.tsx'
import { SettingsPage, type SettingsApi } from './SettingsPage.tsx'

vi.mock('@/ui/Toast.tsx', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/ui/Toast.tsx')>()),
  toast: { message: vi.fn(), success: vi.fn(), error: vi.fn() },
}))

const G1 = guild(1)
const G2 = guild(2, { name: '實驗室' })
const guilds = [G1, G2]

const baseSettings: GuildSettings = { djEnabled: false, djRoleId: null, autoplay: false, defaultVolume: 100, idleLeaveSeconds: 300, loudnorm: false, showRequesterChart: true }
const settingsView = (over: Partial<GuildSettingsView> = {}, settings: Partial<GuildSettings> = {}): GuildSettingsView => ({
  settings: { ...baseSettings, ...settings },
  canEdit: true,
  roles: [
    { id: 'r1', name: 'DJ', color: 0xff0000 },
    { id: 'r2', name: 'Members', color: 0 },
  ],
  ...over,
})
const adminView = (): AdminView => ({
  info: { botVersion: '1.2.3', musicVersion: '0.9.0', ytdlpVersion: '2026.11.01', spotify: true, commandScope: 'guild' },
  limits: { maxQueue: 100, maxTrackMinutes: 60, maxPlaylistTracks: 50, maxPlaylists: 100, maxPlaylistSize: 1000 },
  defaults: { idleLeaveSeconds: 300, defaultVolume: 100 },
  guilds: [
    { id: G1.id, name: G1.name, memberCount: 12, connected: true, nowPlaying: 'Song A' },
    { id: G2.id, name: G2.name, memberCount: 1, connected: false },
  ],
})

function fakeApi(over: Partial<SettingsApi> = {}) {
  const api = {
    getSettings: vi.fn(async (_id: string) => settingsView()),
    putSettings: vi.fn(async (_id: string, patch: Partial<GuildSettings>) => ({ settings: { ...baseSettings, ...patch } })),
    admin: vi.fn(async () => adminView()),
    putAdminSettings: vi.fn(async (body: { limits?: object; defaults?: object }) => ({ limits: { ...adminView().limits, ...body.limits }, defaults: { ...adminView().defaults, ...body.defaults } })),
    adminStop: vi.fn(async (_id: string) => undefined),
    adminLeave: vi.fn(async (_id: string) => undefined),
    ...over,
  }
  return api as typeof api & SettingsApi
}

const me = (over: Partial<Me> = {}): Me => ({ id: 'u1', name: 'Mei', ...over })

function setup(props: { tab?: 'personal' | 'server' | 'system'; guildId?: string; me?: Me; api?: ReturnType<typeof fakeApi> } = {}) {
  const api = props.api ?? fakeApi()
  const onNavigate = vi.fn()
  const onBack = vi.fn()
  const view = render(<SettingsPage me={props.me ?? me()} guilds={guilds} tab={props.tab ?? 'personal'} guildId={props.guildId} onNavigate={onNavigate} onBack={onBack} api={api} />)
  return { ...view, api, onNavigate, onBack, user: userEvent.setup() }
}

const putPrefs = vi.fn(async (_prefs: object) => undefined)

beforeEach(() => {
  vi.clearAllMocks()
  window.localStorage.clear()
  document.documentElement.removeAttribute('data-theme')
  themeStore.value = undefined
  resetShareLikeActivityStore()
  localeStore.set('zh-TW')
  setPrefsApi({ putPrefs })
  putPrefs.mockResolvedValue(undefined)
  startPrefsSync({ theme: 'system', locale: 'zh-TW', upNextOpen: false })
  putPrefs.mockClear()
})
afterEach(() => {
  stopPrefsSync()
  window.localStorage.clear()
})

describe('tabs', () => {
  it('shows Personal and Server to everyone, with Personal selected from the URL', () => {
    setup()
    const tabs = screen.getAllByRole('tab')
    expect(tabs.map((t) => t.textContent)).toEqual(['個人', '伺服器'])
    expect(screen.getByRole('tab', { name: '個人' })).toHaveAttribute('aria-selected', 'true')
  })

  it('adds the System tab for the bot owner only', () => {
    setup({ me: me({ owner: true }), tab: 'system' })
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['個人', '伺服器', '系統'])
    expect(screen.getByRole('tab', { name: '系統' })).toHaveAttribute('aria-selected', 'true')
  })

  it('sends a non-owner who opens the System URL back to Personal', async () => {
    const { onNavigate } = setup({ tab: 'system' })
    await waitFor(() => expect(onNavigate).toHaveBeenCalledWith('/settings/personal', { replace: true }))
    expect(screen.getByRole('tab', { name: '個人' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.queryByText('Bot 資訊')).toBeNull()
  })

  it('puts the chosen tab in the URL (the Server tab carries the server)', async () => {
    const { user, onNavigate } = setup({ me: me({ owner: true }), guildId: G2.id })
    await user.click(screen.getByRole('tab', { name: '系統' }))
    expect(onNavigate).toHaveBeenLastCalledWith('/settings/system')
    await user.click(screen.getByRole('tab', { name: '伺服器' }))
    expect(onNavigate).toHaveBeenLastCalledWith(`/settings/server/${G2.id}`)
  })

  it('goes back with the back button', async () => {
    const { user, onBack } = setup()
    await user.click(screen.getByRole('button', { name: '返回' }))
    expect(onBack).toHaveBeenCalledOnce()
  })

  it('has no axe violations on any tab', async () => {
    const { container, rerender } = setup({ me: me({ owner: true }) })
    expect(await axe(container)).toHaveNoViolations()
    rerender(<SettingsPage me={me({ owner: true })} guilds={guilds} tab="server" guildId={G1.id} onNavigate={vi.fn()} onBack={vi.fn()} api={fakeApi()} />)
    await screen.findByRole('switch', { name: 'DJ 模式' })
    expect(await axe(container)).toHaveNoViolations()
    rerender(<SettingsPage me={me({ owner: true })} guilds={guilds} tab="system" onNavigate={vi.fn()} onBack={vi.fn()} api={fakeApi()} />)
    await screen.findByText('Bot 資訊')
    expect(await axe(container)).toHaveNoViolations()
  })
})

describe('Personal tab', () => {
  it('offers theme, language and the up-next default, showing what is set now', () => {
    setup()
    expect(within(screen.getByRole('radiogroup', { name: '外觀' })).getByRole('radio', { name: '跟隨系統' })).toBeChecked()
    expect(within(screen.getByRole('radiogroup', { name: '語言' })).getByRole('radio', { name: '繁體中文' })).toBeChecked()
    expect(within(screen.getByRole('radiogroup', { name: '「接下來」面板' })).getByRole('radio', { name: '收合' })).toBeChecked()
  })

  it('applies a theme at once and saves it to the server', async () => {
    const { user } = setup()
    await user.click(within(screen.getByRole('radiogroup', { name: '外觀' })).getByRole('radio', { name: '深色' }))
    expect(document.documentElement).toHaveAttribute('data-theme', 'dark')
    expect(window.localStorage.getItem('dcdj:theme')).toBe('dark')
    expect(putPrefs).toHaveBeenCalledWith({ theme: 'dark' })
  })

  it('switches the language and saves it', async () => {
    const { user } = setup()
    await user.click(within(screen.getByRole('radiogroup', { name: '語言' })).getByRole('radio', { name: 'English' }))
    expect(document.documentElement).toHaveAttribute('lang', 'en')
    expect(putPrefs).toHaveBeenCalledWith({ locale: 'en' })
    expect(screen.getByRole('radiogroup', { name: 'Appearance' })).toBeInTheDocument()
  })

  it('saves the up-next default and keeps it for the full-screen player', async () => {
    const { user } = setup()
    await user.click(within(screen.getByRole('radiogroup', { name: '「接下來」面板' })).getByRole('radio', { name: '展開' }))
    expect(readUpNextOpen()).toBe(true)
    expect(putPrefs).toHaveBeenCalledWith({ upNextOpen: true })
  })

  it('puts the old value back and says so when the server cannot be reached', async () => {
    putPrefs.mockRejectedValueOnce(new ApiError(0, 'network', 'offline'))
    const { user } = setup()
    await user.click(within(screen.getByRole('radiogroup', { name: '外觀' })).getByRole('radio', { name: '淺色' }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('無法儲存偏好,已還原。請稍後再試。'))
    expect(themeStore.get()).toBe('system')
    expect(document.documentElement).not.toHaveAttribute('data-theme')
    expect(within(screen.getByRole('radiogroup', { name: '外觀' })).getByRole('radio', { name: '跟隨系統' })).toBeChecked()
  })

  it('does not call the server before its preferences have arrived (older server)', async () => {
    stopPrefsSync()
    const { user } = setup()
    await user.click(within(screen.getByRole('radiogroup', { name: '外觀' })).getByRole('radio', { name: '深色' }))
    expect(putPrefs).not.toHaveBeenCalled()
    expect(themeStore.get()).toBe('dark')
  })

  it('toggles shareLikeActivity optimistically, saves to the server, and reverts on failure', async () => {
    const { user } = setup()
    const sw = screen.getByRole('switch', { name: '在房間顯示我的收藏動態' })
    expect(sw).toBeChecked()
    await user.click(sw)
    expect(sw).not.toBeChecked()
    expect(putPrefs).toHaveBeenCalledWith({ shareLikeActivity: false })
    expect(window.localStorage.getItem('dcdj:share-like-activity')).toBe('false')

    putPrefs.mockRejectedValueOnce(new ApiError(0, 'network', 'offline'))
    await user.click(sw)
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('無法儲存偏好,已還原。請稍後再試。'))
    expect(sw).not.toBeChecked()
  })
})

describe('Personal tab: full-screen background (M17)', () => {
  const styleGroup = () => screen.getByRole('radiogroup', { name: '背景風格' })
  const sliderFor = (name: string) => screen.getByRole('slider', { name })

  it('shows six style cards, the default (Classic) selected, with a preview on each', () => {
    setup()
    const radios = within(styleGroup()).getAllByRole('radio')
    expect(radios).toHaveLength(6)
    expect(within(styleGroup()).getByRole('radio', { name: /^經典/ })).toBeChecked()
    expect(within(styleGroup()).getByRole('radio', { name: /^霓虹.*只有深色/ })).toBeInTheDocument()
    // Five drawn previews, and Classic's CSS wash.
    expect(styleGroup().querySelectorAll('[data-fx-style]')).toHaveLength(5)
    expect(styleGroup().querySelectorAll('[data-cover-wash]')).toHaveLength(1)
  })

  it('selects a style at once, remembers it and saves only that field', async () => {
    const { user } = setup()
    await user.click(within(styleGroup()).getByRole('radio', { name: /^極光/ }))
    expect(within(styleGroup()).getByRole('radio', { name: /^極光/ })).toBeChecked()
    expect(JSON.parse(window.localStorage.getItem('dcdj:fx')!)).toMatchObject({ style: 'aurora' })
    expect(putPrefs).toHaveBeenCalledWith({ fxStyle: 'aurora' })
  })

  it('shows the intensity and speed values and saves them when the slider is released', async () => {
    const { user } = setup()
    // Classic (the default) does not move and turns its sliders off: pick a moving style first.
    await user.click(within(styleGroup()).getByRole('radio', { name: /^液態/ }))
    expect(sliderFor('強度')).toHaveValue('80')
    expect(sliderFor('速度')).toHaveValue('100')
    expect(screen.getByText('80%')).toBeInTheDocument()
    expect(screen.getByText('1.0×')).toBeInTheDocument()
    sliderFor('強度').focus()
    await user.keyboard('{ArrowLeft}')
    expect(sliderFor('強度')).toHaveValue('79')
    await waitFor(() => expect(putPrefs).toHaveBeenCalledWith({ fxIntensity: 79 }))
    sliderFor('速度').focus()
    await user.keyboard('{ArrowRight}')
    await waitFor(() => expect(putPrefs).toHaveBeenCalledWith({ fxSpeed: 105 }))
    expect(screen.getByText('1.1×')).toBeInTheDocument()
  })

  it('turns the sliders off for Classic, which does not move', async () => {
    const { user } = setup()
    await user.click(within(styleGroup()).getByRole('radio', { name: /^經典/ }))
    expect(sliderFor('強度')).toBeDisabled()
    expect(sliderFor('速度')).toBeDisabled()
    await user.click(within(styleGroup()).getByRole('radio', { name: /^柔光/ }))
    expect(sliderFor('強度')).toBeEnabled()
  })

  it('puts the old style back and says so when saving fails', async () => {
    putPrefs.mockRejectedValueOnce(new ApiError(0, 'network', 'offline'))
    const { user } = setup()
    await user.click(within(styleGroup()).getByRole('radio', { name: /^膠片/ }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('無法儲存偏好,已還原。請稍後再試。'))
    expect(within(styleGroup()).getByRole('radio', { name: /^經典/ })).toBeChecked()
    expect(JSON.parse(window.localStorage.getItem('dcdj:fx')!)).toMatchObject({ style: 'classic' })
  })

  it('applies the server copy on login and keeps the local one when the server sends none', () => {
    startPrefsSync({ theme: 'system', locale: 'zh-TW', upNextOpen: false, fxStyle: 'neon', fxIntensity: 10, fxSpeed: 250 })
    expect(JSON.parse(window.localStorage.getItem('dcdj:fx')!)).toEqual({ style: 'neon', intensity: 10, speed: 250 })
    startPrefsSync({ theme: 'system', locale: 'zh-TW', upNextOpen: false })
    expect(JSON.parse(window.localStorage.getItem('dcdj:fx')!)).toEqual({ style: 'neon', intensity: 10, speed: 250 })
  })

  it('has no axe violations', async () => {
    const { container } = setup()
    expect(await axe(container)).toHaveNoViolations()
  })
})

describe('applying the server preferences on login', () => {
  it('makes the server copy win over what this browser remembered', () => {
    window.localStorage.setItem('dcdj:theme', 'light')
    themeStore.value = undefined
    rememberUpNextOpen(false)
    startPrefsSync({ theme: 'dark', locale: 'en', upNextOpen: true })
    expect(themeStore.get()).toBe('dark')
    expect(document.documentElement).toHaveAttribute('data-theme', 'dark')
    expect(localeStore.get()).toBe('en')
    expect(readUpNextOpen()).toBe(true)
  })

  it('leaves the local choices alone when the server sends none', () => {
    window.localStorage.setItem('dcdj:theme', 'light')
    themeStore.value = undefined
    startPrefsSync(undefined)
    expect(themeStore.get()).toBe('light')
  })
})

describe('Server tab', () => {
  const sw = (name: string) => screen.findByRole('switch', { name })

  it('shows the settings of the server in the URL', async () => {
    const api = fakeApi({ getSettings: vi.fn(async () => settingsView({}, { autoplay: true, idleLeaveSeconds: 600, defaultVolume: 80 })) })
    setup({ tab: 'server', guildId: G2.id, api })
    expect(await sw('自動播放')).toBeChecked()
    expect(api.getSettings).toHaveBeenCalledWith(G2.id)
    expect(screen.getByRole('switch', { name: 'DJ 模式' })).not.toBeChecked()
    expect(screen.getByRole('button', { name: /10 分鐘/ })).toBeInTheDocument()
    expect(screen.getByRole('slider', { name: '伺服器音量' })).toHaveAttribute('aria-valuetext', '80%')
  })

  it('explains each setting', async () => {
    setup({ tab: 'server', guildId: G1.id })
    await sw('DJ 模式')
    expect(screen.getByText(/立即生效/)).toBeInTheDocument()
    expect(screen.getByText(/從下一首歌開始生效/)).toBeInTheDocument()
    expect(screen.getByText(/只有 DJ 能停止、清空/)).toBeInTheDocument()
  })

  it('is read-only, with the reason, without the Manage Server permission', async () => {
    const api = fakeApi({ getSettings: vi.fn(async () => settingsView({ canEdit: false })) })
    const { user } = setup({ tab: 'server', guildId: G1.id, api })
    expect(await screen.findByText('需要「管理伺服器」權限才能修改這些設定。')).toBeInTheDocument()
    expect(screen.getByRole('switch', { name: 'DJ 模式' })).toBeDisabled()
    expect(screen.getByRole('switch', { name: '自動播放' })).toBeDisabled()
    expect(screen.getByRole('switch', { name: '音量標準化' })).toBeDisabled()
    expect(screen.getByRole('slider', { name: '伺服器音量' })).toBeDisabled()
    expect(screen.getByRole('button', { name: /5 分鐘/ })).toBeDisabled()
    await user.click(screen.getByRole('switch', { name: '自動播放' }))
    expect(api.putSettings).not.toHaveBeenCalled()
  })

  it('has no read-only note when the viewer can edit', async () => {
    setup({ tab: 'server', guildId: G1.id })
    await sw('DJ 模式')
    expect(screen.queryByText(/需要「管理伺服器」權限/)).toBeNull()
  })

  it('saves each switch on its own as soon as it is flipped', async () => {
    const { user, api } = setup({ tab: 'server', guildId: G1.id })
    await user.click(await sw('自動播放'))
    expect(api.putSettings).toHaveBeenLastCalledWith(G1.id, { autoplay: true })
    await user.click(screen.getByRole('switch', { name: '音量標準化' }))
    expect(api.putSettings).toHaveBeenLastCalledWith(G1.id, { loudnorm: true })
    expect(screen.getByRole('switch', { name: '顯示點歌者排行' })).toBeChecked() // on by default
    await user.click(screen.getByRole('switch', { name: '顯示點歌者排行' }))
    expect(api.putSettings).toHaveBeenLastCalledWith(G1.id, { showRequesterChart: false })
    expect(screen.getByRole('switch', { name: '顯示點歌者排行' })).not.toBeChecked()
    expect(screen.getByRole('switch', { name: '自動播放' })).toBeChecked()
  })

  it('enables the DJ role select only while DJ mode is on, showing role colours', async () => {
    const { user, api } = setup({ tab: 'server', guildId: G1.id })
    await sw('DJ 模式')
    const role = () => screen.getByRole('button', { name: /DJ 身分組|未指定/ })
    expect(role()).toBeDisabled()
    await user.click(screen.getByRole('switch', { name: 'DJ 模式' }))
    expect(api.putSettings).toHaveBeenLastCalledWith(G1.id, { djEnabled: true })
    await waitFor(() => expect(role()).toBeEnabled())
    await user.click(role())
    const list = await screen.findByRole('listbox')
    const options = within(list).getAllByRole('option')
    expect(options.map((o) => o.textContent)).toEqual(['未指定', 'DJ', 'Members'])
    // The coloured role has a dot in its colour, the colourless one a neutral dot.
    const dot = options[1]!.querySelector<HTMLElement>('[data-role-dot]')!
    expect(dot.style.backgroundColor).toBe('rgb(255, 0, 0)')
    await user.click(options[1]!)
    expect(api.putSettings).toHaveBeenLastCalledWith(G1.id, { djRoleId: 'r1' })
  })

  it('warns that nobody is restricted while DJ mode is on without a DJ role', async () => {
    const warning = '還沒選擇 DJ 身分組：目前不會限制任何人。'
    const { user, api, container } = setup({ tab: 'server', guildId: G1.id })
    await sw('DJ 模式')
    expect(screen.queryByText(warning)).toBeNull()

    await user.click(screen.getByRole('switch', { name: 'DJ 模式' }))
    const note = await screen.findByText(warning)
    expect(note.closest('[role="status"]')).not.toBeNull()
    const role = screen.getByRole('button', { name: /DJ 身分組|未指定/ })
    await waitFor(() => expect(role).toBeEnabled())
    expect(role).toHaveAccessibleDescription(expect.stringContaining(warning))
    expect(await axe(container)).toHaveNoViolations()

    await user.click(role)
    await user.click(within(await screen.findByRole('listbox')).getByRole('option', { name: 'DJ' }))
    expect(api.putSettings).toHaveBeenLastCalledWith(G1.id, { djRoleId: 'r1' })
    await waitFor(() => expect(screen.queryByText(warning)).toBeNull())
  })

  it('has no DJ role warning when DJ mode is off, even with no role', async () => {
    const api = fakeApi({ getSettings: vi.fn(async () => settingsView({}, { djEnabled: true })) })
    const { user } = setup({ tab: 'server', guildId: G1.id, api })
    await sw('DJ 模式')
    expect(screen.getByText(/還沒選擇 DJ 身分組/)).toBeInTheDocument()
    await user.click(screen.getByRole('switch', { name: 'DJ 模式' }))
    expect(api.putSettings).toHaveBeenLastCalledWith(G1.id, { djEnabled: false })
    await waitFor(() => expect(screen.queryByText(/還沒選擇 DJ 身分組/)).toBeNull())
  })

  it('picks the idle time from sensible choices, and keeps an unusual stored value as a choice', async () => {
    const api = fakeApi({ getSettings: vi.fn(async () => settingsView({}, { idleLeaveSeconds: 90 })) })
    const { user } = setup({ tab: 'server', guildId: G1.id, api })
    await sw('DJ 模式')
    await user.click(screen.getByRole('button', { name: /90 秒/ }))
    const options = within(await screen.findByRole('listbox')).getAllByRole('option').map((o) => o.textContent)
    expect(options).toEqual(['1 分鐘', '90 秒', '2 分鐘', '5 分鐘', '10 分鐘', '15 分鐘', '30 分鐘', '60 分鐘'])
    await user.click(within(screen.getByRole('listbox')).getByRole('option', { name: '10 分鐘' }))
    expect(api.putSettings).toHaveBeenLastCalledWith(G1.id, { idleLeaveSeconds: 600 })
  })

  it('saves the server volume when the slider is released (keyboard step)', async () => {
    const { user, api } = setup({ tab: 'server', guildId: G1.id })
    await sw('DJ 模式')
    screen.getByRole('slider', { name: '伺服器音量' }).focus()
    await user.keyboard('{ArrowRight}')
    await waitFor(() => expect(api.putSettings).toHaveBeenCalledWith(G1.id, { defaultVolume: 101 }))
  })

  it('puts a refused change back and toasts the server message', async () => {
    const api = fakeApi({ putSettings: vi.fn(async () => Promise.reject(new ApiError(403, 'forbidden', '你需要「管理伺服器」權限。'))) })
    const { user } = setup({ tab: 'server', guildId: G1.id, api })
    await user.click(await sw('自動播放'))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('你需要「管理伺服器」權限。'))
    expect(screen.getByRole('switch', { name: '自動播放' })).not.toBeChecked()
    // A 403 means they cannot edit: the page turns read-only.
    expect(screen.getByRole('switch', { name: '自動播放' })).toBeDisabled()
    expect(screen.getByText('需要「管理伺服器」權限才能修改這些設定。')).toBeInTheDocument()
  })

  it('shows a retry when the settings cannot be loaded', async () => {
    const getSettings = vi.fn().mockRejectedValueOnce(new ApiError(503, 'failed', '暫時無法使用')).mockResolvedValue(settingsView())
    const { user } = setup({ tab: 'server', guildId: G1.id, api: fakeApi({ getSettings }) })
    expect(await screen.findByText('無法載入伺服器設定')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '重試' }))
    expect(await sw('DJ 模式')).toBeInTheDocument()
  })

  it('lets the viewer switch to another server', async () => {
    const { user, onNavigate } = setup({ tab: 'server', guildId: G1.id })
    await sw('DJ 模式')
    await user.click(screen.getByRole('button', { name: /Guild 1/ }))
    await user.click(await screen.findByRole('option', { name: '實驗室' }))
    expect(onNavigate).toHaveBeenCalledWith(`/settings/server/${G2.id}`)
  })

  it('asks which server when none is given or remembered', () => {
    setup({ tab: 'server' })
    expect(screen.getByText('選一個伺服器')).toBeInTheDocument()
    const links = within(screen.getByRole('list', { name: '伺服器' })).getAllByRole('link')
    expect(links.map((l) => l.getAttribute('href'))).toEqual([`/settings/server/${G1.id}`, `/settings/server/${G2.id}`])
  })

  it('falls back to the last opened server', async () => {
    window.localStorage.setItem('dcdj:last-guild', G2.id)
    const { onNavigate, api } = setup({ tab: 'server' })
    await waitFor(() => expect(onNavigate).toHaveBeenCalledWith(`/settings/server/${G2.id}`, { replace: true }))
    await waitFor(() => expect(api.getSettings).toHaveBeenCalledWith(G2.id))
  })
})

describe('System tab', () => {
  const open = async () => {
    const s = setup({ tab: 'system', me: me({ owner: true }) })
    await screen.findByText('Bot 資訊')
    return s
  }
  const field = (name: string) => screen.getByRole('textbox', { name })

  it('shows the versions, Spotify and command scope', async () => {
    await open()
    const info = within(screen.getByRole('region', { name: 'Bot 資訊' }))
    expect(info.getByText('1.2.3')).toBeInTheDocument()
    expect(info.getByText('0.9.0')).toBeInTheDocument()
    expect(info.getByText('2026.11.01')).toBeInTheDocument()
    expect(info.getByText('已啟用')).toBeInTheDocument()
    expect(info.getByText('只在開發用伺服器')).toBeInTheDocument()
  })

  it('checks each number against its range and keeps Save off while one is wrong', async () => {
    const { user, api } = await open()
    const queue = field('佇列上限')
    await user.clear(queue)
    await user.type(queue, '0')
    await user.tab()
    expect(await screen.findByText('請輸入 1 到 5000 的整數')).toBeInTheDocument()
    expect(queue).toBeInvalid()
    expect(screen.getByRole('button', { name: '儲存' })).toBeDisabled()
    await user.clear(queue)
    await user.type(queue, '5001')
    await user.tab()
    expect(screen.getByText('請輸入 1 到 5000 的整數')).toBeInTheDocument()
    await user.clear(field('預設音量'))
    await user.type(field('預設音量'), '151')
    await user.tab()
    expect(screen.getByText('請輸入 0 到 150 的整數')).toBeInTheDocument()
    expect(api.putAdminSettings).not.toHaveBeenCalled()
  })

  it('has the playlist limits, checks their ranges, and saves them with the other limits', async () => {
    const { user, api } = await open()
    expect(field('每人歌單數上限')).toHaveValue('100')
    expect(field('每個歌單歌曲上限')).toHaveValue('1000')
    await user.clear(field('每人歌單數上限'))
    await user.type(field('每人歌單數上限'), '1001')
    await user.tab()
    expect(await screen.findByText('請輸入 1 到 1000 的整數')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '儲存' })).toBeDisabled()
    await user.clear(field('每個歌單歌曲上限'))
    await user.type(field('每個歌單歌曲上限'), '5001')
    await user.tab()
    expect(screen.getByText('請輸入 1 到 5000 的整數')).toBeInTheDocument()
    await user.clear(field('每人歌單數上限'))
    await user.type(field('每人歌單數上限'), '20')
    await user.clear(field('每個歌單歌曲上限'))
    await user.type(field('每個歌單歌曲上限'), '300')
    await user.click(screen.getByRole('button', { name: '儲存' }))
    await waitFor(() => expect(api.putAdminSettings).toHaveBeenCalledWith({ limits: { maxPlaylists: 20, maxPlaylistSize: 300 } }))
  })

  it('saves only what changed, grouped as limits and defaults', async () => {
    const { user, api } = await open()
    await user.clear(field('佇列上限'))
    await user.type(field('佇列上限'), '250')
    await user.clear(field('預設音量'))
    await user.type(field('預設音量'), '90')
    await user.click(screen.getByRole('button', { name: '儲存' }))
    await waitFor(() => expect(api.putAdminSettings).toHaveBeenCalledWith({ limits: { maxQueue: 250 }, defaults: { defaultVolume: 90 } }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('已儲存'))
    expect(field('佇列上限')).toHaveValue('250')
  })

  it('lists every server with its state', async () => {
    await open()
    const list = screen.getByRole('list', { name: '伺服器' })
    const rows = within(list).getAllByRole('listitem')
    expect(rows).toHaveLength(2)
    expect(rows[0]).toHaveTextContent('Guild 1')
    expect(rows[0]).toHaveTextContent('12 位成員')
    expect(rows[0]).toHaveTextContent('正在播放:Song A')
    expect(rows[1]).toHaveTextContent('不在語音頻道')
    // Stop is only for a server where the bot is in a voice channel.
    expect(screen.getByRole('button', { name: '停止「Guild 1」的播放' })).toBeEnabled()
    expect(screen.getByRole('button', { name: '停止「實驗室」的播放' })).toBeDisabled()
  })

  it('stops playback in a server straight away', async () => {
    const { user, api } = await open()
    await user.click(screen.getByRole('button', { name: '停止「Guild 1」的播放' }))
    await waitFor(() => expect(api.adminStop).toHaveBeenCalledWith(G1.id))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('已停止「Guild 1」的播放'))
  })

  it('asks before leaving a server, naming it, and does nothing on Cancel', async () => {
    const { user, api } = await open()
    await user.click(screen.getByRole('button', { name: '讓 bot 離開「實驗室」' }))
    const dialog = await screen.findByRole('alertdialog')
    expect(within(dialog).getByRole('heading', { name: '要讓 bot 離開「實驗室」嗎?' })).toBeInTheDocument()
    expect(dialog).toHaveTextContent('無法從這裡復原')
    // Cancel has the focus: the safe answer.
    expect(within(dialog).getByRole('button', { name: '取消' })).toHaveFocus()
    await user.click(within(dialog).getByRole('button', { name: '取消' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(api.adminLeave).not.toHaveBeenCalled()
  })

  it('leaves the server once confirmed, then refreshes the list', async () => {
    const { user, api } = await open()
    await user.click(screen.getByRole('button', { name: '讓 bot 離開「實驗室」' }))
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: '離開伺服器' }))
    await waitFor(() => expect(api.adminLeave).toHaveBeenCalledWith(G2.id))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('bot 已離開「實驗室」'))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(api.admin).toHaveBeenCalledTimes(2)
  })

  it('keeps the dialog open and toasts the reason when leaving fails', async () => {
    const api = fakeApi({ adminLeave: vi.fn(async () => Promise.reject(new ApiError(500, 'failed', '離開失敗'))) })
    const s = setup({ tab: 'system', me: me({ owner: true }), api })
    await screen.findByText('Bot 資訊')
    await s.user.click(screen.getByRole('button', { name: '讓 bot 離開「實驗室」' }))
    await s.user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: '離開伺服器' }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('離開失敗'))
    expect(screen.getByRole('alertdialog')).toBeInTheDocument()
  })

  it('shows a retry when the system information cannot be loaded', async () => {
    const admin = vi.fn().mockRejectedValueOnce(new ApiError(503, 'failed', '暫時無法使用')).mockResolvedValue(adminView())
    const s = setup({ tab: 'system', me: me({ owner: true }), api: fakeApi({ admin }) })
    expect(await screen.findByText('無法載入系統資訊')).toBeInTheDocument()
    await s.user.click(screen.getByRole('button', { name: '重試' }))
    expect(await screen.findByText('Bot 資訊')).toBeInTheDocument()
  })
})
