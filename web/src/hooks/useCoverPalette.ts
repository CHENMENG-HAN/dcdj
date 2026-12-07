import { useEffect, useState } from 'react'
import { dominantTint, type Tint } from '@/lib/color.ts'
import { coverSrc } from '@/lib/cover.ts'
import { paletteFromPixels } from '@/lib/fx/palette.ts'
import type { Rgb } from '@/lib/fx/types.ts'

const SAMPLE = 40

export interface CoverPalette {
  /** Five colors, most prominent first; null while loading, with no cover, or when it cannot be read. */
  colors: Rgb[] | null
  /** The one dominant color the `classic` wash uses (same rule as before M17); null like `colors`. */
  tint: Tint | null
}

const NONE: CoverPalette = { colors: null, tint: null }
const cache = new Map<string, CoverPalette>()

/**
 * The cover's colors, read by drawing the image small onto a canvas. That works because covers come through the
 * same-origin /api/cover proxy (otherwise the canvas would be tainted). Any failure just means "no palette": the
 * caller falls back to a neutral one. Remembered per cover for the session (the settings previews reuse it).
 */
export function useCoverPalette(src: string | undefined): CoverPalette {
  const url = coverSrc(src)
  const [result, setResult] = useState<{ url: string | undefined; palette: CoverPalette }>({ url: undefined, palette: NONE })

  useEffect(() => {
    if (!url || cache.has(url)) return
    let cancelled = false
    const img = new Image()
    img.onload = () => {
      let palette = NONE
      try {
        const canvas = document.createElement('canvas')
        canvas.width = SAMPLE
        canvas.height = SAMPLE
        const ctx = canvas.getContext('2d', { willReadFrequently: true })
        if (ctx) {
          ctx.drawImage(img, 0, 0, SAMPLE, SAMPLE)
          const data = ctx.getImageData(0, 0, SAMPLE, SAMPLE).data
          const raw = paletteFromPixels(data)
          if (raw) palette = { colors: raw.colors, tint: dominantTint(data) }
        }
      } catch {
        // tainted canvas or no 2d context: stay neutral
      }
      cache.set(url, palette)
      if (!cancelled) setResult({ url, palette })
    }
    img.src = url
    return () => {
      cancelled = true
      img.onload = null
    }
  }, [url])

  return (url && cache.get(url)) || (result.url === url ? result.palette : NONE)
}

/** Test seam. */
export function clearCoverPaletteCache(): void {
  cache.clear()
}
