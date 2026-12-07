import type { ReactNode } from 'react'
import { ClockCounterClockwiseIcon, GameControllerIcon, HeartIcon, HouseIcon, ListBulletsIcon, MagnifyingGlassIcon, MoonIcon, PlaylistIcon, SunIcon, TrophyIcon } from '@phosphor-icons/react'
import { UserMenu } from '@/features/auth/UserMenu.tsx'
import { GuildSwitcher } from '@/features/guilds/GuildSwitcher.tsx'
import { usePrefs } from '@/hooks/usePrefs.ts'
import { msg } from '@/i18n/index.ts'
import { cn } from '@/lib/utils.ts'
import { Button, IconButton, Kbd } from '@/ui/index.ts'
import type { Guild, Member } from '@/types.ts'

// Below 1024px the sidebar is a 64px icon rail: labels stay in the DOM for screen readers
// (`max-lg:sr-only`) but are not drawn.
const label = 'max-lg:sr-only'

interface NavItemProps {
  icon: ReactNode
  children: ReactNode
  current?: boolean
  hint?: string
  /** A count shown at the end of the row (hidden on the icon rail). */
  count?: number
  /** A dot on the icon: something is going on there (a quiz game). */
  live?: boolean
  onPress?: () => void
}

function NavItem({ icon, children, current, hint, count, live, onPress }: NavItemProps) {
  return (
    <Button
      variant="ghost"
      onPress={onPress}
      aria-current={current ? 'page' : undefined}
      className={cn(
        'h-9 w-full justify-start px-3 max-lg:justify-center max-lg:px-0',
        current && 'bg-surface-3 text-text',
      )}
    >
      <span aria-hidden className="relative flex text-lg">
        {icon}
        {live ? <span className="absolute -top-0.5 -right-0.5 size-2 rounded-full bg-accent" /> : null}
      </span>
      <span className={cn('flex-1 text-left', label)}>{children}</span>
      {count ? <span className="text-xs text-text-subtle tabular-nums max-lg:hidden">{count}</span> : null}
      {hint ? <Kbd className="max-lg:hidden">{hint}</Kbd> : null}
    </Button>
  )
}

/** Light/dark switch: shows the mode it will switch to (a moon in light mode, a sun in dark mode). */
function ThemeToggle() {
  const { scheme, toggleTheme: toggle } = usePrefs()
  return (
    <IconButton aria-label={scheme === 'light' ? msg.sidebar.themeToDark : msg.sidebar.themeToLight} onPress={toggle}>
      {scheme === 'light' ? <MoonIcon aria-hidden /> : <SunIcon aria-hidden />}
    </IconButton>
  )
}

export interface SidebarProps {
  guilds: readonly Guild[]
  currentGuild?: Pick<Guild, 'id' | 'name' | 'iconUrl'>
  user: Member
  /** Upcoming tracks, shown next to the queue entry when above 0. */
  queueCount?: number
  /** Which page is showing: its entry is highlighted. */
  page?: 'home' | 'queue' | 'search' | 'history' | 'charts' | 'quiz' | 'playlists' | 'favorites'
  onGoHome?: () => void
  onGoQueue?: () => void
  onGoSearch?: () => void
  onGoHistory?: () => void
  onGoCharts?: () => void
  onGoQuiz?: () => void
  /** A quiz game is open on this server. */
  quizLive?: boolean
  onGoPlaylists?: () => void
  onGoFavorites?: () => void
  onSelectGuild: (guildId: string) => void
  /** Opens the settings page (a Settings entry in the user menu). */
  onSettings?: () => void
  onLogout: () => void
}

/** 232px sidebar, 64px icon rail under 1024px. Guild switcher, navigation, user area. */
export function Sidebar({ guilds, currentGuild, user, queueCount, page = 'home', onGoHome, onGoQueue, onGoSearch, onGoHistory, onGoCharts, onGoQuiz, quizLive, onGoPlaylists, onGoFavorites, onSelectGuild, onSettings, onLogout }: SidebarProps) {
  return (
    <aside className="z-(--z-chrome) flex w-16 shrink-0 flex-col border-r border-border bg-surface-1 lg:w-58">
      <div className="p-2">
        <GuildSwitcher guilds={guilds} current={currentGuild} onSelect={onSelectGuild} />
      </div>

      <nav aria-label={msg.nav.label} className="flex-1 px-2">
        <ul className="flex flex-col gap-0.5">
          <li>
            <NavItem current={page === 'home'} onPress={onGoHome} icon={<HouseIcon />}>
              {msg.nav.home}
            </NavItem>
          </li>
          <li>
            <NavItem current={page === 'queue'} onPress={onGoQueue} icon={<ListBulletsIcon />} count={queueCount}>
              {msg.nav.queue}
            </NavItem>
          </li>
          <li>
            <NavItem current={page === 'search'} onPress={onGoSearch} icon={<MagnifyingGlassIcon />} hint="/">
              {msg.nav.search}
            </NavItem>
          </li>
          <li>
            <NavItem current={page === 'history'} onPress={onGoHistory} icon={<ClockCounterClockwiseIcon />}>
              {msg.nav.history}
            </NavItem>
          </li>
          <li>
            <NavItem current={page === 'charts'} onPress={onGoCharts} icon={<TrophyIcon />}>
              {msg.nav.charts}
            </NavItem>
          </li>
          <li>
            <NavItem current={page === 'quiz'} onPress={onGoQuiz} icon={<GameControllerIcon />} live={quizLive}>
              {msg.nav.quiz}
            </NavItem>
          </li>
          <li>
            <NavItem current={page === 'playlists'} onPress={onGoPlaylists} icon={<PlaylistIcon />}>
              {msg.nav.playlists}
            </NavItem>
          </li>
          <li>
            <NavItem current={page === 'favorites'} onPress={onGoFavorites} icon={<HeartIcon />}>
              {msg.nav.favorites}
            </NavItem>
          </li>
        </ul>
      </nav>

      {/* Beside the user area; on the 64px icon rail it sits below it, still one press away. */}
      <div className="flex items-center gap-1 border-t border-border p-2 max-lg:flex-col">
        <div className="min-w-0 flex-1 max-lg:w-full max-lg:flex-none">
          <UserMenu user={user} onSettings={onSettings} onLogout={onLogout} />
        </div>
        <ThemeToggle />
      </div>
    </aside>
  )
}
