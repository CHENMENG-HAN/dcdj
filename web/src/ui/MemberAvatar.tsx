import { useReducedMotion, useReducedMotionConfig } from 'motion/react'
import { initial } from '@/lib/format.ts'
import { cn } from '@/lib/utils.ts'
import type { Member } from '@/types.ts'

export type MemberAvatarSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl' | '2xl' | '3xl'

const SIZES: Record<MemberAvatarSize, string> = {
  xs: 'size-5 text-xs',
  sm: 'size-5.5 text-xs',
  md: 'size-6 text-xs',
  lg: 'size-8 text-xs',
  xl: 'size-10 text-sm',
  '2xl': 'size-14 text-md',
  '3xl': 'size-16 text-lg',
}

export interface MemberAvatarProps {
  member: Pick<Member, 'name' | 'avatarUrl'>
  size?: MemberAvatarSize
  /** Adds a 2px surface-1 cutout border for overlapping avatar stacks. */
  cutout?: boolean
  /** Highlights the current track requester with an `--accent-text` ring. */
  requester?: boolean
  /** A 2px status ring: `accent` marks the viewer, `success` someone who answered (the quiz's player strip). */
  ring?: 'accent' | 'success'
  /** Plays a gentle 1.2s pulse ring when triggered by a live SSE activity (disabled under reduced motion). */
  pulsing?: boolean
  className?: string
}

/** Circular member avatar with initials fallback, optional requester ring, cutout border, and reduced-motion-safe live pulse. */
export function MemberAvatar({ member, size = 'lg', cutout = false, requester = false, ring, pulsing = false, className }: MemberAvatarProps) {
  const reducedSystem = useReducedMotion() === true
  const reducedConfig = useReducedMotionConfig() === true
  const reduced = reducedSystem || reducedConfig
  const showPulse = pulsing && !reduced

  return (
    <span
      aria-hidden
      data-requester={requester || undefined}
      data-pulsing={showPulse || undefined}
      className={cn(
        'relative flex shrink-0 items-center justify-center rounded-full bg-accent-soft font-medium text-accent-text',
        SIZES[size],
        cutout && 'border-2 border-surface-1',
        requester && 'ring-2 ring-accent-text',
        ring === 'accent' && 'ring-2 ring-accent-text/70',
        ring === 'success' && 'ring-2 ring-success',
        className,
      )}
    >
      <span className="flex size-full items-center justify-center overflow-hidden rounded-full">
        {member.avatarUrl ? <img src={member.avatarUrl} alt="" draggable={false} className="size-full object-cover" /> : initial(member.name)}
      </span>
      {showPulse ? <span aria-hidden className="animate-activity-pulse pointer-events-none absolute inset-0 rounded-full" /> : null}
    </span>
  )
}
