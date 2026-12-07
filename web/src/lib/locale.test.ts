import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { currentLocale, msg } from '@/i18n/index.ts'
import {
  LOCALE_KEY,
  effectiveLocale,
  htmlLang,
  localeStore,
  parseLocalePreference,
  readLocalePreference,
  systemLocale,
} from './locale.ts'

beforeEach(() => {
  window.localStorage.clear()
})
afterEach(() => vi.restoreAllMocks())

describe('systemLocale', () => {
  it.each([
    [['zh-TW'], 'zh-TW'],
    [['zh'], 'zh-TW'],
    [['zh-Hant-TW', 'en'], 'zh-TW'],
    [['zh-CN', 'en-US'], 'zh-TW'],
    [['ZH-hk'], 'zh-TW'],
    [['en-US', 'zh-TW'], 'en'],
    [['ja', 'zh-TW'], 'en'],
    [['fr'], 'en'],
    [['zhx'], 'en'],
    [[], 'en'],
  ] as const)('%j resolves to %s', (languages, expected) => {
    expect(systemLocale(languages)).toBe(expected)
  })

  it('reads navigator.languages by default, falling back to navigator.language', () => {
    vi.spyOn(navigator, 'languages', 'get').mockReturnValue(['zh-TW', 'en'])
    expect(systemLocale()).toBe('zh-TW')
    vi.spyOn(navigator, 'languages', 'get').mockReturnValue([])
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('zh-Hant')
    expect(systemLocale()).toBe('zh-TW')
  })
})

describe('preference', () => {
  it.each([
    ['en', 'en'],
    ['zh-TW', 'zh-TW'],
    ['system', 'system'],
    ['EN', 'system'],
    ['fr', 'system'],
    ['', 'system'],
    [null, 'system'],
  ])('parses %j as %s', (value, expected) => {
    expect(parseLocalePreference(value)).toBe(expected)
  })

  it('an explicit choice beats the browser, system follows it', () => {
    expect(effectiveLocale('en', ['zh-TW'])).toBe('en')
    expect(effectiveLocale('zh-TW', ['en-US'])).toBe('zh-TW')
    expect(effectiveLocale('system', ['zh-TW'])).toBe('zh-TW')
  })

  it('system resolves against the browser through the store', () => {
    vi.spyOn(navigator, 'languages', 'get').mockReturnValue(['zh-TW'])
    localeStore.set('system')
    expect(localeStore.locale()).toBe('zh-TW')
    vi.spyOn(navigator, 'languages', 'get').mockReturnValue(['en-US'])
    expect(localeStore.locale()).toBe('en')
  })

  it('is stored under dcdj:locale, and system removes the key', () => {
    localeStore.set('en')
    expect(window.localStorage.getItem(LOCALE_KEY)).toBe('en')
    expect(readLocalePreference()).toBe('en')
    localeStore.set('system')
    expect(window.localStorage.getItem(LOCALE_KEY)).toBeNull()
  })

  it('still works for this visit when storage throws', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    expect(readLocalePreference()).toBe('system')
    expect(() => localeStore.set('en')).not.toThrow()
    expect(localeStore.get()).toBe('en')
    expect(localeStore.locale()).toBe('en')
  })

  it('reload picks up a value written elsewhere', () => {
    window.localStorage.setItem(LOCALE_KEY, 'en')
    localeStore.reload()
    expect(localeStore.get()).toBe('en')
  })
})

describe('applying a locale', () => {
  it('msg follows the active dictionary and <html lang> follows it too', () => {
    localeStore.set('zh-TW')
    expect(currentLocale()).toBe('zh-TW')
    expect(msg.nav.queue).toBe('佇列')
    expect(document.documentElement.lang).toBe(htmlLang('zh-TW'))
    expect(document.documentElement.lang).toBe('zh-Hant')

    localeStore.set('en')
    expect(msg.nav.queue).toBe('Queue')
    expect(msg.queue.requestedBy('Mei')).toBe('Requested by Mei')
    expect(document.documentElement.lang).toBe('en')
    expect(document.title).toBe(msg.app.title)
  })

  it('notifies subscribers', () => {
    const l = vi.fn()
    const off = localeStore.subscribe(l)
    localeStore.set('en')
    expect(l).toHaveBeenCalledTimes(1)
    off()
    localeStore.set('zh-TW')
    expect(l).toHaveBeenCalledTimes(1)
  })
})

describe('English plurals', () => {
  it('uses the singular for exactly one', () => {
    localeStore.set('en')
    expect(msg.player.upNextCount(1)).toBe('1 song')
    expect(msg.player.upNextCount(2)).toBe('2 songs')
    expect(msg.search.resultCount(1)).toBe('1 result')
    expect(msg.search.resultCount(0)).toBe('0 results')
    expect(msg.search.addedCount(1)).toBe('Added 1 song')
    expect(msg.player.progressValueText({ m: 0, s: 42 }, { m: 3, s: 51 })).toBe('0 min 42 s of 3 min 51 s')
  })
})
