import { useEffect } from 'react'
import { coverSrc } from '@/lib/cover.ts'

/**
 * Fetches the large variant of a cover in the background (same-origin, so it lands in the browser's
 * HTTP cache) and lets it finish even if the track changes meanwhile. The full-screen player then
 * finds it ready and has nothing to swap in mid-animation. Covers that have no large variant
 * (inline or relative URLs) are not touched.
 */
export function usePreloadCover(src: string | undefined): void {
  useEffect(() => {
    const url = coverSrc(src, { size: 'large' })
    if (!url || url === coverSrc(src)) return
    const img = new Image()
    img.decoding = 'async'
    img.src = url
  }, [src])
}
