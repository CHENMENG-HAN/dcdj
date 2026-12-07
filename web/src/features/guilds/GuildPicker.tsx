import { UsersThreeIcon } from '@phosphor-icons/react'
import { msg } from '@/i18n/index.ts'
import { guildPath } from '@/router.ts'
import { EmptyState } from '@/ui/index.ts'
import type { Guild } from '@/types.ts'
import { GuildCard } from './GuildCard.tsx'

export interface GuildPickerProps {
  guilds: readonly Guild[]
  onOpen: (guildId: string) => void
}

/** The screen after login when there is no remembered server (or it is gone). */
export function GuildPicker({ guilds, onOpen }: GuildPickerProps) {
  return (
    <main className="min-h-dvh bg-bg px-8 py-16 text-text">
      <div className="mx-auto flex max-w-3xl flex-col gap-6">
        <header className="flex flex-col gap-1">
          <h1 className="text-xl font-semibold">{msg.guilds.pickerTitle}</h1>
          <p className="text-md text-text-muted">{msg.guilds.pickerDescription}</p>
        </header>
        {guilds.length === 0 ? (
          <EmptyState icon={<UsersThreeIcon />} title={msg.guilds.emptyTitle} description={msg.guilds.emptyDescription} />
        ) : (
          <ul aria-label={msg.guilds.listLabel} className="grid gap-3 sm:grid-cols-2">
            {guilds.map((g) => (
              <li key={g.id} className="contents">
                <GuildCard guild={g} href={guildPath(g.id)} onOpen={onOpen} />
              </li>
            ))}
          </ul>
        )}
      </div>
    </main>
  )
}
