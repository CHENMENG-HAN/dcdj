import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { DRAW } from '@/lib/fx/draw.ts'
import { paintGrain } from '@/lib/fx/grain.ts'
import { FX_META, GRAIN_FPS, MAX_FPS, fxCanvasSize, fxFilter, fxOpacity, fxScheme } from '@/lib/fx/meta.ts'
import { tonePalette } from '@/lib/fx/palette.ts'
import type { CanvasFxStyle, FxOptions, Rgb } from '@/lib/fx/types.ts'
import { cn } from '@/lib/utils.ts'

/** The moment every style is drawn at when it must not move (reduced motion, speed 0). */
export const STATIC_TIME = 3
const DEFAULT_FOCUS = { x: 0.5, y: 0.4 }

export interface FxCanvasProps {
  style: CanvasFxStyle
  /** The cover's five colors (untoned); empty is not allowed, pass `NEUTRAL_COLORS` instead. */
  colors: readonly Rgb[]
  /** The app's scheme. Neon always draws dark whatever this is. */
  scheme: 'dark' | 'light'
  /** 0..1 */
  intensity: number
  /** 0..3 (times); 0 draws one still frame. */
  speed: number
  /** `prefers-reduced-motion`: one still frame, no grain flicker. */
  reduced: boolean
  /** Stop drawing while the element is scrolled out of view (the settings previews). */
  pauseOffscreen?: boolean
  /** A small preview tile: lower resolution. */
  mini?: boolean
  focus?: { x: number; y: number }
  /** Called with the drawing canvas (and null when it goes away), for measuring its pixels (the auto scrim). */
  onCanvas?: (canvas: HTMLCanvasElement | null) => void
  className?: string
}

/**
 * A full-bleed animated background (DESIGN.md "Full-screen background effects") drawn by one of the lib/fx functions. It fills its
 * positioned parent: the canvas is 120% of it (the blurred edges hide outside), its pixel size is a quarter of that,
 * and CSS `blur()` smooths it. The loop runs at most 30 fps, and only while the page is visible (and, for previews,
 * while the tile is on screen). Purely decorative: `aria-hidden`, no pointer events.
 */
export function FxCanvas({ style, colors, scheme, intensity, speed, reduced, pauseOffscreen, mini, focus = DEFAULT_FOCUS, onCanvas, className }: FxCanvasProps) {
  const wrapRef = useRef<HTMLDivElement>(null)
  const innerCanvas = useRef<HTMLCanvasElement | null>(null)
  const grainRef = useRef<HTMLCanvasElement>(null)
  const [size, setSize] = useState({ w: 0, h: 0 })
  const [hidden, setHidden] = useState(() => typeof document !== 'undefined' && document.hidden)
  const [inView, setInView] = useState(true)
  const time = useRef(0)
  const speedRef = useRef(speed)
  useEffect(() => {
    speedRef.current = speed
  })

  const mode = fxScheme(style, scheme)
  const palette = useMemo(() => tonePalette(colors, mode), [colors, mode])
  const meta = FX_META[style]
  const animate = !reduced && speed > 0
  const running = animate && !hidden && inView

  useLayoutEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const measure = () => {
      const r = el.getBoundingClientRect()
      setSize((prev) => (Math.abs(prev.w - r.width) < 1 && Math.abs(prev.h - r.height) < 1 ? prev : { w: r.width, h: r.height }))
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  useEffect(() => {
    const onChange = () => setHidden(document.hidden)
    document.addEventListener('visibilitychange', onChange)
    return () => document.removeEventListener('visibilitychange', onChange)
  }, [])

  useEffect(() => {
    const el = wrapRef.current
    if (!pauseOffscreen || !el || typeof IntersectionObserver === 'undefined') return
    const io = new IntersectionObserver((entries) => {
      const last = entries[entries.length - 1]
      if (last) setInView(last.isIntersecting)
    })
    io.observe(el)
    return () => io.disconnect()
  }, [pauseOffscreen])

  // The drawing: one frame now (for any change), then a capped loop while it should move.
  useEffect(() => {
    const canvas = innerCanvas.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    const dims = fxCanvasSize(style, size.w, size.h, mini)
    if (canvas.width !== dims.w) canvas.width = dims.w
    if (canvas.height !== dims.h) canvas.height = dims.h
    const opts: FxOptions = { mode, focus, cache: {} }
    const draw = (t: number) => {
      ctx.globalCompositeOperation = 'source-over'
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      DRAW[style](ctx, canvas.width, canvas.height, t, palette, opts)
    }
    draw(animate ? time.current : STATIC_TIME)
    if (!running) return
    let raf = 0
    let last = performance.now()
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame)
      const dt = now - last
      if (dt < 1000 / MAX_FPS - 1) return
      last = now
      time.current += (Math.min(dt, 250) / 1000) * speedRef.current
      draw(time.current)
    }
    raf = requestAnimationFrame(frame)
    return () => cancelAnimationFrame(raf)
  }, [style, palette, mode, size.w, size.h, mini, animate, running, focus.x, focus.y]) // eslint-disable-line react-hooks/exhaustive-deps -- `focus` is an object; its two numbers are the deps

  // The film grain: its own canvas on top (overlay blend), a new noise tile about 12 times a second.
  const grain = meta.grain === true
  useEffect(() => {
    const canvas = grainRef.current
    const ctx = grain ? canvas?.getContext('2d') : null
    if (!canvas || !ctx) return
    const w = Math.max(1, Math.ceil(size.w / 2))
    const h = Math.max(1, Math.ceil(size.h / 2))
    if (canvas.width !== w) canvas.width = w
    if (canvas.height !== h) canvas.height = h
    let n = 0
    paintGrain(canvas, ctx, n)
    if (!running) return
    const id = window.setInterval(() => paintGrain(canvas, ctx, ++n), 1000 / GRAIN_FPS)
    return () => window.clearInterval(id)
  }, [grain, size.w, size.h, running])

  return (
    <div
      ref={wrapRef}
      aria-hidden
      data-fx-style={style}
      data-fx-mode={mode}
      data-fx-running={running ? 'true' : 'false'}
      className={cn('pointer-events-none absolute inset-0 overflow-hidden', className)}
    >
      <canvas
        ref={(node) => {
          innerCanvas.current = node
          onCanvas?.(node)
        }}
        className="absolute -top-[10%] -left-[10%] h-[120%] w-[120%] transition-opacity duration-300"
        style={{ filter: fxFilter(style, size.w), opacity: fxOpacity(intensity) }}
      />
      {grain ? <canvas ref={grainRef} className="absolute inset-0 size-full mix-blend-overlay" style={{ opacity: Number((0.25 + 0.35 * intensity).toFixed(2)) }} /> : null}
    </div>
  )
}
