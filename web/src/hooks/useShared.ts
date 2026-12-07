import { useCallback } from 'react'
import { api } from '@/api/client.ts'
import { useRemote } from './useRemote.ts'

/** The playlists members shared to a server (the viewer's own included), refreshed when the window gets focus again. */
export function useSharedPlaylists(guildId: string) {
  const load = useCallback((signal: AbortSignal) => api.sharedPlaylists(guildId, signal).then((r) => r.playlists), [guildId])
  return useRemote(load, guildId)
}

/** One shared playlist with its songs; `not-found` when it is not shared to this server (any more). */
export function useSharedPlaylist(guildId: string, id: string) {
  const load = useCallback((signal: AbortSignal) => api.sharedPlaylist(guildId, id, signal), [guildId, id])
  return useRemote(load, `${guildId}/${id}`)
}
