import { describe, expect, it } from 'vitest'
import { ACCENT_RGB, TONE, hslToRgb, luminance, paletteFromPixels, rgbToHsl, tonePalette } from './palette.ts'
import type { Rgb } from './types.ts'

/** An RGBA buffer made of `count` pixels of each given color. */
function pixels(...parts: [Rgb, number][]): Uint8ClampedArray {
  const out: number[] = []
  for (const [c, n] of parts) for (let i = 0; i < n; i++) out.push(c[0], c[1], c[2], 255)
  return Uint8ClampedArray.from(out)
}

describe('HSL conversion', () => {
  it('round-trips colors', () => {
    for (const rgb of [[200, 40, 90], [20, 160, 220], [128, 128, 128], [255, 255, 0]] as Rgb[]) {
      hslToRgb(rgbToHsl(rgb)).forEach((v, i) => expect(v).toBeCloseTo(rgb[i]!, 0))
    }
  })
})

describe('paletteFromPixels', () => {
  it('returns five colors, the biggest vivid area first', () => {
    const p = paletteFromPixels(pixels([[220, 30, 40], 300], [[30, 60, 220], 200], [[240, 220, 40], 100], [[40, 200, 90], 60], [[20, 20, 20], 40]))!
    expect(p.colors).toHaveLength(5)
    expect(p.grey).toBe(false)
    const [h] = rgbToHsl(p.colors[0]!)
    expect(h < 0.05 || h > 0.95).toBe(true) // red first
  })

  it('weights area by saturation: a small vivid patch beats a larger gray one', () => {
    const p = paletteFromPixels(pixels([[120, 120, 122], 400], [[230, 40, 40], 150]))!
    expect(rgbToHsl(p.colors[0]!)[1]).toBeGreaterThan(0.5)
  })

  it('swaps in the brand purple as the second color for a gray cover', () => {
    const grays: [Rgb, number][] = [[[10, 10, 10], 50], [[70, 70, 70], 50], [[130, 130, 130], 50], [[190, 190, 190], 50], [[245, 245, 245], 50]]
    const p = paletteFromPixels(pixels(...grays))!
    expect(p.grey).toBe(true)
    expect(p.colors).toHaveLength(5)
    expect(p.colors[1]).toEqual(ACCENT_RGB)
  })

  it('pads when there are fewer distinct colors than clusters, and handles a single pixel', () => {
    expect(paletteFromPixels(pixels([[200, 50, 50], 1]))!.colors).toHaveLength(5)
    expect(paletteFromPixels(pixels([[200, 50, 50], 30]))!.colors).toHaveLength(5)
  })

  it('ignores transparent pixels and reports nothing for an empty or fully transparent buffer', () => {
    expect(paletteFromPixels(new Uint8ClampedArray())).toBeNull()
    expect(paletteFromPixels(Uint8ClampedArray.from([255, 0, 0, 0, 0, 255, 0, 10]))).toBeNull()
  })
})

describe('tonePalette', () => {
  const raw: Rgb[] = [[230, 40, 40], [40, 60, 230], [240, 220, 40], [40, 200, 90], [10, 10, 10]]

  it('keeps the dark scheme in lightness 0.26-0.56 (and under the luminance cap), the light scheme in 0.68-0.86', () => {
    for (const c of tonePalette(raw, 'dark').c) {
      expect(luminance(c)).toBeLessThanOrEqual(TONE.dark.maxLuminance + 1e-6)
      expect(rgbToHsl(c)[2]).toBeLessThanOrEqual(0.56 + 1e-6)
    }
    for (const c of tonePalette(raw, 'light').c) {
      const l = rgbToHsl(c)[2]
      expect(l).toBeGreaterThanOrEqual(0.68 - 1e-6)
      expect(l).toBeLessThanOrEqual(0.86 + 1e-6)
    }
  })

  it('makes base/deep very dark in dark mode and very light in light mode', () => {
    const dark = tonePalette(raw, 'dark')
    expect(rgbToHsl(dark.base)[2]).toBeCloseTo(0.1, 1)
    expect(rgbToHsl(dark.deep)[2]).toBeCloseTo(0.05, 1)
    const light = tonePalette(raw, 'light')
    expect(rgbToHsl(light.base)[2]).toBeCloseTo(0.92, 1)
    expect(rgbToHsl(light.deep)[2]).toBeCloseTo(0.95, 1)
  })

  it('makes the vivid set saturated at lightness 0.6', () => {
    for (const c of tonePalette(raw, 'dark').vivid) {
      const [, s, l] = rgbToHsl(c)
      expect(s).toBeGreaterThanOrEqual(0.77)
      expect(l).toBeCloseTo(0.6, 1)
    }
  })

  it('returns channels inside 0..255 for any input', () => {
    for (const mode of ['dark', 'light'] as const) {
      const p = tonePalette([[0, 0, 0], [255, 255, 255], [255, 0, 0], [0, 255, 0], [0, 0, 255]], mode)
      for (const c of [...p.c, p.base, p.deep, ...p.vivid]) for (const v of c) expect(v >= -0.5 && v <= 255.5).toBe(true)
    }
  })
})
