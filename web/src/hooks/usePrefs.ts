import { useCallback, useSyncExternalStore } from 'react'
import { readUpNextOpen, rememberUpNextOpen, subscribeUpNextOpen } from '@/features/player/upNextPref.ts'
import { readFx, rememberFx, type FxPrefs } from '@/lib/fx/fxPref.ts'
import { useFx } from '@/hooks/useFx.ts'
import { useLocale } from '@/hooks/useLocale.ts'
import { useTheme } from '@/hooks/useTheme.ts'
import { pushPrefs } from '@/lib/prefsSync.ts'
import { readShareLikeActivity, rememberShareLikeActivity, subscribeShareLikeActivity } from '@/lib/shareLikeActivityPref.ts'
import type { LocalePreference } from '@/lib/locale.ts'
import type { ThemePreference } from '@/lib/theme.ts'

/** The viewer's preferences with setters that apply at once and save to the server (reverting if that fails). */
export function usePrefs() {
  const theme = useTheme()
  const language = useLocale()
  const upNextOpen = useSyncExternalStore(subscribeUpNextOpen, readUpNextOpen, () => false)
  const shareLikeActivity = useSyncExternalStore(subscribeShareLikeActivity, readShareLikeActivity, () => true)

  const setTheme = useCallback(
    (next: ThemePreference) => {
      const prev = theme.preference
      if (next === prev) return
      theme.setPreference(next)
      pushPrefs({ theme: next }, () => theme.setPreference(prev))
    },
    [theme],
  )
  /** The sidebar's light/dark switch: the opposite of what is shown now, kept as an explicit choice. */
  const toggleTheme = useCallback(() => setTheme(theme.scheme === 'light' ? 'dark' : 'light'), [setTheme, theme.scheme])
  const setLocale = useCallback(
    (next: LocalePreference) => {
      const prev = language.preference
      if (next === prev) return
      language.setPreference(next)
      pushPrefs({ locale: next }, () => language.setPreference(prev))
    },
    [language],
  )
  const setUpNextOpen = useCallback(
    (next: boolean) => {
      const prev = readUpNextOpen()
      if (next === prev) return
      rememberUpNextOpen(next)
      pushPrefs({ upNextOpen: next }, () => rememberUpNextOpen(prev))
    },
    [],
  )

  const fx = useFx()
  const setFx = useCallback((patch: Partial<FxPrefs>) => {
    const prev = readFx()
    const next = { ...prev, ...patch }
    if (next.style === prev.style && next.intensity === prev.intensity && next.speed === prev.speed) return
    rememberFx(next)
    pushPrefs(
      {
        ...(next.style !== prev.style ? { fxStyle: next.style } : null),
        ...(next.intensity !== prev.intensity ? { fxIntensity: next.intensity } : null),
        ...(next.speed !== prev.speed ? { fxSpeed: next.speed } : null),
      },
      () => rememberFx(prev),
    )
  }, [])

  const setShareLikeActivity = useCallback((next: boolean) => {
    const prev = readShareLikeActivity()
    if (next === prev) return
    rememberShareLikeActivity(next)
    pushPrefs({ shareLikeActivity: next }, () => rememberShareLikeActivity(prev))
  }, [])

  return { fx, setFx, theme: theme.preference, scheme: theme.scheme, locale: language.preference, upNextOpen, shareLikeActivity, setTheme, toggleTheme, setLocale, setUpNextOpen, setShareLikeActivity }
}
