import type { LoopMode, PlayerState } from '@/types.ts'

/** What the player UI may ask for. A subset of useGuildSession's actions, so tests can fake it. */
export interface PlayerActions {
  togglePause: () => unknown
  skip: () => unknown
  /** Previous track (early in a song) or back to its start; the server decides. */
  previous: () => unknown
  shuffle: () => unknown
  setLoop: (mode: LoopMode) => unknown
  /** Turn autoplay on or off. */
  setAutoplay: (enabled: boolean) => unknown
  /** Switch the radio to a station, or turn it off with null. Missing hides the radio control. */
  setRadio?: (stationId: string | null) => unknown
  seek: (ms: number) => unknown
  /** Remove an upcoming track by its 1-based position (and id, so the server can catch a stale position); resolves truthy when the server accepted it. */
  remove: (position: number, trackId?: string) => unknown
}

export interface PlayerViewProps {
  player: PlayerState
  /** The viewer cannot control playback (permission or connection): everything is shown but inert. */
  disabled: boolean
  actions: PlayerActions
  /**
   * DJ mode is on and the viewer is not a DJ: shuffle, loop and seeking are off (with the reason on hover and
   * focus). Missing means no restriction.
   */
  djLocked?: boolean
  /** Skipping the current track is allowed: a DJ, or the track is the viewer's or Autoplay's. Missing means allowed. */
  canSkip?: boolean
}
