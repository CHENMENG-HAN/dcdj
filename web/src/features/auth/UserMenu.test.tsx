import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { axe } from 'vitest-axe'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { LOCALE_KEY } from '@/lib/locale.ts'
import { themeStore } from '@/lib/theme.ts'
import { UserMenu } from './UserMenu.tsx'

beforeEach(() => {
  window.localStorage.clear()
  document.documentElement.removeAttribute('data-theme')
  themeStore.value = undefined
})

const appearance = () => within(screen.getByRole('group', { name: '外觀' }))
const language = (name = '語言') => within(screen.getByRole('group', { name }))

async function open(onLogout = vi.fn()) {
  render(<UserMenu user={{ id: '1', name: 'Mei' }} onLogout={onLogout} />)
  await userEvent.click(screen.getByRole('button', { name: 'Mei' }))
  return onLogout
}

describe('UserMenu appearance', () => {
  it('offers 跟隨系統 / 淺色 / 深色 as radio items under 外觀, system selected by default', async () => {
    await open()
    expect(screen.getByRole('group', { name: '外觀' })).toBeInTheDocument()
    const radios = appearance().getAllByRole('menuitemradio')
    expect(radios.map((r) => r.textContent)).toEqual(['跟隨系統', '淺色', '深色'])
    expect(appearance().getByRole('menuitemradio', { name: '跟隨系統' })).toBeChecked()
    expect(appearance().getByRole('menuitemradio', { name: '淺色' })).not.toBeChecked()
    // Sign out is still there, and is not a radio.
    expect(screen.getByRole('menuitem', { name: '登出' })).toBeInTheDocument()
  })

  it('shows the stored choice', async () => {
    window.localStorage.setItem('dcdj:theme', 'dark')
    await open()
    expect(appearance().getByRole('menuitemradio', { name: '深色' })).toBeChecked()
  })

  it('choosing one applies and saves it, and picking system clears it', async () => {
    await open()
    await userEvent.click(appearance().getByRole('menuitemradio', { name: '淺色' }))
    expect(document.documentElement).toHaveAttribute('data-theme', 'light')
    expect(window.localStorage.getItem('dcdj:theme')).toBe('light')

    await userEvent.click(screen.getByRole('button', { name: 'Mei' }))
    expect(appearance().getByRole('menuitemradio', { name: '淺色' })).toBeChecked()
    await userEvent.click(appearance().getByRole('menuitemradio', { name: '跟隨系統' }))
    expect(document.documentElement).not.toHaveAttribute('data-theme')
    expect(window.localStorage.getItem('dcdj:theme')).toBeNull()
  })

  it('still signs out', async () => {
    const onLogout = await open()
    await userEvent.click(screen.getByRole('menuitem', { name: '登出' }))
    expect(onLogout).toHaveBeenCalledOnce()
  })

  it('has no axe violations while open', async () => {
    await open()
    expect(await axe(document.body)).toHaveNoViolations()
  })
})

describe('UserMenu language', () => {
  beforeEach(() => {
    window.localStorage.clear()
  })

  it('offers 跟隨系統 / English / 繁體中文 as radio items under 語言, the current choice (zh-TW) selected', async () => {
    await open()
    expect(language().getAllByRole('menuitemradio').map((r) => r.textContent)).toEqual(['跟隨系統', 'English', '繁體中文'])
    expect(language().getByRole('menuitemradio', { name: '繁體中文' })).toBeChecked()
  })

  it('choosing English switches the strings and <html lang>, and saves it', async () => {
    await open()
    await userEvent.click(language().getByRole('menuitemradio', { name: 'English' }))
    expect(document.documentElement).toHaveAttribute('lang', 'en')
    expect(window.localStorage.getItem(LOCALE_KEY)).toBe('en')

    await userEvent.click(screen.getByRole('button', { name: 'Mei' }))
    expect(screen.getByRole('group', { name: 'Appearance' })).toBeInTheDocument()
    expect(language('Language').getByRole('menuitemradio', { name: 'English' })).toBeChecked()
    // The two language names stay in their own language; the system option is localized.
    expect(language('Language').getAllByRole('menuitemradio').map((r) => r.textContent)).toEqual(['Match system', 'English', '繁體中文'])
    expect(screen.getByRole('menuitem', { name: 'Sign out' })).toBeInTheDocument()

    await userEvent.click(language('Language').getByRole('menuitemradio', { name: '繁體中文' }))
    expect(document.documentElement).toHaveAttribute('lang', 'zh-Hant')
    expect(window.localStorage.getItem(LOCALE_KEY)).toBe('zh-TW')
  })

  it('picking system clears the stored choice', async () => {
    await open()
    await userEvent.click(language().getByRole('menuitemradio', { name: 'English' }))
    await userEvent.click(screen.getByRole('button', { name: 'Mei' }))
    await userEvent.click(language('Language').getByRole('menuitemradio', { name: 'Match system' }))
    expect(window.localStorage.getItem(LOCALE_KEY)).toBeNull()
  })
})

describe('UserMenu settings entry', () => {
  it('has a Settings item that opens the settings, above Sign out', async () => {
    const onSettings = vi.fn()
    render(<UserMenu user={{ id: '1', name: 'Mei' }} onSettings={onSettings} onLogout={vi.fn()} />)
    await userEvent.click(screen.getByRole('button', { name: 'Mei' }))
    const items = screen.getAllByRole('menuitem').map((i) => i.textContent)
    expect(items).toEqual(['設定', '登出'])
    await userEvent.click(screen.getByRole('menuitem', { name: '設定' }))
    expect(onSettings).toHaveBeenCalledOnce()
  })

  it('leaves the entry out when there is nowhere to go', async () => {
    render(<UserMenu user={{ id: '1', name: 'Mei' }} onLogout={vi.fn()} />)
    await userEvent.click(screen.getByRole('button', { name: 'Mei' }))
    expect(screen.queryByRole('menuitem', { name: '設定' })).toBeNull()
  })
})
