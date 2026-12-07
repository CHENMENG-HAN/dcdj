import { Link } from 'react-aria-components'
import { msg } from '@/i18n/index.ts'
import { cn } from '@/lib/utils.ts'
import { focusRing } from '@/ui/styles.ts'
import type { Guild } from '@/types.ts'
import { GuildIcon } from '@/ui/GuildIcon.tsx'

export interface GuildCardProps {
  guild: Guild
  /** Receives the click; the href keeps middle-click and "open in new tab" working. */
  onOpen: (guildId: string) => void
  href: string
}

/** One server on the picker: icon, name and what is playing there. */
export function GuildCard({ guild, onOpen, href }: GuildCardProps) {
  return (
    <Link
      href={href}
      onPress={() => onOpen(guild.id)}
      className={cn(
        'flex items-center gap-3 rounded-lg border border-border bg-surface-1 p-4 text-left transition-colors',
        'data-hovered:bg-surface-2 data-pressed:bg-surface-3',
        focusRing,
      )}
    >
      <GuildIcon name={guild.name} iconUrl={guild.iconUrl} className="size-12 rounded-lg text-xl" />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate text-lg font-medium text-text" title={guild.name}>
          {guild.name}
        </span>
        <span className="truncate text-sm text-text-muted" title={guild.nowPlaying}>
          {guild.nowPlaying ? msg.guilds.nowPlaying(guild.nowPlaying) : msg.guilds.idle}
        </span>
      </span>
    </Link>
  )
}
