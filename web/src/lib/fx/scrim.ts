/**
 * Text contrast over the full-screen background (DESIGN.md "Full-screen background effects"). A translucent scrim (black on dark, white on
 * light) sits between the canvas and the content; once a second the component measures how well the secondary text
 * reads over the pixels behind it and nudges the scrim with `nextScrim`.
 */
import { contrastRatio } from './palette.ts'
import type { Rgb } from './types.ts'

export const SCRIM_INITIAL = 0.2
export const SCRIM_STEP = 0.05
export const SCRIM_MAX = 0.6
/** The scrim is only lowered while it is above this. */
export const SCRIM_FLOOR = 0.15
export const CONTRAST_MIN = 4.5
/** Above this there is room to lower the scrim again. */
export const CONTRAST_COMFORT = 6

const round = (v: number) => Math.round(v * 100) / 100

/** The next scrim opacity given the current one and the worst contrast ratio measured behind the text. */
export function nextScrim(current: number, worstRatio: number): number {
  if (worstRatio < CONTRAST_MIN) return Math.min(SCRIM_MAX, round(current + SCRIM_STEP))
  if (worstRatio > CONTRAST_COMFORT && current > SCRIM_FLOOR) return Math.max(SCRIM_FLOOR, round(current - SCRIM_STEP))
  return current
}

/** Colors of the full-screen view per scheme: the page behind the canvas, the scrim and the secondary text (tokens.css). */
export const STAGE = {
  dark: { bg: [14, 14, 17] as Rgb, scrim: [0, 0, 0] as Rgb, textMuted: [161, 161, 170] as Rgb },
  light: { bg: [255, 255, 255] as Rgb, scrim: [255, 255, 255] as Rgb, textMuted: [82, 82, 91] as Rgb },
} as const

/** The canvas's opacity for an intensity of 0..1 (0.25 + 0.75 x intensity). */
export const canvasOpacity = (intensity: number): number => 0.25 + 0.75 * intensity

const mix = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]

/** What one canvas pixel looks like to the viewer: composited at the canvas opacity over the page, then under the scrim. */
export function shownColor(pixel: Rgb, mode: 'dark' | 'light', opacity: number, scrim: number): Rgb {
  const s = STAGE[mode]
  return mix(mix(s.bg, pixel, opacity), s.scrim, scrim)
}

/** `--text-muted` against one canvas pixel as the viewer sees it. */
export function pixelContrast(pixel: Rgb, mode: 'dark' | 'light', opacity: number, scrim: number): number {
  return contrastRatio(STAGE[mode].textMuted, shownColor(pixel, mode, opacity, scrim))
}

/** The worst (lowest) contrast over an RGBA buffer; Infinity when it is empty. */
export function worstContrast(rgba: ArrayLike<number>, mode: 'dark' | 'light', opacity: number, scrim: number): number {
  let worst = Infinity
  for (let i = 0; i + 3 < rgba.length; i += 4) {
    worst = Math.min(worst, pixelContrast([rgba[i]!, rgba[i + 1]!, rgba[i + 2]!], mode, opacity, scrim))
  }
  return worst
}
