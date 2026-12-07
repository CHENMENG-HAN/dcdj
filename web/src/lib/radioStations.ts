import { api as defaultApi, type Api } from '@/api/client.ts'
import type { RadioStation } from '@/types.ts'

/**
 * The bot's radio stations, fetched once per page and shared: the home page, the player and every place that names a
 * radio track's station (in the viewer's language, which the server cannot know for a shared state). An empty list
 * (loading, failed, or an older server without a radio) hides the radio controls.
 */
let stations: readonly RadioStation[] = []
let byId = new Map<string, RadioStation>()
let inFlight: Promise<void> | null = null
let loaded = false
const listeners = new Set<() => void>()

export function loadRadioStations(api: Pick<Api, 'radioStations'> = defaultApi): Promise<void> {
  inFlight ??= Promise.resolve()
    .then(() => api.radioStations())
    .then(
      (r) => {
        stations = r.stations
        byId = new Map(r.stations.map((s) => [s.id, s]))
        loaded = true
        for (const l of [...listeners]) l()
      },
      () => undefined, // stay as we were: the radio controls simply do not show
    )
    .finally(() => {
      inFlight = null
    })
  return inFlight
}

export const radioStationsLoaded = (): boolean => loaded
export const radioStationsSnapshot = (): readonly RadioStation[] => stations
export const radioStationById = (id: string): RadioStation | undefined => byId.get(id)

export function subscribeRadioStations(l: () => void): () => void {
  listeners.add(l)
  return () => void listeners.delete(l)
}

/** Test seam. */
export function resetRadioStations(): void {
  stations = []
  byId = new Map()
  inFlight = null
  loaded = false
  for (const l of [...listeners]) l()
}
