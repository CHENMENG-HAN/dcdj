import { useEffect, useSyncExternalStore } from 'react'
import { api as defaultApi, type Api } from '@/api/client.ts'
import { loadRadioStations, radioStationsLoaded, radioStationsSnapshot, subscribeRadioStations } from '@/lib/radioStations.ts'
import type { RadioStation } from '@/types.ts'

export { resetRadioStations } from '@/lib/radioStations.ts'

/** The bot's radio stations (lib/radioStations.ts), fetched again on focus while one is still preparing. */
export function useRadioStations(api: Pick<Api, 'radioStations'> = defaultApi): readonly RadioStation[] {
  const list = useSyncExternalStore(subscribeRadioStations, radioStationsSnapshot, radioStationsSnapshot)
  useEffect(() => {
    if (!radioStationsLoaded()) void loadRadioStations(api)
    const onFocus = () => {
      if (radioStationsSnapshot().some((s) => !s.available)) void loadRadioStations(api)
    }
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [api])
  return list
}
