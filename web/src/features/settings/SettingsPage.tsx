import { useEffect } from 'react'
import { ArrowLeftIcon } from '@phosphor-icons/react'
import { api as defaultApi, type Api, type Me } from '@/api/client.ts'
import { msg } from '@/i18n/index.ts'
import { entryGuild, readLastGuild } from '@/lib/lastGuild.ts'
import { settingsPath, type SettingsTab } from '@/router.ts'
import type { Guild } from '@/types.ts'
import { Button, Tab, TabList, TabPanel, Tabs } from '@/ui/index.ts'
import { PersonalTab } from './PersonalTab.tsx'
import { ServerTab } from './ServerTab.tsx'
import { SystemTab } from './SystemTab.tsx'

export type SettingsApi = Pick<Api, 'getSettings' | 'putSettings' | 'admin' | 'putAdminSettings' | 'adminStop' | 'adminLeave'>

export interface SettingsPageProps {
  me: Me
  guilds: readonly Guild[]
  /** From the URL. */
  tab: SettingsTab
  /** From the URL (`/settings/server/:id`); without one the Server tab uses the last opened server, or asks. */
  guildId?: string
  onNavigate: (path: string, options?: { replace?: boolean }) => void
  /** Leave the settings (to the last opened server, or the server list). */
  onBack: () => void
  api?: SettingsApi
}

/**
 * The settings page (DESIGN.md section 6.2): a page of its own, not part of a server's console. Three tabs, each with
 * its own URL: Personal (the viewer's preferences), Server (the settings of one server) and, for the bot's owner only,
 * System.
 */
export function SettingsPage({ me, guilds, tab, guildId, onNavigate, onBack, api = defaultApi }: SettingsPageProps) {
  const owner = me.owner === true
  // The System tab is the owner's: anyone else who lands on its URL is sent to Personal.
  const active: SettingsTab = tab === 'system' && !owner ? 'personal' : tab
  // The server being configured: the one in the URL, else the last one the viewer opened (if they still share it with the bot).
  const server = guildId ?? entryGuild(guilds, readLastGuild()) ?? undefined

  useEffect(() => {
    if (tab === 'system' && !owner) onNavigate(settingsPath('personal'), { replace: true })
    else if (tab === 'server' && !guildId && server) onNavigate(settingsPath('server', server), { replace: true })
  }, [tab, owner, guildId, server, onNavigate])

  return (
    <div className="min-h-dvh bg-bg text-text">
      <div className="mx-auto flex max-w-3xl flex-col gap-6 px-8 py-6 max-sm:px-4">
        <header className="flex items-center gap-3">
          <Button variant="ghost" onPress={onBack}>
            <ArrowLeftIcon aria-hidden className="size-4" />
            {msg.settings.back}
          </Button>
          <h1 className="text-xl font-semibold">{msg.settings.title}</h1>
        </header>

        <Tabs selectedKey={active} onSelectionChange={(key) => onNavigate(settingsPath(key as SettingsTab, key === 'server' ? server : undefined))}>
          <TabList aria-label={msg.settings.tabsLabel}>
            <Tab id="personal">{msg.settings.tabs.personal}</Tab>
            <Tab id="server">{msg.settings.tabs.server}</Tab>
            {owner ? <Tab id="system">{msg.settings.tabs.system}</Tab> : null}
          </TabList>
          <TabPanel id="personal">
            <PersonalTab />
          </TabPanel>
          <TabPanel id="server">
            <ServerTab guildId={server} guilds={guilds} onPickGuild={(id) => onNavigate(settingsPath('server', id))} api={api} />
          </TabPanel>
          {owner ? (
            <TabPanel id="system">
              <SystemTab api={api} />
            </TabPanel>
          ) : null}
        </Tabs>
      </div>
    </div>
  )
}
