import { describe, expect, it } from 'vitest'
import { hasBadNumber, makeMockContext } from '@/test/canvas.ts'
import { DRAW } from './draw.ts'
import { FX_META, fxCanvasSize, fxFilter, fxScheme } from './meta.ts'
import { DEMO_COLORS, NEUTRAL_COLORS, tonePalette } from './palette.ts'
import type { CanvasFxStyle, FxOptions } from './types.ts'

const STYLES = Object.keys(DRAW) as CanvasFxStyle[]

describe.each(STYLES)('draw %s', (style) => {
  it.each([
    ['dark', DEMO_COLORS],
    ['light', DEMO_COLORS],
    ['dark', NEUTRAL_COLORS],
    ['light', NEUTRAL_COLORS],
  ] as const)('draws without throwing or writing NaN (%s)', (mode, colors) => {
    const palette = tonePalette(colors, mode)
    for (const [w, h] of [[64, 40], [480, 270], [16, 16]] as const) {
      for (const t of [0, 3, 97.3, 5000]) {
        const { ctx, calls } = makeMockContext()
        const opts: FxOptions = { mode, focus: { x: 0.42, y: 0.4 }, cache: {} }
        expect(() => DRAW[style](ctx, w, h, t, palette, opts)).not.toThrow()
        expect(calls.length).toBeGreaterThan(0)
        for (const c of calls) expect(hasBadNumber(c.args), `${c.name}(${c.args.join(', ')})`).toBe(false)
      }
    }
  })

  it('leaves the composite operation back at source-over', () => {
    const { ctx, state } = makeMockContext()
    DRAW[style](ctx, 64, 40, 1, tonePalette(DEMO_COLORS, 'dark'), { mode: 'dark', focus: { x: 0.5, y: 0.5 }, cache: {} })
    expect(state.globalCompositeOperation ?? 'source-over').toBe('source-over')
  })
})

describe('style specifics', () => {
  it('aurora is additive on dark and ordinary alpha on light', () => {
    const ops = (mode: 'dark' | 'light') => {
      const { ctx, calls } = makeMockContext()
      DRAW.aurora(ctx, 100, 60, 1, tonePalette(DEMO_COLORS, mode), { mode, focus: { x: 0.5, y: 0.5 }, cache: {} })
      return calls.filter((c) => c.name === '=globalCompositeOperation').map((c) => c.args[0])
    }
    expect(ops('dark')).toContain('lighter')
    expect(ops('light')).not.toContain('lighter')
  })

  it('liquid reuses its ImageData between frames of the same size and writes opaque pixels', () => {
    const { ctx, calls } = makeMockContext()
    const opts: FxOptions = { mode: 'dark', focus: { x: 0.5, y: 0.5 }, cache: {} }
    const palette = tonePalette(DEMO_COLORS, 'dark')
    DRAW.liquid(ctx, 8, 5, 0, palette, opts)
    DRAW.liquid(ctx, 8, 5, 1, palette, opts)
    expect(calls.filter((c) => c.name === 'createImageData')).toHaveLength(1)
    const img = opts.cache.img!
    for (let i = 3; i < img.data.length; i += 4) expect(img.data[i]).toBe(255)
    DRAW.liquid(ctx, 9, 5, 1, palette, opts)
    expect(calls.filter((c) => c.name === 'createImageData')).toHaveLength(2)
  })
})

describe('canvas sizing', () => {
  it('uses a quarter of the 120% stage (a fifth for a preview) and a fixed width for liquid', () => {
    expect(fxCanvasSize('soft', 1000, 500)).toEqual({ w: 300, h: 150 })
    expect(fxCanvasSize('soft', 1000, 500, true)).toEqual({ w: 240, h: 120 })
    expect(fxCanvasSize('liquid', 1000, 500)).toEqual({ w: 64, h: 32 })
    expect(fxCanvasSize('liquid', 1000, 500, true).w).toBe(40)
    expect(fxCanvasSize('soft', 0, 0).w).toBeGreaterThan(0)
  })

  it('scales the blur with the stage width and adds the film filter', () => {
    expect(fxFilter('soft', 1000)).toBe('blur(70.0px)')
    expect(fxFilter('soft', 500)).toBe('blur(35.0px)')
    expect(fxFilter('film', 1000)).toContain('saturate(.62) sepia(.16)')
  })

  it('forces neon (and only neon) to dark', () => {
    expect(fxScheme('neon', 'light')).toBe('dark')
    expect(fxScheme('film', 'light')).toBe('light')
    expect(Object.entries(FX_META).filter(([, m]) => m.forceDark).map(([k]) => k)).toEqual(['neon'])
  })
})
