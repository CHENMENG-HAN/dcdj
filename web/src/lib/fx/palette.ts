/**
 * The cover's colors for the full-screen background (DESIGN.md "Full-screen background effects"): five k-means clusters of a 40x40
 * sample, then toned per scheme so the text on top keeps its contrast. Pure; the canvas sampling is in
 * features/player/useCoverPalette.ts. Hue/saturation/lightness here is HSL (as in the approved prototype).
 */
import type { FxPalette, Rgb } from './types.ts'

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v))

export function rgbToHsl([r, g, b]: Rgb): [number, number, number] {
  r /= 255
  g /= 255
  b /= 255
  const mx = Math.max(r, g, b)
  const mn = Math.min(r, g, b)
  const l = (mx + mn) / 2
  let h = 0
  let s = 0
  if (mx !== mn) {
    const d = mx - mn
    s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn)
    h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4
    h /= 6
  }
  return [h, s, l]
}

export function hslToRgb([h, s, l]: [number, number, number]): Rgb {
  if (s === 0) return [l * 255, l * 255, l * 255]
  const f = (p: number, q: number, t: number) => {
    if (t < 0) t += 1
    if (t > 1) t -= 1
    if (t < 1 / 6) return p + (q - p) * 6 * t
    if (t < 1 / 2) return q
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6
    return p
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s
  const p = 2 * l - q
  return [f(p, q, h + 1 / 3) * 255, f(p, q, h) * 255, f(p, q, h - 1 / 3) * 255]
}

/** Relative luminance (WCAG), 0..1. */
export function luminance([r, g, b]: Rgb): number {
  const f = (v: number) => {
    v /= 255
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
}

/** WCAG contrast ratio between two opaque colors. */
export function contrastRatio(a: Rgb, b: Rgb): number {
  const x = luminance(a)
  const y = luminance(b)
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
}

/** The brand purple (--accent), used when a cover has no color of its own. */
export const ACCENT_RGB: Rgb = [124, 92, 255]

/** Saturation under which a cluster counts as gray. */
const GRAY_SATURATION = 0.14
const K = 5
const ITERATIONS = 10

export interface RawPalette {
  /** Exactly five colors, most prominent first. */
  colors: Rgb[]
  /** True when every cluster was (nearly) gray: the second color is then the brand purple. */
  grey: boolean
}

/**
 * Five dominant colors of an RGBA buffer (a 40x40 sample is plenty): k-means with centers seeded at luminance
 * quantiles, 10 iterations, ordered by area x (0.3 + saturation). Null when no pixel is opaque enough to count.
 */
export function paletteFromPixels(rgba: ArrayLike<number>): RawPalette | null {
  const px: Rgb[] = []
  for (let i = 0; i + 3 < rgba.length; i += 4) if (rgba[i + 3]! > 127) px.push([rgba[i]!, rgba[i + 1]!, rgba[i + 2]!])
  if (px.length === 0) return null
  px.sort((a, b) => luminance(a) - luminance(b))
  const centers: Rgb[] = []
  for (let i = 0; i < K; i++) centers.push([...px[Math.floor(((i + 0.5) * px.length) / K)]!] as Rgb)
  const counts = new Array<number>(K).fill(0)
  for (let it = 0; it < ITERATIONS; it++) {
    const sums = centers.map(() => [0, 0, 0, 0])
    for (const p of px) {
      let best = 0
      let bestD = Infinity
      for (let j = 0; j < K; j++) {
        const q = centers[j]!
        const d = (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2
        if (d < bestD) {
          bestD = d
          best = j
        }
      }
      const s = sums[best]!
      s[0]! += p[0]
      s[1]! += p[1]
      s[2]! += p[2]
      s[3]!++
    }
    sums.forEach((s, j) => {
      if (s[3]) centers[j] = [s[0]! / s[3], s[1]! / s[3], s[2]! / s[3]]
      counts[j] = s[3]!
    })
  }
  const list = centers.map((c, j) => ({ c, n: counts[j]!, s: rgbToHsl(c)[1] })).filter((e) => e.n > 0)
  const grey = Math.max(...list.map((e) => e.s)) < GRAY_SATURATION
  list.sort((a, b) => b.n * (0.3 + b.s) - a.n * (0.3 + a.s))
  const colors = list.map((e) => e.c)
  if (grey) colors.splice(1, 0, ACCENT_RGB)
  while (colors.length < K) colors.push(colors[colors.length % Math.max(1, colors.length)]!)
  return { colors: colors.slice(0, K), grey }
}

/** No cover (or an unreadable one): grays plus the brand purple. */
export const NEUTRAL_COLORS: Rgb[] = [
  [112, 112, 120],
  ACCENT_RGB,
  [84, 84, 92],
  [150, 150, 158],
  [64, 64, 72],
]

/** What the settings previews show when nothing has played yet. */
export const DEMO_COLORS: Rgb[] = [
  [43, 179, 163],
  [255, 122, 168],
  [244, 211, 94],
  [58, 90, 160],
  [140, 90, 200],
]

const toLinear = (v: number) => {
  const s = v / 255
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
}
const fromLinear = (v: number) => 255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055)

/** Scale a color toward black (hue kept) until its relative luminance is at most `max`. */
export function capLuminance(c: Rgb, max: number): Rgb {
  const l = luminance(c)
  if (l <= max) return c
  const k = max / l
  return [fromLinear(toLinear(c[0]) * k), fromLinear(toLinear(c[1]) * k), fromLinear(toLinear(c[2]) * k)]
}

/** Lighten a color toward white (hue roughly kept) until its relative luminance is at least `min`. */
export function floorLuminance(c: Rgb, min: number): Rgb {
  if (luminance(c) >= min) return c
  let lo = 0
  let hi = 1
  for (let i = 0; i < 20; i++) {
    const mid = (lo + hi) / 2
    if (luminance([c[0] + (255 - c[0]) * mid, c[1] + (255 - c[1]) * mid, c[2] + (255 - c[2]) * mid]) < min) lo = mid
    else hi = mid
  }
  return [c[0] + (255 - c[0]) * hi, c[1] + (255 - c[1]) * hi, c[2] + (255 - c[2]) * hi]
}

/** The ranges `tonePalette` squeezes the colors into; the contrast test (color.test.ts) walks their extremes. */
export const TONE = {
  /**
   * `maxLuminance`: in HSL, lightness 0.56 is a very different brightness for yellow and for blue, and a bright yellow
   * wash cannot be read over even under the strongest scrim. So after toning, dark colors are also capped in relative
   * luminance (a visible change only for yellow, green and cyan covers). Light colors need no cap.
   */
  dark: { lightness: [0.26, 0.56], saturationScale: 1.15, saturationMax: 0.95, maxLuminance: 0.11 },
  /** Light mirrors the dark rule: a deep blue at HSL lightness 0.68 is too dark under the film's vignette, so a luminance floor. */
  light: { lightness: [0.68, 0.86], saturationScale: 0.8, saturationMax: 0.85, minLuminance: 0.3 },
  vivid: { saturationMin: 0.78, lightness: 0.6 },
} as const

/**
 * Re-express the five colors for a scheme. Dark: lightness 0.26-0.56 and saturation x1.15; light: lightness
 * 0.68-0.86 and saturation x0.8. `base`/`deep` are very dark (dark) or very light (light) versions of the main
 * color; `vivid` is the saturated set neon uses.
 */
export function tonePalette(raw: readonly Rgb[], mode: 'dark' | 'light'): FxPalette {
  const t = TONE[mode]
  const c = raw.map((color) => {
    const [h, s0, l0] = rgbToHsl(color)
    const s = clamp(s0 * t.saturationScale, 0, t.saturationMax)
    const l = mode === 'dark' ? clamp(l0, t.lightness[0], t.lightness[1]) : clamp(0.66 + l0 * 0.2, t.lightness[0], t.lightness[1])
    const rgb = hslToRgb([h, s, l])
    return mode === 'dark' ? capLuminance(rgb, TONE.dark.maxLuminance) : floorLuminance(rgb, TONE.light.minLuminance)
  })
  const [h0, s0] = rgbToHsl(raw[0]!)
  const base = mode === 'dark' ? hslToRgb([h0, s0 * 0.55, 0.1]) : hslToRgb([h0, s0 * 0.35, 0.92])
  const deep = mode === 'dark' ? hslToRgb([h0, s0 * 0.6, 0.05]) : hslToRgb([h0, s0 * 0.3, 0.95])
  const vivid = raw.map((color) => {
    const [h, s] = rgbToHsl(color)
    return hslToRgb([h, Math.max(s, TONE.vivid.saturationMin), TONE.vivid.lightness])
  })
  return { c, base, deep, vivid }
}
