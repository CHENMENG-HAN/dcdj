import { useCallback, useSyncExternalStore } from 'react'
import type { Scheme } from '@/lib/color.ts'
import {
  effectiveScheme,
  systemIsLight,
  themeStore,
  watchSystemScheme,
  type ThemePreference,
} from '@/lib/theme.ts'

export interface Theme {
  /** What the viewer chose: system, light or dark. */
  preference: ThemePreference
  /** What is shown: the preference, or the system's scheme when it is `system`. */
  scheme: Scheme
  setPreference: (preference: ThemePreference) => void
  /** Switch to the opposite of the shown scheme and keep that as an explicit choice. */
  toggle: () => void
}

const subscribePreference = (onChange: () => void) => themeStore.subscribe(onChange)
const getPreference = () => themeStore.get()
const serverPreference = (): ThemePreference => 'system'

export function useTheme(): Theme {
  const preference = useSyncExternalStore(subscribePreference, getPreference, serverPreference)
  const light = useSyncExternalStore(watchSystemScheme, systemIsLight, () => false)
  const scheme = effectiveScheme(preference, light)
  const setPreference = useCallback((p: ThemePreference) => themeStore.set(p), [])
  const toggle = useCallback(() => themeStore.set(scheme === 'light' ? 'dark' : 'light'), [scheme])
  return { preference, scheme, setPreference, toggle }
}
