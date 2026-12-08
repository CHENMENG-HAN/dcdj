/**
 * One pure draw function per canvas style (DESIGN.md "Full-screen background effects"), ported from the approved prototype.
 * Each is `draw(ctx, w, h, t, palette, opts)`: `t` is seconds already multiplied by the speed. They touch only
 * the context they are given, so a fake context is enough to test them.
 */
import { hslToRgb, rgbToHsl } from './palette.ts'
import type { CanvasFxStyle, FxDraw, Rgb } from './types.ts'

export const rgba = (c: Rgb, a: number): string => `rgba(${Math.round(c[0])},${Math.round(c[1])},${Math.round(c[2])},${a})`

const reset = (x: CanvasRenderingContext2D) => {
  x.globalCompositeOperation = 'source-over'
}

/** Four blurred glows of the cover's colors orbiting slowly over a dark (or pale) base. */
const soft: FxDraw = (x, w, h, t, p) => {
  x.fillStyle = rgba(p.base, 1)
  x.fillRect(0, 0, w, h)
  const radius = Math.max(w, h) * 0.62
  for (let i = 0; i < 4; i++) {
    const a = t * 0.32 * (i % 2 ? 1 : -0.8) + i * 1.6
    const cx = w * (0.5 + 0.34 * Math.cos(a))
    const cy = h * (0.5 + 0.3 * Math.sin(a * 1.27 + i))
    const c = p.c[i]!
    const g = x.createRadialGradient(cx, cy, 0, cx, cy, radius)
    g.addColorStop(0, rgba(c, 0.8))
    g.addColorStop(1, rgba(c, 0))
    x.fillStyle = g
    x.fillRect(0, 0, w, h)
  }
}

/** Peak opacity of an aurora ribbon. */
export const AURORA_ALPHA = { dark: 0.62, light: 0.5 } as const

/** Three ribbons of the cover's colors undulating in the upper part; additive on dark, ordinary alpha on light. */
const aurora: FxDraw = (x, w, h, t, p, o) => {
  x.fillStyle = rgba(p.deep, 1)
  x.fillRect(0, 0, w, h)
  x.globalCompositeOperation = o.mode === 'dark' ? 'lighter' : 'source-over'
  const N = 48
  for (let b = 0; b < 3; b++) {
    const c = p.c[(b + 1) % 5]!
    const top: [number, number][] = []
    const bottom: [number, number][] = []
    let min = h
    let max = 0
    for (let i = 0; i <= N; i++) {
      const u = i / N
      const X = u * w
      const y = h * (0.14 + 0.12 * b) + h * 0.07 * Math.sin(u * 6 + t * 1.1 + b * 2) + h * 0.04 * Math.sin(u * 13 - t * 1.7 + b)
      const thickness = h * (0.2 + 0.08 * Math.sin(u * 4 + t * 0.8 + b))
      top.push([X, y])
      bottom.push([X, y + thickness])
      min = Math.min(min, y)
      max = Math.max(max, y + thickness)
    }
    x.beginPath()
    top.forEach(([X, Y], i) => (i ? x.lineTo(X, Y) : x.moveTo(X, Y)))
    for (let i = bottom.length - 1; i >= 0; i--) x.lineTo(bottom[i]![0], bottom[i]![1])
    x.closePath()
    const g = x.createLinearGradient(0, min, 0, max)
    const a = o.mode === 'dark' ? AURORA_ALPHA.dark : AURORA_ALPHA.light
    g.addColorStop(0, rgba(c, 0))
    g.addColorStop(0.35, rgba(c, a * (0.8 + 0.2 * Math.sin(t * 1.3 + b))))
    g.addColorStop(1, rgba(c, 0))
    x.fillStyle = g
    x.fill()
  }
  reset(x)
}

/** Near-black base, a pulsing ring behind the cover and slanted beams sweeping across. Dark only. */
const neon: FxDraw = (x, w, h, t, p, o) => {
  const [h0, s0] = rgbToHsl(p.vivid[0]!)
  x.fillStyle = rgba(hslToRgb([h0, s0 * 0.5, 0.045]), 1)
  x.fillRect(0, 0, w, h)
  x.globalCompositeOperation = 'lighter'
  const cx = ((o.focus.x + 0.1) / 1.2) * w
  const cy = ((o.focus.y + 0.1) / 1.2) * h
  const R = h * 0.36 * (1 + 0.07 * Math.sin(t * 2.2))
  let g = x.createRadialGradient(cx, cy, 0, cx, cy, R)
  g.addColorStop(0, rgba(p.vivid[0]!, 0.75))
  g.addColorStop(0.55, rgba(p.vivid[0]!, 0.45))
  g.addColorStop(0.8, rgba(p.vivid[1]!, 0.25))
  g.addColorStop(1, rgba(p.vivid[1]!, 0))
  x.fillStyle = g
  x.fillRect(0, 0, w, h)
  g = x.createLinearGradient(0, h, 0, h * 0.65)
  g.addColorStop(0, rgba(p.vivid[2]!, 0.5))
  g.addColorStop(1, rgba(p.vivid[2]!, 0))
  x.fillStyle = g
  x.fillRect(0, h * 0.6, w, h * 0.4)
  x.lineCap = 'round'
  for (let i = 0; i < 4; i++) {
    const pos = ((t * 0.09 * (1 + i * 0.35) + i * 0.31) % 1.5) - 0.25
    const X = pos * w * 1.3
    x.strokeStyle = rgba(p.vivid[(i + 1) % 5]!, 0.85)
    x.lineWidth = Math.max(1.5, h * (0.012 + (i % 2) * 0.008))
    x.beginPath()
    x.moveTo(X - h * 0.5, h * 1.1)
    x.lineTo(X + h * 0.35, -h * 0.1)
    x.stroke()
  }
  reset(x)
}

/** Desaturated warm gradient, a light leak in the corner and a vignette. The grain is a separate layer (grain.ts). */
const film: FxDraw = (x, w, h, t, p, o) => {
  let g = x.createLinearGradient(0, 0, w, h)
  g.addColorStop(0, rgba(p.c[0]!, 1))
  g.addColorStop(0.6, rgba(p.c[2]!, 1))
  g.addColorStop(1, rgba(p.base, 1))
  x.fillStyle = g
  x.fillRect(0, 0, w, h)
  const lx = w * (0.86 + 0.08 * Math.sin(t * 0.5))
  const ly = h * (0.12 + 0.1 * Math.cos(t * 0.4))
  g = x.createRadialGradient(lx, ly, 0, lx, ly, w * 0.55)
  g.addColorStop(0, 'rgba(255,150,80,.55)')
  g.addColorStop(1, 'rgba(255,120,60,0)')
  x.fillStyle = g
  x.fillRect(0, 0, w, h)
  g = x.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.3, w / 2, h / 2, Math.max(w, h) * 0.75)
  g.addColorStop(0, 'rgba(0,0,0,0)')
  g.addColorStop(1, o.mode === 'dark' ? 'rgba(0,0,0,.6)' : 'rgba(70,45,20,.28)')
  x.fillStyle = g
  x.fillRect(0, 0, w, h)
}

/** Mesh gradient: five moving color points, inverse-distance weighted per pixel of a tiny canvas. */
const liquid: FxDraw = (x, w, h, t, p, o) => {
  if (!o.cache.img || o.cache.img.width !== w || o.cache.img.height !== h) o.cache.img = x.createImageData(w, h)
  const d = o.cache.img.data
  const pts: [number, number, Rgb][] = []
  for (let i = 0; i < 5; i++) pts.push([0.5 + 0.45 * Math.sin(t * (0.62 + i * 0.13) + i * 1.9), 0.5 + 0.45 * Math.cos(t * (0.54 + i * 0.11) + i * 2.7), p.c[i]!])
  const aspect = w / h
  for (let yy = 0; yy < h; yy++) {
    for (let xx = 0; xx < w; xx++) {
      const u = xx / w
      const v = yy / h
      let R = 0
      let G = 0
      let B = 0
      let S = 0
      for (const [px, py, c] of pts) {
        const dx = (u - px) * aspect
        const dy = v - py
        const wt = 1 / (dx * dx + dy * dy + 0.015) ** 2
        R += c[0] * wt
        G += c[1] * wt
        B += c[2] * wt
        S += wt
      }
      const k = (yy * w + xx) * 4
      d[k] = (R / S) * 0.88 + p.base[0] * 0.12
      d[k + 1] = (G / S) * 0.88 + p.base[1] * 0.12
      d[k + 2] = (B / S) * 0.88 + p.base[2] * 0.12
      d[k + 3] = 255
    }
  }
  x.putImageData(o.cache.img, 0, 0)
}

export const DRAW: Record<CanvasFxStyle, FxDraw> = { soft, aurora, neon, film, liquid }
