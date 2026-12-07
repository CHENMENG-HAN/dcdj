import {
  HeartIcon,
  QueueIcon,
  SignInIcon,
  SignOutIcon,
  SkipBackIcon,
  SkipForwardIcon,
} from '@phosphor-icons/react'
import type { RoomActivityKind } from '@/types.ts'

export interface RoomActivityIconProps {
  kind: RoomActivityKind
  className?: string
}

/** Shared Phosphor icon mapping for room activity items in whisper pills, logs, and tooltips. */
export function RoomActivityIcon({ kind, className }: RoomActivityIconProps) {
  switch (kind) {
    case 'join':
      return <SignInIcon aria-hidden className={className} />
    case 'leave':
      return <SignOutIcon aria-hidden className={className} />
    case 'play':
      return <QueueIcon aria-hidden className={className} />
    case 'skip':
      return <SkipForwardIcon aria-hidden className={className} />
    case 'previous':
      return <SkipBackIcon aria-hidden className={className} />
    case 'like':
      return <HeartIcon aria-hidden weight="fill" className={className} />
  }
}
