import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach, beforeEach, expect } from 'vitest'
import '@/i18n/index.ts'
import { localeStore } from '@/lib/locale.ts'
import * as axeMatchers from 'vitest-axe/matchers'

expect.extend(axeMatchers)

afterEach(() => {
  cleanup()
  // React Aria's live announcer is a node on <body> that outlives the test and, after a busy button, holds `role=img` nodes whose
  // label is gone: axe flags it, and it is not part of what a user sees.
  document.querySelector('[data-live-announcer]')?.remove()
})

// jsdom reports navigator.language en-US; the existing tests read the Traditional Chinese strings, so
// every test starts in zh-TW (kept in memory only: nothing is written to localStorage). Tests of the
// language itself call `localeStore.set` and are reset here.
beforeEach(() => {
  localeStore.value = 'zh-TW'
  localeStore.apply()
})

// jsdom lacks these browser APIs that React Aria and Motion rely on.
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
// Replace (not just fill in) any existing implementation: jsdom's reports 0x0 on observe, which
// would override the fixed element size we provide below.
globalThis.ResizeObserver = ResizeObserverStub as unknown as typeof ResizeObserver
if (typeof window !== 'undefined') window.ResizeObserver = globalThis.ResizeObserver
globalThis.matchMedia ??= ((query: string) => ({
  matches: false,
  media: query,
  onchange: null,
  addEventListener() {},
  removeEventListener() {},
  addListener() {},
  removeListener() {},
  dispatchEvent: () => false,
})) as unknown as typeof matchMedia
Element.prototype.scrollIntoView ??= () => {}

// jsdom has no layout engine, so every element measures 0x0. Report a phone-sized box instead so
// popovers and sliders get a non-empty geometry.
Element.prototype.getBoundingClientRect = function () {
  return { x: 0, y: 0, top: 0, left: 0, right: 360, bottom: 600, width: 360, height: 600, toJSON() {} } as DOMRect
}
Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, get: () => 360 })
Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get: () => 600 })
Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 360 })
Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 600 })

// jsdom has no canvas 2D context (and logs "not implemented" when asked for one): say "none" quietly. Tests that need
// drawing install a fake with `mockCanvasContext` (src/test/canvas.ts).
HTMLCanvasElement.prototype.getContext = (() => null) as never
