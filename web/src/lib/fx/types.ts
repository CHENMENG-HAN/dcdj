import type { Scheme } from '../color.ts'

export type Rgb = [number, number, number]

/** The six full-screen background styles (DESIGN.md "Full-screen background effects"). `classic` is the CSS wash and draws nothing here. */
export const FX_STYLE_IDS = ['classic', 'soft', 'aurora', 'neon', 'film', 'liquid'] as const
export type FxStyle = (typeof FX_STYLE_IDS)[number]
/** The styles that are drawn on a canvas. */
export type CanvasFxStyle = Exclude<FxStyle, 'classic'>

export const isFxStyle = (v: unknown): v is FxStyle => typeof v === 'string' && (FX_STYLE_IDS as readonly string[]).includes(v)

/** A cover's palette, already toned for one scheme (lib/fx/palette.ts `tonePalette`). */
export interface FxPalette {
  /** Five colors, most prominent first. */
  c: Rgb[]
  /** Very dark (dark scheme) or very light (light scheme) version of the main color. */
  base: Rgb
  /** Even darker / lighter than `base`. */
  deep: Rgb
  /** Five saturated versions (neon). */
  vivid: Rgb[]
}

/** What a draw function needs besides time and colors. */
export interface FxOptions {
  mode: Scheme
  /** Where the cover sits on the stage, as fractions of its size (the neon ring is centred behind it). */
  focus: { x: number; y: number }
  /** Scratch space that survives between frames (liquid reuses its ImageData). */
  cache: { img?: ImageData }
}

/** Draws one frame onto a canvas of w x h. Pure apart from the context. */
export type FxDraw = (ctx: CanvasRenderingContext2D, w: number, h: number, t: number, palette: FxPalette, opts: FxOptions) => void
