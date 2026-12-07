/**
 * Cover color for the full-screen player (DESIGN.md section 3.1): pick one dominant hue from the
 * cover's pixels, then re-express it at a fixed lightness so the text on top always has contrast.
 * Everything here is pure; the canvas sampling lives in features/player/useCoverColor.ts.
 */

/** OKLCH: hue in degrees 0..360, chroma roughly 0..0.4. Lightness is chosen by `washColors`. */
export interface Tint {
  h: number
  c: number
}

export interface Oklch extends Tint {
  l: number
}

export type Scheme = 'dark' | 'light'

const toLinear = (v: number) => {
  const s = v / 255
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
}
const fromLinear = (v: number) => {
  const c = Math.min(1, Math.max(0, v))
  return 255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055)
}

export function rgbToOklch(r: number, g: number, b: number): Oklch {
  const lr = toLinear(r)
  const lg = toLinear(g)
  const lb = toLinear(b)
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb)
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb)
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb)
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s
  const bb = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
  const h = (Math.atan2(bb, a) * 180) / Math.PI
  return { l: L, c: Math.hypot(a, bb), h: (h + 360) % 360 }
}

/** sRGB 0..255, clamped into gamut (browsers map out-of-gamut OKLCH similarly for our small chroma). */
export function oklchToRgb({ l, c, h }: Oklch): [number, number, number] {
  const a = c * Math.cos((h * Math.PI) / 180)
  const b = c * Math.sin((h * Math.PI) / 180)
  const l_ = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m_ = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s_ = (l - 0.0894841775 * a - 1.291485548 * b) ** 3
  return [
    fromLinear(4.0767416621 * l_ - 3.3077115913 * m_ + 0.2309699292 * s_),
    fromLinear(-1.2684380046 * l_ + 2.6097574011 * m_ - 0.3413193965 * s_),
    fromLinear(-0.0041960863 * l_ - 0.7034186147 * m_ + 1.707614701 * s_),
  ]
}

const BUCKETS = 12

/**
 * The dominant tint of an RGBA pixel buffer. Pixels vote for their hue bucket with a weight that
 * grows with chroma, so a vivid accent beats a large gray background. Returns null when there is
 * nothing to look at (empty or fully transparent); a gray image gives chroma 0.
 */
export function dominantTint(rgba: ArrayLike<number>): Tint | null {
  const weight = new Array<number>(BUCKETS).fill(0)
  const sinSum = new Array<number>(BUCKETS).fill(0)
  const cosSum = new Array<number>(BUCKETS).fill(0)
  const chromaSum = new Array<number>(BUCKETS).fill(0)
  let seen = 0
  for (let i = 0; i + 3 < rgba.length; i += 4) {
    if (rgba[i + 3]! < 128) continue
    seen++
    const { l, c, h } = rgbToOklch(rgba[i]!, rgba[i + 1]!, rgba[i + 2]!)
    if (l < 0.1 || l > 0.97) continue // near black or white says nothing about the cover's color
    const w = c * c
    const k = Math.floor(h / (360 / BUCKETS)) % BUCKETS
    weight[k]! += w
    chromaSum[k]! += c * w
    sinSum[k]! += Math.sin((h * Math.PI) / 180) * w
    cosSum[k]! += Math.cos((h * Math.PI) / 180) * w
  }
  if (seen === 0) return null
  let best = 0
  for (let k = 1; k < BUCKETS; k++) if (weight[k]! > weight[best]!) best = k
  if (weight[best]! < 1e-6) return { h: 0, c: 0 }
  const h = ((Math.atan2(sinSum[best]!, cosSum[best]!) * 180) / Math.PI + 360) % 360
  return { h, c: chromaSum[best]! / weight[best]! }
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

/**
 * The blob colors of the wash. Dark mode sits around L 0.25, light mode around L 0.92, with the
 * chroma held down so the text color (fixed per mode) stays readable on every hue.
 */
export function washColors(tint: Tint, scheme: Scheme): [Oklch, Oklch, Oklch] {
  if (scheme === 'dark') {
    const c = clamp(tint.c * 0.6, 0, 0.1)
    return [
      { l: 0.25, c, h: tint.h },
      { l: 0.28, c, h: (tint.h + 40) % 360 },
      { l: 0.22, c, h: (tint.h + 320) % 360 },
    ]
  }
  const c = clamp(tint.c * 0.5, 0, 0.05)
  return [
    { l: 0.92, c, h: tint.h },
    { l: 0.92, c, h: (tint.h + 40) % 360 },
    { l: 0.9, c, h: (tint.h + 320) % 360 },
  ]
}

export const oklchCss = ({ l, c, h }: Oklch) => `oklch(${l.toFixed(3)} ${c.toFixed(3)} ${h.toFixed(1)})`

/** CSS `background-image` for the wash: three large soft radial blobs. */
export function washBackground(tint: Tint, scheme: Scheme): string {
  const [a, b, c] = washColors(tint, scheme)
  return [
    `radial-gradient(60% 70% at 15% 20%, ${oklchCss(a)}, transparent 70%)`,
    `radial-gradient(55% 65% at 85% 30%, ${oklchCss(b)}, transparent 70%)`,
    `radial-gradient(70% 60% at 45% 95%, ${oklchCss(c)}, transparent 70%)`,
  ].join(', ')
}

export { paletteFromPixels, type RawPalette } from './fx/palette.ts'
