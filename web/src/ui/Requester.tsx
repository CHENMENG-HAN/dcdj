import { RadioIcon, SparkleIcon } from '@phosphor-icons/react'
import { initial } from '@/lib/format.ts'
import { isAutoplay, isRadio, requesterName } from '@/lib/requester.ts'
import { cn } from '@/lib/utils.ts'
import type { Member } from '@/types.ts'

/** 20px avatar (or the first letter on the accent tint) with the name beside it. Autoplay gets a sparkle, the radio a radio, instead of an avatar. */
export function Requester({ member, className }: { member: Member; className?: string }) {
  const autoplay = isAutoplay(member)
  const radio = isRadio(member)
  const name = requesterName(member)
  return (
    <span className={cn('flex min-w-0 items-center gap-2 text-sm text-text-muted', className)}>
      <span
        aria-hidden
        data-autoplay={autoplay || undefined}
        data-radio={radio || undefined}
        className="flex size-5 shrink-0 items-center justify-center overflow-hidden rounded-full bg-accent-soft text-xs text-accent-text"
      >
        {autoplay ? (
          <SparkleIcon weight="fill" className="size-3" />
        ) : radio ? (
          <RadioIcon weight="fill" className="size-3" />
        ) : member.avatarUrl ? (
          <img src={member.avatarUrl} alt="" draggable={false} className="size-full object-cover" />
        ) : (
          initial(member.name)
        )}
      </span>
      <span className="truncate" title={name}>
        {name}
      </span>
    </span>
  )
}
