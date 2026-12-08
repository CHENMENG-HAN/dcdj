import type { ReactNode } from 'react'
import { MagnifyingGlassIcon } from '@phosphor-icons/react'
import { msg } from '@/i18n/index.ts'
import { Button, Kbd } from '@/ui/index.ts'

export interface AppShellProps {
  sidebar: ReactNode
  /** Page title shown in the header. */
  title: string
  /** One line of context under the title (counts, totals). */
  subtitle?: string
  /** The 28px strip above the player bar (permission and connection hints). */
  banner?: ReactNode
  /** Opens the search palette. Omitted on the search page, where the page itself is the search. */
  onSearch?: () => void
  playerBar: ReactNode
  children: ReactNode
}

/**
 * The frame of the console (DESIGN.md "Main view"): sidebar, content area with its header, an
 * optional banner and the player bar. The pages themselves arrive as children.
 */
export function AppShell({ sidebar, title, subtitle, banner, onSearch, playerBar, children }: AppShellProps) {
  return (
    <div className="flex h-dvh flex-col bg-bg text-text">
      <div className="flex min-h-0 flex-1">
        {sidebar}
        <main className="flex min-w-0 flex-1 flex-col overflow-y-auto">
          <header className="flex items-center justify-between gap-4 px-8 pt-6 pb-4">
            <div className="min-w-0">
              <h1 className="text-xl font-semibold">{title}</h1>
              {subtitle ? <p className="text-sm text-text-muted tabular-nums">{subtitle}</p> : null}
            </div>
            {onSearch ? (
              <Button size="sm" aria-label={msg.header.searchHint} onPress={onSearch} className="pr-1.5">
                <MagnifyingGlassIcon aria-hidden className="size-4" />
                {msg.header.searchTrigger}
                <Kbd>/</Kbd>
              </Button>
            ) : null}
          </header>
          <div className="flex-1 px-8">{children}</div>
        </main>
      </div>
      {banner}
      {playerBar}
    </div>
  )
}
