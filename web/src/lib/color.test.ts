import { describe, expect, it } from 'vitest'
import { dominantTint, oklchToRgb, paletteFromPixels, rgbToOklch, washBackground, washColors } from './color.ts'
import { AURORA_ALPHA } from './fx/draw.ts'
import { fxScheme } from './fx/meta.ts'
import { DEMO_COLORS, NEUTRAL_COLORS, hslToRgb, rgbToHsl, tonePalette } from './fx/palette.ts'
import { SCRIM_MAX, canvasOpacity, pixelContrast } from './fx/scrim.ts'
import type { FxStyle } from './fx/types.ts'

function pixels(...rgba: number[][]) {
  return Uint8ClampedArray.from(rgba.flat())
}

type Rgb = [number, number, number]

const luminance = ([r, g, b]: Rgb) => {
  const lin = (v: number) => {
    const s = v / 255
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
}
const hex = (h: string): Rgb => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) as Rgb
const contrast = (a: Rgb, b: Rgb) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi! + 0.05) / (lo! + 0.05)
}

describe('OKLCH conversion', () => {
  it('round-trips colors', () => {
    const samples: [number, number, number][] = [
      [200, 40, 90],
      [20, 160, 220],
      [128, 128, 128],
    ]
    for (const rgb of samples) {
      const back = oklchToRgb(rgbToOklch(rgb[0], rgb[1], rgb[2]))
      back.forEach((v, i) => expect(v).toBeCloseTo(rgb[i]!, 0))
    }
  })

  it('treats white as lightness 1 and black as 0', () => {
    expect(rgbToOklch(255, 255, 255).l).toBeCloseTo(1, 2)
    expect(rgbToOklch(0, 0, 0).l).toBeCloseTo(0, 2)
  })
})

describe('dominantTint', () => {
  it('finds the hue of a mostly blue image', () => {
    const t = dominantTint(pixels([30, 60, 220, 255], [30, 60, 220, 255], [40, 70, 210, 255], [200, 30, 30, 255]))!
    expect(t.h).toBeGreaterThan(240)
    expect(t.h).toBeLessThan(285)
    expect(t.c).toBeGreaterThan(0.1)
  })

  it('prefers a vivid accent over a large gray area', () => {
    const gray = Array.from({ length: 30 }, () => [120, 120, 120, 255])
    const t = dominantTint(pixels(...gray, [230, 40, 40, 255], [230, 40, 40, 255]))!
    expect(t.h).toBeLessThan(45) // red
    expect(t.c).toBeGreaterThan(0.1)
  })

  it('reports a gray image as chroma 0 and an empty or transparent one as nothing', () => {
    expect(dominantTint(pixels([100, 100, 100, 255], [90, 90, 90, 255]))).toEqual({ h: 0, c: 0 })
    expect(dominantTint(new Uint8ClampedArray())).toBeNull()
    expect(dominantTint(pixels([255, 0, 0, 0]))).toBeNull()
  })
})

describe('paletteFromPixels (re-exported)', () => {
  it('is available from color.ts', () => {
    expect(paletteFromPixels(pixels([200, 40, 40, 255]))?.colors).toHaveLength(5)
  })
})

describe('wash', () => {
  it('sits near L 0.25 in dark mode and near L 0.92 in light mode', () => {
    expect(washColors({ h: 200, c: 0.2 }, 'dark')[0].l).toBeCloseTo(0.25, 2)
    expect(washColors({ h: 200, c: 0.2 }, 'light')[0].l).toBeCloseTo(0.92, 2)
  })

  it('builds three radial gradients', () => {
    expect(washBackground({ h: 10, c: 0.1 }, 'dark').match(/radial-gradient/g)).toHaveLength(3)
  })

  // DESIGN.md "Color": the foreground color is fixed per mode, so every hue must keep >= 4.5:1.
  it.each([
    ['dark', '#ededf0', '#a1a1aa'],
    ['light', '#18181b', '#52525b'],
  ] as const)('keeps text readable on every hue (%s)', (scheme, text, muted) => {
    for (let h = 0; h < 360; h += 5) {
      for (const c of [0, 0.05, 0.4]) {
        for (const blob of washColors({ h, c }, scheme)) {
          const bg = oklchToRgb(blob)
          expect(contrast(hex(text), bg)).toBeGreaterThanOrEqual(4.5)
          expect(contrast(hex(muted), bg)).toBeGreaterThanOrEqual(4.5)
        }
      }
    }
  })
})

/**
 * DESIGN.md "Full-screen background effects": the six full-screen styles, 12+ hues, both schemes, at the strongest scrim (0.6) and the
 * canvas at full intensity. A canvas has no pixels in jsdom, so this reasons about colors instead: every pixel a
 * style paints behind the text is a blend of its toned palette colors, so the extreme one (brightest in dark,
 * darkest in light) is bounded by combinations of `tonePalette`'s output. For each style the test builds that
 * extreme pixel and checks `--text-muted` (the weakest text) against it, composited like the viewer sees it
 * (canvas over the page, under the scrim). Modelled per style:
 *   soft, liquid  a single palette color (the blends stay inside their hull)
 *   film          a palette color under the corner light leak (255,150,80 at .55), and under the light vignette
 *   aurora        dark: the deep base plus two ribbons added up (.62 each; a third overlapping at text height is
 *                 not modelled); light: a palette color (alpha .5 over a lighter base can only be lighter)
 *   neon          the near-black base plus the bottom glow (a vivid color at .5). The ring sits behind the cover
 *                 and the thin beams are blurred and short-lived; where a beam happens to cross the text the live
 *                 scrim measurement raises the scrim to its cap but cannot lift it further.
 * Raw colors cover hues every 10 degrees, three saturations and four lightnesses, plus gray and the neutral palette.
 */
describe('full-screen background styles (M17)', () => {
  const mix = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]
  const add = (...cs: Rgb[]): Rgb => [0, 1, 2].map((i) => Math.min(255, cs.reduce((sum, c) => sum + c[i]!, 0))) as Rgb
  const scale = (c: Rgb, k: number): Rgb => [c[0] * k, c[1] * k, c[2] * k]

  function rawSets(): Rgb[][] {
    const sets: Rgb[][] = [NEUTRAL_COLORS, DEMO_COLORS]
    for (let h = 0; h < 360; h += 10) {
      for (const s of [0.3, 0.7, 1]) {
        for (const l of [0.15, 0.4, 0.65, 0.9]) {
          const a = hslToRgb([h / 360, s, l])
          const b = hslToRgb([((h + 120) % 360) / 360, s, 1 - l])
          sets.push([a, b, a, b, a])
        }
      }
    }
    return sets
  }

  function worstPixels(style: FxStyle, mode: 'dark' | 'light', raw: Rgb[]): Rgb[] {
    const p = tonePalette(raw, mode)
    switch (style) {
      case 'soft':
      case 'liquid':
        return [...p.c, p.base]
      case 'film':
        return [...p.c.map((c) => mix(c, [255, 150, 80], 0.55)), ...p.c.map((c) => mix(c, [70, 45, 20], 0.28))]
      case 'aurora':
        return mode === 'dark'
          ? [1, 2, 3].flatMap((i) => [1, 2, 3].map((j) => add(p.deep, scale(p.c[i]!, AURORA_ALPHA.dark), scale(p.c[j]!, AURORA_ALPHA.dark))))
          : p.c
      case 'neon': {
        const [h0, s0] = rgbToHsl(p.vivid[0]!)
        const base = hslToRgb([h0, s0 * 0.5, 0.045])
        return p.vivid.map((v) => add(base, scale(v, 0.5)))
      }
      default:
        return []
    }
  }

  const styles = (['soft', 'aurora', 'neon', 'film', 'liquid'] as const).flatMap((s) => (['dark', 'light'] as const).map((m) => [s, m] as const))

  it.each(styles.filter(([s, m]) => !(s === 'neon' && m === 'light')))('%s in %s keeps muted text at 4.5:1 under the strongest scrim', (style, mode) => {
    let worst = Infinity
    for (const raw of rawSets()) {
      for (const px of worstPixels(style, mode, raw)) worst = Math.min(worst, pixelContrast(px, mode, 1, SCRIM_MAX))
    }
    expect(worst).toBeGreaterThanOrEqual(4.5)
  })

  it('neon is dark whatever the app scheme is, so it is tested only in dark', () => {
    expect(fxScheme('neon', 'light')).toBe('dark')
  })

  it('weaker canvas opacity only helps: the bound at full intensity holds for lower ones too', () => {
    const raw = DEMO_COLORS
    for (const mode of ['dark', 'light'] as const) {
      for (const px of worstPixels('film', mode, raw)) {
        const full = pixelContrast(px, mode, 1, SCRIM_MAX)
        for (const i of [0, 0.25, 0.5, 0.75]) expect(pixelContrast(px, mode, canvasOpacity(i), SCRIM_MAX)).toBeGreaterThanOrEqual(Math.min(full, 4.5) - 1e-9)
      }
    }
  })
})
