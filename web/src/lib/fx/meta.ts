import { canvasOpacity } from './scrim.ts'
import type { CanvasFxStyle, FxStyle } from './types.ts'

export interface FxMeta {
  /** CSS blur in px at a stage 1000px wide; scaled with the stage width. */
  blur: number
  /** Extra CSS filter after the blur. */
  filter?: string
  /** A tiny fixed-width canvas that is blurred up (liquid computes every pixel). */
  tiny?: boolean
  /** Always shown in the dark scheme, even when the app theme is light. */
  forceDark?: boolean
  /** Has the grain layer. */
  grain?: boolean
}

export const FX_META: Record<CanvasFxStyle, FxMeta> = {
  soft: { blur: 70 },
  aurora: { blur: 30 },
  neon: { blur: 14, forceDark: true },
  film: { blur: 6, filter: 'saturate(.62) sepia(.16)', grain: true },
  liquid: { blur: 26, tiny: true },
}

export const isCanvasStyle = (s: FxStyle): s is CanvasFxStyle => s !== 'classic'

/** The full-screen view shows neon in the dark scheme whatever the app theme is. */
export const fxScheme = (style: FxStyle, scheme: 'dark' | 'light'): 'dark' | 'light' => (style === 'neon' ? 'dark' : scheme)

/** Internal canvas size for a stage: 1/4 of the (120%) stage, 1/5 for a small preview; liquid is 64 wide (40 for a preview). */
export function fxCanvasSize(style: CanvasFxStyle, stageW: number, stageH: number, mini = false): { w: number; h: number } {
  const sw = stageW || 600
  const sh = stageH || 400
  if (FX_META[style].tiny) {
    const w = mini ? 40 : 64
    return { w, h: Math.max(8, Math.round((w * sh) / sw)) }
  }
  const k = mini ? 0.2 : 0.25
  return { w: Math.max(16, Math.round(sw * 1.2 * k)), h: Math.max(16, Math.round(sh * 1.2 * k)) }
}

/** CSS `filter` of the canvas: the blur (in proportion to the stage width) plus the style's own filter. */
export function fxFilter(style: CanvasFxStyle, stageW: number): string {
  const meta = FX_META[style]
  const blur = meta.blur ? `blur(${((meta.blur * (stageW || 600)) / 1000).toFixed(1)}px)` : ''
  return [blur, meta.filter ?? ''].join(' ').trim() || 'none'
}

export const fxOpacity = (intensity: number): number => Number(canvasOpacity(intensity).toFixed(2))

/** Frames per second the loop is capped at, and how often the film grain changes. */
export const MAX_FPS = 30
export const GRAIN_FPS = 12
