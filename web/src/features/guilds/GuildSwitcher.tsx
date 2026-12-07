import { CaretUpDownIcon, UsersThreeIcon } from '@phosphor-icons/react'
import { msg } from '@/i18n/index.ts'
import { cn } from '@/lib/utils.ts'
import { Button, Menu } from '@/ui/index.ts'
import type { Guild } from '@/types.ts'
import { GuildIcon } from '@/ui/GuildIcon.tsx'

export interface GuildSwitcherProps {
  guilds: readonly Guild[]
  /** The server being viewed; may be missing from `guilds` while that list is still loading. */
  current?: Pick<Guild, 'id' | 'name' | 'iconUrl'>
  onSelect: (guildId: string) => void
}

// Below 1024px the sidebar is an icon rail: the name stays for screen readers only.
const labelHidden = 'max-lg:sr-only'

/** The sidebar's top button: shows the current server, opens the list of all of them. */
export function GuildSwitcher({ guilds, current, onSelect }: GuildSwitcherProps) {
  const name = current?.name ?? msg.sidebar.guildPlaceholder
  return (
    <Menu
      aria-label={msg.sidebar.guildMenu}
      selectedId={current?.id}
      items={guilds.map((g) => ({
        id: g.id,
        label: g.name,
        icon: <GuildIcon name={g.name} iconUrl={g.iconUrl} className="size-5 text-xs" />,
        onAction: () => onSelect(g.id),
      }))}
      trigger={
        <Button variant="ghost" className="h-10 w-full justify-start px-2 max-lg:justify-center max-lg:px-0">
          {current ? (
            <GuildIcon name={current.name} iconUrl={current.iconUrl} className="size-6" />
          ) : (
            <span aria-hidden className="flex size-6 shrink-0 items-center justify-center rounded-md bg-surface-3 text-md">
              <UsersThreeIcon />
            </span>
          )}
          {/* The name comes from the content, not an aria-label: a label that leaves out the visible initial fails WCAG 2.5.3. */}
          <span className="sr-only">{msg.sidebar.guildSwitcher}:</span>
          <span className={cn('min-w-0 flex-1 truncate text-left text-text', labelHidden)}>{name}</span>
          <CaretUpDownIcon aria-hidden className="size-4 shrink-0 text-text-subtle max-lg:hidden" />
        </Button>
      }
    />
  )
}
