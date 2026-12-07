import type { TrackInput } from '@/api/client.ts'

/** The fields a playlist keeps of a song seen anywhere in the console (a search result, a queue row, a history entry). */
export function toTrackInput(t: { title: string; url: string; durationMs: number; thumbnailUrl?: string }): TrackInput {
  return { title: t.title, url: t.url, durationMs: Math.max(0, Math.round(t.durationMs)), thumbnailUrl: t.thumbnailUrl ?? '' }
}
