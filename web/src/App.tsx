import { I18nProvider } from 'react-aria-components'
import { lazy, Suspense, useCallback, useEffect, useState } from 'react'
import type { Me } from '@/api/client.ts'
import { LoginScreen } from '@/features/auth/LoginScreen.tsx'
import { useLoginNotice } from '@/features/auth/loginNotice.ts'
import { GuildPicker } from '@/features/guilds/GuildPicker.tsx'
import { useAuth } from '@/hooks/useAuth.ts'
import { useGuilds } from '@/hooks/useGuilds.ts'
import { useLocale } from '@/hooks/useLocale.ts'
import { msg } from '@/i18n/index.ts'
import { entryGuild, forgetLastGuild, readLastGuild } from '@/lib/lastGuild.ts'
import { startPrefsSync, stopPrefsSync } from '@/lib/prefsSync.ts'
import { guildPath, settingsPath, useRoute, type Route } from '@/router.ts'
import { ErrorState, toast, ToastRegion } from '@/ui/index.ts'

// The server page (player, queue, search) is the bulk of the app; the login screen and the picker
// do not need it. It is fetched as soon as the user is signed in, while the picker is still showing.
const loadGuildPage = () => import('@/app/GuildPage.tsx')
const GuildPage = lazy(() => loadGuildPage().then((m) => ({ default: m.GuildPage })))
// Settings are visited rarely: their own chunk, fetched when first opened.
const SettingsPage = lazy(() => import('@/features/settings/SettingsPage.tsx').then((m) => ({ default: m.SettingsPage })))

// The component gallery is a development tool. `import.meta.env.DEV` is replaced by a literal at
// build time, so in production this is `null` and the dynamic import is dropped from the bundle.
const Gallery = import.meta.env.DEV ? lazy(() => import('@/dev/Gallery.tsx')) : null

/** Which page of a server each route shows. */
const PAGE_OF = {
  'guild-home': 'home',
  guild: 'queue',
  'guild-search': 'search',
  'guild-history': 'history',
  'guild-charts': 'charts',
  'guild-quiz': 'quiz',
  'guild-playlists': 'playlists',
  'guild-playlist': 'playlist',
  'guild-shared-playlist': 'shared',
  'guild-favorites': 'favorites',
} as const

type Navigate = (path: string, options?: { replace?: boolean }) => void

interface SignedInProps {
  me: Me
  route: Route
  navigate: Navigate
  onLogout: () => void
  onSignedOut: () => void
}

/** After login: open the remembered server straight away, otherwise let the user pick one. */
function SignedIn({ me, route, navigate, onLogout, onSignedOut }: SignedInProps) {
  const { status, guilds, reload } = useGuilds()
  // Only the first arrival at "/" jumps ahead; once the user has opened a server, "/" is the picker.
  const [firstArrival, setFirstArrival] = useState(true)
  const go = useCallback<Navigate>(
    (path, options) => {
      setFirstArrival(false)
      navigate(path, options)
    },
    [navigate],
  )
  useEffect(() => void loadGuildPage(), [])
  const target = route.name === 'home' && firstArrival && status === 'ready' ? entryGuild(guilds, readLastGuild()) : null

  useEffect(() => {
    if (target) navigate(guildPath(target), { replace: true })
  }, [target, navigate])

  const onLost = useCallback(() => {
    forgetLastGuild()
    toast.error(msg.guilds.lost)
    reload()
    go('/', { replace: true })
  }, [go, reload])

  if (route.name === 'settings') {
    const last = entryGuild(guilds, readLastGuild())
    return (
      <Suspense fallback={<div aria-busy="true" aria-label={msg.common.loading} className="min-h-dvh bg-bg" />}>
        <SettingsPage me={me} guilds={guilds} tab={route.tab} guildId={route.guildId} onNavigate={go} onBack={() => go(last ? guildPath(last) : '/')} />
      </Suspense>
    )
  }
  if (route.name in PAGE_OF) {
    const pageRoute = route as Extract<Route, { name: keyof typeof PAGE_OF }>
    return (
      <Suspense fallback={<div aria-busy="true" aria-label={msg.common.loading} className="min-h-dvh bg-bg" />}>
      <GuildPage
        key={pageRoute.guildId}
        guildId={pageRoute.guildId}
        page={PAGE_OF[pageRoute.name]}
        playlistId={pageRoute.name === 'guild-playlist' || pageRoute.name === 'guild-shared-playlist' ? pageRoute.playlistId : undefined}
        me={me}
        guilds={guilds}
        onNavigate={go}
        onLogout={onLogout}
        onSettings={() => go(settingsPath('personal'))}
        onLost={onLost}
        onSignedOut={onSignedOut}
      />
      </Suspense>
    )
  }
  if (status === 'error') {
    return (
      <div className="min-h-dvh bg-bg pt-16 text-text">
        <ErrorState title={msg.guilds.loadFailed} onRetry={reload} />
      </div>
    )
  }
  if (status === 'loading' || target) return <div aria-busy="true" aria-label={msg.common.loading} className="min-h-dvh bg-bg" />
  return <GuildPicker guilds={guilds} onOpen={(id) => go(guildPath(id))} />
}

function Console() {
  const { route, navigate } = useRoute()
  const auth = useAuth()
  const notice = useLoginNotice()

  // The server's copy of the viewer's preferences wins over what this browser remembered; from here on changes are saved to it.
  const prefs = auth.status === 'authed' ? auth.me?.prefs : undefined
  useEffect(() => {
    if (auth.status === 'authed') startPrefsSync(prefs)
    else stopPrefsSync()
  }, [auth.status, prefs])

  if (auth.status === 'loading') return <div aria-busy="true" aria-label={msg.common.loading} className="min-h-dvh bg-bg" />
  if (auth.status === 'error') {
    return (
      <div className="min-h-dvh bg-bg pt-16 text-text">
        <ErrorState title={msg.guilds.loadFailed} onRetry={auth.retry} />
      </div>
    )
  }
  if (auth.status === 'anon' || !auth.me) {
    const returnTo = route.name in PAGE_OF ? guildPath((route as Extract<Route, { guildId: string }>).guildId) : undefined
    return <LoginScreen notice={notice} returnTo={returnTo} />
  }
  return <SignedIn me={auth.me} route={route} navigate={navigate} onLogout={() => void auth.logout()} onSignedOut={auth.retry} />
}

function Routed() {
  const { route } = useRoute()
  if (Gallery && route.name === 'dev-gallery') {
    return (
      <Suspense fallback={null}>
        <Gallery />
      </Suspense>
    )
  }
  return (
    <>
      <Console />
      <ToastRegion />
    </>
  )
}

/**
 * Subscribes to the locale store. A change re-renders the whole tree top-down in place (no remount, so
 * no refetch and no lost state), and every `msg.*` read picks up the new language. This relies on
 * nothing caching a `msg` value; see the note at the `msg` export in i18n/index.ts.
 */
export default function App() {
  const { locale } = useLocale()
  return (
    // React Aria's own strings (drag and drop announcements) follow the UI language, not the browser's.
    <I18nProvider locale={locale}>
      <Routed />
    </I18nProvider>
  )
}
