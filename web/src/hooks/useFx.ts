import { useSyncExternalStore } from 'react'
import { DEFAULT_FX, readFx, subscribeFx, type FxPrefs } from '@/lib/fx/fxPref.ts'

/** The viewer's full-screen background choice (style, intensity, speed); re-renders when it changes. */
export function useFx(): FxPrefs {
  return useSyncExternalStore(subscribeFx, readFx, () => DEFAULT_FX)
}
