import { motion, useReducedMotion } from 'motion/react'
import { cn } from '@/lib/utils.ts'
import { Cover } from '@/ui/index.ts'

/** The signature animation (DESIGN.md "Type, spacing, radius, layers, and motion"): one spring for the cover's trip between the two sizes. */
const COVER_SPRING = { type: 'spring', stiffness: 380, damping: 36 } as const
const FADE = { duration: 0.18, ease: [0.2, 0, 0, 1] } as const

// Motion corrects border radius while it scales the box, but only for numbers it can read, so these
// two mirror --radius-md and --radius-lg (tokens.css) instead of using classes.
const RADIUS = { bar: 8, full: 12 } as const

export interface CoverArtProps {
  src?: string
  /** `bar` = the 48px thumbnail, `full` = the big cover. Both share one layoutId. */
  variant: 'bar' | 'full'
  className?: string
}

/**
 * The cover of the current track. The player bar and the full-screen player each render one;
 * Motion morphs between them because they share a layoutId. With reduced motion there is no
 * morph: the full-screen cover simply fades in with the rest of the overlay.
 */
export function CoverArt({ src, variant, className }: CoverArtProps) {
  const reduced = useReducedMotion()
  return (
    <motion.div
      layoutId={reduced ? undefined : 'player-cover'}
      transition={COVER_SPRING}
      style={{ borderRadius: RADIUS[variant] }}
      className={cn('shrink-0 overflow-hidden bg-surface-2', variant === 'bar' ? 'size-12' : 'aspect-square h-full max-h-120', className)}
      {...(reduced && variant === 'full' ? { initial: { opacity: 0 }, animate: { opacity: 1 }, exit: { opacity: 0 }, transition: FADE } : {})}
    >
      {/* The big cover asks for the sharp variant; Cover shows the already-loaded small one until it arrives. */}
      <Cover src={src} size={variant === 'full' ? 'large' : undefined} className="size-full rounded-none" />
    </motion.div>
  )
}
