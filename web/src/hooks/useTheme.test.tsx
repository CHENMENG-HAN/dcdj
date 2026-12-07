import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { themeStore, type ThemePreference } from '@/lib/theme.ts'
import { useColorScheme } from './useColorScheme.ts'
import { useTheme } from './useTheme.ts'

/** A controllable prefers-color-scheme: light query. */
function mockSystem(light: boolean) {
  const listeners = new Set<() => void>()
  let matches = light
  window.matchMedia = ((query: string) => ({
    get matches() {
      return matches
    },
    media: query,
    addEventListener: (_: string, l: () => void) => listeners.add(l),
    removeEventListener: (_: string, l: () => void) => listeners.delete(l),
  })) as unknown as typeof matchMedia
  return {
    set(next: boolean) {
      matches = next
      listeners.forEach((l) => l())
    },
    listenerCount: () => listeners.size,
  }
}

const original = window.matchMedia
beforeEach(() => {
  window.localStorage.clear()
  document.documentElement.removeAttribute('data-theme')
  themeStore.value = undefined
})
afterEach(() => {
  window.matchMedia = original
  vi.restoreAllMocks()
})

describe('useTheme: the effective scheme', () => {
  it.each([
    ['system', true, 'light'],
    ['system', false, 'dark'],
    ['light', true, 'light'],
    ['light', false, 'light'],
    ['dark', true, 'dark'],
    ['dark', false, 'dark'],
  ] as [ThemePreference, boolean, string][])('preference %s on a light-system=%s machine shows %s', (pref, light, expected) => {
    mockSystem(light)
    if (pref !== 'system') window.localStorage.setItem('dcdj:theme', pref)
    const { result } = renderHook(() => useTheme())
    expect(result.current.preference).toBe(pref)
    expect(result.current.scheme).toBe(expected)
  })

  it('follows the system while the preference is system, and ignores it otherwise', () => {
    const system = mockSystem(false)
    const { result } = renderHook(() => useTheme())
    expect(result.current.scheme).toBe('dark')
    act(() => system.set(true))
    expect(result.current.scheme).toBe('light')
    act(() => result.current.setPreference('dark'))
    act(() => system.set(false))
    act(() => system.set(true))
    expect(result.current.scheme).toBe('dark')
  })

  it('stops listening to the system on unmount', () => {
    const system = mockSystem(false)
    const { unmount } = renderHook(() => useTheme())
    expect(system.listenerCount()).toBe(1)
    unmount()
    expect(system.listenerCount()).toBe(0)
  })

  it('useColorScheme returns the effective scheme (what the full-screen wash uses)', () => {
    mockSystem(true)
    window.localStorage.setItem('dcdj:theme', 'dark')
    expect(renderHook(() => useColorScheme()).result.current).toBe('dark')
  })
})

describe('useTheme: changing it', () => {
  it('toggle flips the shown scheme and saves an explicit choice', () => {
    mockSystem(true)
    const { result } = renderHook(() => useTheme())
    act(() => result.current.toggle())
    expect(result.current).toMatchObject({ preference: 'dark', scheme: 'dark' })
    expect(window.localStorage.getItem('dcdj:theme')).toBe('dark')
    expect(document.documentElement).toHaveAttribute('data-theme', 'dark')
    act(() => result.current.toggle())
    expect(result.current).toMatchObject({ preference: 'light', scheme: 'light' })
  })

  it('toggle from system goes by the effective scheme: dark system -> light', () => {
    mockSystem(false)
    const { result } = renderHook(() => useTheme())
    act(() => result.current.toggle())
    expect(result.current).toMatchObject({ preference: 'light', scheme: 'light' })
  })

  it('picking system again clears the stored choice and the attribute', () => {
    mockSystem(false)
    const { result } = renderHook(() => useTheme())
    act(() => result.current.setPreference('light'))
    act(() => result.current.setPreference('system'))
    expect(window.localStorage.getItem('dcdj:theme')).toBeNull()
    expect(document.documentElement).not.toHaveAttribute('data-theme')
    expect(result.current.scheme).toBe('dark')
  })

  it('updates when another tab changes the choice', () => {
    mockSystem(false)
    const { result } = renderHook(() => useTheme())
    act(() => {
      window.localStorage.setItem('dcdj:theme', 'light')
      window.dispatchEvent(new StorageEvent('storage', { key: 'dcdj:theme', newValue: 'light' }))
    })
    expect(result.current).toMatchObject({ preference: 'light', scheme: 'light' })
  })
})
