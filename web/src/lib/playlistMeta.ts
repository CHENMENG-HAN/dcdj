import { msg } from '@/i18n/index.ts'

/** "N 首 · 1 小時 5 分鐘": the count, and the total length when the songs' lengths are known. */
export function playlistMeta(count: number, durationMs: number): string {
  const minutes = durationMs > 0 ? Math.max(1, Math.round(durationMs / 60_000)) : 0
  if (minutes === 0) return msg.playlists.tracks(count)
  return msg.playlists.meta(count, msg.playlists.duration(Math.floor(minutes / 60), minutes % 60))
}
