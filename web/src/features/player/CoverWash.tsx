import { washBackground, type Scheme, type Tint } from '@/lib/color.ts'
import { cn } from '@/lib/utils.ts'

export interface CoverWashProps {
  /** Dominant color of the cover; null (not loaded, no cover, unreadable) falls back to a neutral. */
  tint: Tint | null
  scheme: Scheme
  className?: string
}

/** Full-screen background: two or three large soft color blobs taken from the cover. */
export function CoverWash({ tint, scheme, className }: CoverWashProps) {
  return (
    <div
      aria-hidden
      data-cover-wash={tint ? 'tinted' : 'neutral'}
      className={cn('absolute inset-0', tint ? 'bg-bg' : 'bg-surface-1', className)}
      style={tint ? { backgroundImage: washBackground(tint, scheme) } : undefined}
    />
  )
}
