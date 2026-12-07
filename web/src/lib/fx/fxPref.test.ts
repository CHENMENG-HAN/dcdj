import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_FX, normalizeFx, readFx, rememberFx, subscribeFx } from './fxPref.ts'

beforeEach(() => window.localStorage.clear())
afterEach(() => vi.restoreAllMocks())

describe('normalizeFx', () => {
  it('keeps valid values and rounds numbers', () => {
    expect(normalizeFx({ style: 'neon', intensity: 33.4, speed: 250 })).toEqual({ style: 'neon', intensity: 33, speed: 250 })
  })
  it('falls back per field for unknown styles, non-numbers and out-of-range values', () => {
    expect(normalizeFx({ style: 'plasma', intensity: 'x', speed: Number.NaN })).toEqual(DEFAULT_FX)
    expect(normalizeFx({ intensity: -5, speed: 9000 })).toEqual({ ...DEFAULT_FX, intensity: 0, speed: 300 })
    expect(normalizeFx(null)).toEqual(DEFAULT_FX)
  })
})

describe('the stored choice', () => {
  it('defaults to Classic, 80, 1.0x', () => {
    expect(readFx()).toEqual({ style: 'classic', intensity: 80, speed: 100 })
  })

  it('round-trips through dcdj:fx and notifies subscribers', () => {
    const listener = vi.fn()
    const off = subscribeFx(listener)
    rememberFx({ style: 'film', intensity: 10, speed: 0 })
    expect(JSON.parse(window.localStorage.getItem('dcdj:fx')!)).toEqual({ style: 'film', intensity: 10, speed: 0 })
    expect(readFx()).toEqual({ style: 'film', intensity: 10, speed: 0 })
    expect(listener).toHaveBeenCalledOnce()
    off()
    rememberFx(DEFAULT_FX)
    expect(listener).toHaveBeenCalledOnce()
  })

  it('returns the same object until the stored value changes', () => {
    rememberFx({ style: 'soft', intensity: 50, speed: 100 })
    expect(readFx()).toBe(readFx())
  })

  it('survives garbage in storage', () => {
    window.localStorage.setItem('dcdj:fx', '{not json')
    expect(readFx()).toEqual(DEFAULT_FX)
    window.localStorage.setItem('dcdj:fx', JSON.stringify({ style: 'x', intensity: 500 }))
    expect(readFx()).toEqual({ ...DEFAULT_FX, intensity: 100 })
  })

  it('keeps the choice in memory when localStorage throws', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => null)
    rememberFx({ style: 'aurora', intensity: 20, speed: 100 })
    expect(readFx().style).toBe('aurora')
  })

  it('does not throw when reading is blocked', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    expect(() => readFx()).not.toThrow()
  })
})
