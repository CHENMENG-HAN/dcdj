import { HeartIcon } from '@phosphor-icons/react'
import { cn } from '@/lib/utils.ts'

export interface FavoritesCoverProps {
  /** Size, e.g. "size-40 text-5xl"; the cover is always square. Defaults to full width. */
  className?: string
}

/** Fixed cover artwork for Personal Favorites: soft accent background with a centered filled heart. */
export function FavoritesCover({ className }: FavoritesCoverProps) {
  return (
    <div
      data-favorites-cover=""
      className={cn(
        'flex aspect-square w-full shrink-0 items-center justify-center overflow-hidden rounded-md bg-accent-soft text-3xl text-accent-text',
        className,
      )}
    >
      <HeartIcon aria-hidden weight="fill" />
    </div>
  )
}
