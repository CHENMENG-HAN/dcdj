import { MusicNotesIcon } from '@phosphor-icons/react'
import { cn } from '@/lib/utils.ts'
import { Cover } from './Cover.tsx'

export interface PlaylistCoverProps {
  /** Thumbnail URLs of the first songs (at most the first 4 are used). */
  covers: readonly string[]
  /** Size, e.g. "size-40"; the cover is always square. Defaults to the full width of its box. */
  className?: string
}

/**
 * A playlist's picture (DESIGN.md section 6.3): four covers make a 2x2 collage, one to three show the first one in full,
 * and none is a music note on `--surface-2`. Pictures go through the same-origin cover proxy like every other cover.
 * Decorative: the name beside it is the label.
 */
export function PlaylistCover({ covers, className }: PlaylistCoverProps) {
  const shown = covers.slice(0, 4)
  const layout = shown.length >= 4 ? 'collage' : shown.length > 0 ? 'single' : 'empty'
  const frame = cn('relative aspect-square w-full shrink-0 overflow-hidden rounded-md bg-surface-2', className)
  // Each tile is a Cover stretched over its cell: it keeps the loading skeleton and the broken-image fallback.
  const tile = 'size-full rounded-none'

  if (layout === 'empty') {
    return (
      <div className={cn(frame, 'flex items-center justify-center text-3xl text-text-subtle')} data-playlist-cover="empty">
        <MusicNotesIcon aria-hidden />
      </div>
    )
  }
  if (layout === 'single') {
    return (
      <div className={frame} data-playlist-cover="single">
        <Cover src={shown[0]} className={tile} />
      </div>
    )
  }
  return (
    <div className={cn(frame, 'grid grid-cols-2 grid-rows-2')} data-playlist-cover="collage">
      {shown.map((src, i) => (
        <Cover key={`${i}:${src}`} src={src} className={tile} />
      ))}
    </div>
  )
}
