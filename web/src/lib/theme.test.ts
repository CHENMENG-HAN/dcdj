import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyPreference, effectiveScheme, parsePreference, readPreference, themeStore, writePreference, type ThemePreference } from './theme.ts'

beforeEach(() => {
  window.localStorage.clear()
  document.documentElement.removeAttribute('data-theme')
  themeStore.value = undefined
})
afterEach(() => vi.restoreAllMocks())

describe('parsePreference', () => {
  it('accepts the three values and treats anything else as system', () => {
    expect(parsePreference('light')).toBe('light')
    expect(parsePreference('dark')).toBe('dark')
    expect(parsePreference('system')).toBe('system')
    for (const bad of [null, undefined, '', 'Dark', 'auto', 1, {}]) expect(parsePreference(bad)).toBe('system')
  })
})

describe('effectiveScheme', () => {
  it.each([
    ['system', true, 'light'],
    ['system', false, 'dark'],
    ['light', true, 'light'],
    ['light', false, 'light'],
    ['dark', true, 'dark'],
    ['dark', false, 'dark'],
  ] as [ThemePreference, boolean, string][])('preference %s, system light=%s -> %s', (pref, light, expected) => {
    expect(effectiveScheme(pref, light)).toBe(expected)
  })
})

describe('stored preference', () => {
  it('defaults to system and round-trips an explicit choice under dcdj:theme', () => {
    expect(readPreference()).toBe('system')
    writePreference('dark')
    expect(window.localStorage.getItem('dcdj:theme')).toBe('dark')
    expect(readPreference()).toBe('dark')
    writePreference('light')
    expect(readPreference()).toBe('light')
  })

  it('removes the key for system and ignores a garbage value', () => {
    writePreference('dark')
    writePreference('system')
    expect(window.localStorage.getItem('dcdj:theme')).toBeNull()
    window.localStorage.setItem('dcdj:theme', 'purple')
    expect(readPreference()).toBe('system')
  })

  it('survives storage that throws on read and write', () => {
    const blocked = () => {
      throw new Error('blocked')
    }
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(blocked)
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(blocked)
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(blocked)
    expect(readPreference()).toBe('system')
    expect(() => writePreference('dark')).not.toThrow()
    expect(() => writePreference('system')).not.toThrow()
    // The choice still works for this visit.
    themeStore.set('dark')
    expect(themeStore.get()).toBe('dark')
    expect(document.documentElement).toHaveAttribute('data-theme', 'dark')
  })
})

describe('applyPreference', () => {
  it('sets data-theme for an explicit choice and removes it for system', () => {
    applyPreference('dark')
    expect(document.documentElement).toHaveAttribute('data-theme', 'dark')
    applyPreference('light')
    expect(document.documentElement).toHaveAttribute('data-theme', 'light')
    applyPreference('system')
    expect(document.documentElement).not.toHaveAttribute('data-theme')
  })
})

describe('themeStore', () => {
  it('stores, applies and notifies on set', () => {
    const listener = vi.fn()
    const off = themeStore.subscribe(listener)
    themeStore.set('light')
    expect(listener).toHaveBeenCalledOnce()
    expect(window.localStorage.getItem('dcdj:theme')).toBe('light')
    expect(document.documentElement).toHaveAttribute('data-theme', 'light')
    off()
  })

  it('follows another tab through the storage event, and stops after unsubscribe', () => {
    const listener = vi.fn()
    const off = themeStore.subscribe(listener)
    window.localStorage.setItem('dcdj:theme', 'dark')
    window.dispatchEvent(new StorageEvent('storage', { key: 'dcdj:theme', newValue: 'dark' }))
    expect(themeStore.get()).toBe('dark')
    expect(document.documentElement).toHaveAttribute('data-theme', 'dark')
    expect(listener).toHaveBeenCalledOnce()

    // Another key is none of its business; a cleared store (key null) means system.
    window.dispatchEvent(new StorageEvent('storage', { key: 'other', newValue: 'x' }))
    expect(listener).toHaveBeenCalledOnce()
    window.localStorage.clear()
    window.dispatchEvent(new StorageEvent('storage', { key: null }))
    expect(themeStore.get()).toBe('system')
    expect(document.documentElement).not.toHaveAttribute('data-theme')

    off()
    listener.mockClear()
    window.dispatchEvent(new StorageEvent('storage', { key: 'dcdj:theme', newValue: 'light' }))
    expect(listener).not.toHaveBeenCalled()
  })
})
