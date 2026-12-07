import { GearIcon, SignOutIcon } from '@phosphor-icons/react'
import { usePrefs } from '@/hooks/usePrefs.ts'
import { msg } from '@/i18n/index.ts'
import { initial } from '@/lib/format.ts'
import { parseLocalePreference } from '@/lib/locale.ts'
import { parsePreference } from '@/lib/theme.ts'
import { cn } from '@/lib/utils.ts'
import { Button, Menu } from '@/ui/index.ts'
import type { Member } from '@/types.ts'

// Item ids must be unique across the menu's sections, and the appearance section already has `system`.
const LANG_ID_PREFIX = 'lang-'

export interface UserMenuProps {
  user: Member
  /** Opens the settings page; without it the menu has no Settings entry. */
  onSettings?: () => void
  onLogout: () => void
}

/** Sidebar bottom: avatar and name; the menu holds the appearance and language choices and sign out. */
export function UserMenu({ user, onSettings, onLogout }: UserMenuProps) {
  // The quick toggles save to the server too (see usePrefs), the same as the settings page's Personal tab.
  const prefs = usePrefs()
  return (
    <Menu
      aria-label={msg.sidebar.userMenu}
      placement="top start"
      radioGroup={[
        {
          label: msg.sidebar.appearance,
          options: [
            { id: 'system', label: msg.sidebar.themeSystem },
            { id: 'light', label: msg.sidebar.themeLight },
            { id: 'dark', label: msg.sidebar.themeDark },
          ],
          selectedId: prefs.theme,
          onChange: (id) => prefs.setTheme(parsePreference(id)),
        },
        {
          label: msg.sidebar.language,
          // The two language names are always written in their own language.
          options: [
            { id: 'lang-system', label: msg.sidebar.languageSystem },
            { id: 'lang-en', label: msg.sidebar.languageEnglish },
            { id: 'lang-zh-TW', label: msg.sidebar.languageChinese },
          ],
          selectedId: LANG_ID_PREFIX + prefs.locale,
          onChange: (id) => prefs.setLocale(parseLocalePreference(id.slice(LANG_ID_PREFIX.length))),
        },
      ]}
      items={[
        ...(onSettings ? [{ id: 'settings', label: msg.sidebar.settings, icon: <GearIcon aria-hidden />, onAction: onSettings }] : []),
        { id: 'logout', label: msg.sidebar.logout, icon: <SignOutIcon aria-hidden />, onAction: onLogout },
      ]}
      trigger={
        <Button variant="ghost" className="h-10 w-full justify-start px-2 max-lg:justify-center max-lg:px-0">
          <span
            aria-hidden
            className="flex size-6 shrink-0 items-center justify-center overflow-hidden rounded-full bg-accent-soft text-xs text-accent-text"
          >
            {user.avatarUrl ? <img src={user.avatarUrl} alt="" draggable={false} className="size-full object-cover" /> : initial(user.name)}
          </span>
          <span className={cn('min-w-0 flex-1 truncate text-left text-text max-lg:sr-only')}>{user.name}</span>
        </Button>
      }
    />
  )
}
