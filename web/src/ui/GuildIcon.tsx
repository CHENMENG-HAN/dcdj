import { useState } from 'react'
import { initial } from '@/lib/format.ts'
import { cn } from '@/lib/utils.ts'

export interface GuildIconProps {
  name: string
  iconUrl?: string
  /** Size and radius, e.g. "size-6 rounded-md". */
  className?: string
}

/** A server's icon, or its first letter when it has none (or the image fails to load). */
export function GuildIcon({ name, iconUrl, className }: GuildIconProps) {
  return <Icon key={iconUrl ?? ''} name={name} iconUrl={iconUrl} className={className} />
}

function Icon({ name, iconUrl, className }: GuildIconProps) {
  const [failed, setFailed] = useState(false)
  const box = cn('flex shrink-0 items-center justify-center overflow-hidden rounded-md bg-surface-3 text-md text-text', className)
  if (!iconUrl || failed) {
    return (
      <span aria-hidden className={box}>
        {initial(name)}
      </span>
    )
  }
  return (
    <span aria-hidden className={box}>
      <img src={iconUrl} alt="" draggable={false} onError={() => setFailed(true)} className="size-full object-cover" />
    </span>
  )
}
