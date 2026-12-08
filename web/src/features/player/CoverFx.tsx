import { useEffect, useRef, useState, type RefObject } from 'react'
import type { CoverPalette } from '@/hooks/useCoverPalette.ts'
import type { Scheme } from '@/lib/color.ts'
import type { FxPrefs } from '@/lib/fx/fxPref.ts'
import { fxOpacity, fxScheme, isCanvasStyle } from '@/lib/fx/meta.ts'
import { NEUTRAL_COLORS } from '@/lib/fx/palette.ts'
import { SCRIM_INITIAL, nextScrim, worstContrast } from '@/lib/fx/scrim.ts'
import { cn } from '@/lib/utils.ts'
import { FxCanvas } from '@/ui/FxCanvas.tsx'
import { CoverWash } from './CoverWash.tsx'

/** The cover sits left of centre (the up-next panel takes the right) and a little above the middle. */
const FOCUS = { x: 0.42, y: 0.4 }
/** How often the contrast behind the text is measured. */
const MEASURE_MS = 1000

export interface CoverFxProps {
  fx: FxPrefs
  palette: CoverPalette
  /** The app's scheme (neon draws and shows dark regardless). */
  scheme: Scheme
  reduced: boolean
  /** The title and artist block: the pixels behind it decide how strong the scrim must be. */
  measureRef: RefObject<HTMLElement | null>
  className?: string
}

/**
 * The full-screen player's background (DESIGN.md "Full-screen background effects"): the old CSS wash for `classic`, otherwise an animated
 * canvas style under a scrim whose strength follows the contrast measured behind the text.
 */
export function CoverFx({ fx, palette, scheme, reduced, measureRef, className }: CoverFxProps) {
  if (!isCanvasStyle(fx.style)) return <CoverWash tint={palette.tint} scheme={scheme} className={className} />
  return <CanvasBackground style={fx.style} fx={fx} palette={palette} scheme={scheme} reduced={reduced} measureRef={measureRef} className={className} />
}

function CanvasBackground({ style, fx, palette, scheme, reduced, measureRef, className }: CoverFxProps & { style: Exclude<FxPrefs['style'], 'classic'> }) {
  const mode = fxScheme(style, scheme)
  const colors = palette.colors ?? NEUTRAL_COLORS
  const box = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement | null>(null)
  const [scrim, setScrim] = useState(SCRIM_INITIAL)
  const opacity = fxOpacity(fx.intensity / 100)

  // Once a second: sample the canvas behind the title and artist, measure the worst contrast of the secondary text
  // there and let nextScrim raise or lower the scrim. (The canvas covers 120% of the box, 10% hanging out on each side.)
  useEffect(() => {
    const measure = () => {
      const c = canvas.current
      const text = measureRef.current
      const stage = box.current
      if (!c || !text || !stage || document.hidden) return
      const s = stage.getBoundingClientRect()
      const t = text.getBoundingClientRect()
      if (!t.width || !t.height || !s.width || !s.height) return
      const map = (px: number, size: number, cs: number) => (((px / size) + 0.1) / 1.2) * cs
      const x0 = Math.max(0, Math.min(c.width - 1, Math.floor(map(t.left - s.left, s.width, c.width))))
      const y0 = Math.max(0, Math.min(c.height - 1, Math.floor(map(t.top - s.top, s.height, c.height))))
      const x1 = Math.max(x0 + 1, Math.min(c.width, Math.ceil(map(t.right - s.left, s.width, c.width))))
      const y1 = Math.max(y0 + 1, Math.min(c.height, Math.ceil(map(t.bottom - s.top, s.height, c.height))))
      let data: Uint8ClampedArray
      try {
        data = c.getContext('2d')!.getImageData(x0, y0, x1 - x0, y1 - y0).data
      } catch {
        return
      }
      setScrim((prev) => nextScrim(prev, worstContrast(data, mode, opacity, prev)))
    }
    const first = window.setTimeout(measure, 120)
    const id = window.setInterval(measure, MEASURE_MS)
    return () => {
      window.clearTimeout(first)
      window.clearInterval(id)
    }
  }, [measureRef, mode, opacity, style, palette])

  return (
    <div
      ref={box}
      aria-hidden
      data-cover-fx={style}
      data-cover-fx-palette={palette.colors ? 'cover' : 'neutral'}
      data-cover-fx-scrim={scrim.toFixed(2)}
      className={cn('absolute inset-0 overflow-hidden', palette.colors ? 'bg-bg' : 'bg-surface-1', className)}
    >
      <FxCanvas
        style={style}
        colors={colors}
        scheme={scheme}
        intensity={fx.intensity / 100}
        speed={fx.speed / 100}
        reduced={reduced}
        focus={FOCUS}
        onCanvas={(node) => void (canvas.current = node)}
      />
      <div className={cn('absolute inset-0 transition-opacity duration-600', mode === 'dark' ? 'bg-[#000]' : 'bg-[#fff]')} style={{ opacity: scrim }} />
    </div>
  )
}
