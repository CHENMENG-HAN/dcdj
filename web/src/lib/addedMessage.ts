import type { Placement, PlayResult } from '@/api/client.ts'
import { msg } from '@/i18n/index.ts'

/** The toast for one add: a track, or a whole playlist ("已加入歌單《名稱》共 N 首,略過 M 首"). Shared by search and history. */
export function addedMessage(result: PlayResult, placement: Placement = 'end'): string {
  if (result.playlistTitle || result.added > 1) {
    return msg.search.addedPlaylist(result.playlistTitle || result.track.title, result.added, result.skipped)
  }
  // Nothing was playing, so "next" started it at once (position 0).
  if (placement === 'next' && result.position !== 0) return msg.search.playingNext(result.track.title)
  if (placement === 'now') return msg.search.nowPlaying(result.track.title)
  return msg.search.addedTrack(result.track.title)
}
