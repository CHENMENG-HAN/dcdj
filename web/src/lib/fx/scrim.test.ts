import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { SCRIM_FLOOR, SCRIM_INITIAL, SCRIM_MAX, STAGE, canvasOpacity, nextScrim, pixelContrast, shownColor, worstContrast } from './scrim.ts'

describe('nextScrim', () => {
  it('raises the scrim by 0.05 while the worst ratio is under 4.5, up to 0.6', () => {
    expect(nextScrim(0.2, 3)).toBe(0.25)
    expect(nextScrim(0.55, 4.49)).toBe(0.6)
    expect(nextScrim(0.6, 1)).toBe(SCRIM_MAX)
    let s = SCRIM_INITIAL
    for (let i = 0; i < 20; i++) s = nextScrim(s, 2)
    expect(s).toBe(SCRIM_MAX)
  })

  it('lowers it by 0.05 above 6:1 but never under 0.15', () => {
    expect(nextScrim(0.4, 7)).toBe(0.35)
    expect(nextScrim(0.2, 6.5)).toBe(0.15)
    expect(nextScrim(0.15, 20)).toBe(SCRIM_FLOOR)
    expect(nextScrim(0.1, 20)).toBe(0.1) // already below the floor: left alone
  })

  it('holds between 4.5 and 6', () => {
    for (const r of [4.5, 5, 6]) expect(nextScrim(0.3, r)).toBe(0.3)
  })

  it('does not drift by floating point', () => {
    let s = 0.15
    for (let i = 0; i < 9; i++) s = nextScrim(s, 1)
    expect(s).toBe(0.6)
  })
})

describe('shown color and contrast', () => {
  it('composites the canvas at its opacity over the page, then the scrim', () => {
    expect(shownColor([255, 255, 255], 'dark', 1, 0)).toEqual([255, 255, 255])
    expect(shownColor([255, 255, 255], 'dark', 0, 0)).toEqual(STAGE.dark.bg)
    expect(shownColor([200, 200, 200], 'dark', 1, 0.5)).toEqual([100, 100, 100])
    expect(shownColor([100, 100, 100], 'light', 1, 0.5)).toEqual([177.5, 177.5, 177.5])
  })

  it('a stronger scrim never lowers the contrast of muted text', () => {
    for (const mode of ['dark', 'light'] as const) {
      const px: [number, number, number] = mode === 'dark' ? [200, 180, 40] : [90, 90, 200]
      expect(pixelContrast(px, mode, 1, 0.6)).toBeGreaterThan(pixelContrast(px, mode, 1, 0))
    }
  })

  it('worstContrast takes the minimum over the buffer', () => {
    const buf = Uint8ClampedArray.from([0, 0, 0, 255, 250, 250, 40, 255])
    expect(worstContrast(buf, 'dark', 1, 0)).toBeCloseTo(pixelContrast([250, 250, 40], 'dark', 1, 0), 6)
    expect(worstContrast(new Uint8ClampedArray(), 'dark', 1, 0)).toBe(Infinity)
  })

  it('maps intensity to canvas opacity 0.25 + 0.75 x', () => {
    expect(canvasOpacity(0)).toBe(0.25)
    expect(canvasOpacity(1)).toBe(1)
    expect(canvasOpacity(0.8)).toBeCloseTo(0.85, 6)
  })

  it('uses the page and muted-text colors of tokens.css', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/styles/tokens.css'), 'utf8')
    const hex = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16))
    const dark = css.slice(css.search(/^:root,/m), css.indexOf('@media (prefers'))
    const light = css.slice(css.search(/^\[data-theme='light'\] \{/m), css.indexOf('@theme {'))
    for (const [mode, block] of [['dark', dark], ['light', light]] as const) {
      expect(STAGE[mode].bg).toEqual(hex(/--bg:\s*(#\w+)/.exec(block)![1]!))
      expect(STAGE[mode].textMuted).toEqual(hex(/--text-muted:\s*(#\w+)/.exec(block)![1]!))
    }
  })
})
