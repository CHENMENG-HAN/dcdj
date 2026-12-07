import { useCallback, useSyncExternalStore } from 'react'
import { localeStore, type Locale, type LocalePreference } from '@/lib/locale.ts'

export interface LocaleState {
  /** What the viewer chose: system, English or Traditional Chinese. */
  preference: LocalePreference
  /** What is shown: the preference, or the browser's language when it is `system`. */
  locale: Locale
  setPreference: (preference: LocalePreference) => void
}

const subscribe = (onChange: () => void) => localeStore.subscribe(onChange)
const getPreference = () => localeStore.get()
const getLocale = () => localeStore.locale()
const serverPreference = (): LocalePreference => 'system'
const serverLocale = (): Locale => 'en'

export function useLocale(): LocaleState {
  const preference = useSyncExternalStore(subscribe, getPreference, serverPreference)
  const locale = useSyncExternalStore(subscribe, getLocale, serverLocale)
  const setPreference = useCallback((p: LocalePreference) => localeStore.set(p), [])
  return { preference, locale, setPreference }
}
