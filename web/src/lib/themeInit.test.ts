import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LOCALE_KEY, effectiveLocale, htmlLang, parseLocalePreference } from './locale.ts'
import { THEME_KEY, applyPreference, parsePreference } from './theme.ts'

/** public/theme-init.js is a plain script (no module, no build): run its text the way a browser would. */
const source = readFileSync(resolve(process.cwd(), 'public/theme-init.js'), 'utf8')
const run = () => new Function(source)()
const attr = () => document.documentElement.getAttribute('data-theme')

beforeEach(() => {
  window.localStorage.clear()
  document.documentElement.removeAttribute('data-theme')
})
afterEach(() => vi.restoreAllMocks())

describe('theme-init.js', () => {
  it('uses the same storage key as the app', () => {
    expect(source).toContain(`'${THEME_KEY}'`)
  })

  it.each(['light', 'dark'])('applies a stored %s choice', (value) => {
    window.localStorage.setItem(THEME_KEY, value)
    run()
    expect(attr()).toBe(value)
  })

  it.each([null, 'system', 'Dark', 'garbage', ''])('leaves the attribute off for %j (follow the system)', (value) => {
    if (value !== null) window.localStorage.setItem(THEME_KEY, value)
    run()
    expect(attr()).toBeNull()
  })

  it('does not throw when storage is blocked', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    expect(run).not.toThrow()
    expect(attr()).toBeNull()
  })

  it('agrees with the app for every stored value', () => {
    for (const value of ['light', 'dark', 'system', 'x', '']) {
      window.localStorage.setItem(THEME_KEY, value)
      document.documentElement.removeAttribute('data-theme')
      run()
      const viaApp = document.createElement('html')
      applyPreference(parsePreference(value), viaApp)
      expect(attr(), value).toBe(viaApp.getAttribute('data-theme'))
    }
  })
})

describe('theme-init.js language', () => {
  const lang = () => document.documentElement.getAttribute('lang')
  const languages = (list: string[]) => vi.spyOn(navigator, 'languages', 'get').mockReturnValue(list)

  beforeEach(() => document.documentElement.removeAttribute('lang'))

  it('uses the same storage key as the app', () => {
    expect(source).toContain(`'${LOCALE_KEY}'`)
  })

  it.each([
    ['en', ['zh-TW'], 'en'],
    ['zh-TW', ['en-US'], 'zh-Hant'],
    [null, ['zh-TW', 'en'], 'zh-Hant'],
    [null, ['en-US', 'zh-TW'], 'en'],
    ['garbage', ['zh-CN'], 'zh-Hant'],
    [null, [], 'en'],
  ])('stored %j with browser %j sets lang %s', (stored, browser, expected) => {
    if (stored !== null) window.localStorage.setItem(LOCALE_KEY, stored)
    languages(browser)
    run()
    expect(lang()).toBe(expected)
  })

  it('agrees with the app', () => {
    for (const stored of [null, 'en', 'zh-TW', 'x']) {
      for (const browser of [['zh-TW'], ['en'], ['fr', 'zh'], []]) {
        window.localStorage.clear()
        if (stored !== null) window.localStorage.setItem(LOCALE_KEY, stored)
        languages(browser)
        run()
        expect(lang(), `${stored} ${browser}`).toBe(htmlLang(effectiveLocale(parseLocalePreference(stored), browser)))
      }
    }
  })

  it('does not throw when storage is blocked', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    languages(['zh-TW'])
    expect(run).not.toThrow()
    expect(lang()).toBe('zh-Hant')
  })
})
