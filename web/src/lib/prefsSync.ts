import { api as defaultApi, type Api, type Prefs } from '@/api/client.ts'
import { rememberUpNextOpen } from '@/features/player/upNextPref.ts'
import { msg } from '@/i18n/index.ts'
import { normalizeFx, readFx, rememberFx } from '@/lib/fx/fxPref.ts'
import { normalizeHomeSections, readHomeSections, rememberHomeSections, sameHomeSections } from '@/lib/homeSectionsPref.ts'
import { localeStore, parseLocalePreference } from '@/lib/locale.ts'
import { readShareLikeActivity, rememberShareLikeActivity } from '@/lib/shareLikeActivityPref.ts'
import { parsePreference, themeStore } from '@/lib/theme.ts'
import { toast } from '@/ui/Toast.tsx'

/**
 * Preferences live in two places: the server (so they follow the viewer to another browser) and localStorage (so the
 * first paint is right before the server has answered). Once signed in, the server's copy wins and is written into the
 * local stores; from then on every change is applied locally at once and saved to the server.
 *
 * Sync is off until the server's prefs have arrived: an older server has none, and a signed-out screen has no one to save for.
 */
let synced = false
let api: Pick<Api, 'putPrefs'> = defaultApi

/** Test seam. */
export function setPrefsApi(next: Pick<Api, 'putPrefs'>): void {
  api = next
}

/** Apply the server's preferences to this browser and start saving later changes. Call with `me.prefs` after login. */
export function startPrefsSync(prefs: Prefs | undefined): void {
  synced = prefs !== undefined
  if (!prefs) return
  const theme = parsePreference(prefs.theme)
  if (themeStore.get() !== theme) themeStore.set(theme)
  const locale = parseLocalePreference(prefs.locale)
  if (localeStore.get() !== locale) localeStore.set(locale)
  rememberUpNextOpen(prefs.upNextOpen === true)
  // A server older than M17 sends no background choice: keep what this browser has.
  if (prefs.fxStyle !== undefined || prefs.fxIntensity !== undefined || prefs.fxSpeed !== undefined) {
    const have = readFx()
    const fx = normalizeFx({ style: prefs.fxStyle ?? have.style, intensity: prefs.fxIntensity ?? have.intensity, speed: prefs.fxSpeed ?? have.speed })
    if (fx.style !== have.style || fx.intensity !== have.intensity || fx.speed !== have.speed) rememberFx(fx)
  }
  // A server older than M19 sends no home-section layout: keep what this browser has.
  if (prefs.homeOrder !== undefined || prefs.homeHidden !== undefined) {
    const have = readHomeSections()
    const next = normalizeHomeSections({ order: prefs.homeOrder ?? have.order, hidden: prefs.homeHidden ?? have.hidden })
    if (!sameHomeSections(have, next)) rememberHomeSections(next)
  }
  // A server older than M22 sends no shareLikeActivity choice: keep what this browser has.
  if (prefs.shareLikeActivity !== undefined && readShareLikeActivity() !== prefs.shareLikeActivity) {
    rememberShareLikeActivity(prefs.shareLikeActivity)
  }
}

export function stopPrefsSync(): void {
  synced = false
}

/**
 * Saves one change. Optimistic: the caller has applied it already; `revert` puts the old value back when the server
 * refuses or cannot be reached, after saying so.
 */
export function pushPrefs(patch: Partial<Prefs>, revert: () => void): void {
  if (!synced) return
  api.putPrefs(patch).catch(() => {
    revert()
    toast.error(msg.settings.personal.saveFailed)
  })
}
