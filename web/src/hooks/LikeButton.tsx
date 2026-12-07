import type { TrackInput } from '@/api/client.ts'
import { HeartButton } from '@/ui/HeartButton.tsx'
import { useFavorites } from './useFavorites.ts'

export interface LikeButtonProps {
  track: TrackInput
  size?: 'sm' | 'md'
  reveal?: boolean
  className?: string
}

/** Connected HeartButton bound to the personal favorites store. */
export function LikeButton({ track, size, reveal, className }: LikeButtonProps) {
  const { isLiked, toggle } = useFavorites()
  return <HeartButton liked={isLiked(track.url)} title={track.title} onPress={() => void toggle(track)} size={size} reveal={reveal} className={className} />
}
