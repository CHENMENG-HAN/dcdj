import { msg } from '@/i18n/index.ts'
import { stationName } from '@/lib/radio.ts'
import { radioStationById } from '@/lib/radioStations.ts'
import type { Member } from '@/types.ts'

/** The id the server gives to tracks it queued by itself (Autoplay); there is no such Discord user. */
export const AUTOPLAY_ID = 'autoplay'
/** Tracks the radio queued: `radio:<station id>` (plain `radio` before stations were named). */
export const RADIO_ID = 'radio'

export const isAutoplay = (member: Pick<Member, 'id'>): boolean => member.id === AUTOPLAY_ID
export const isRadio = (member: Pick<Member, 'id'>): boolean => member.id === RADIO_ID || member.id.startsWith(`${RADIO_ID}:`)

/**
 * Who to show for a track's requester. Autoplay is named in the viewer's language. A radio track is named after its
 * station in the viewer's language too (the server's state is shared, so its name follows the Discord server's
 * language); the server's name is the fallback until the stations are loaded. A person by their own name.
 */
export function requesterName(member: Member): string {
  if (isAutoplay(member)) return msg.autoplay.name
  if (isRadio(member)) {
    const station = radioStationById(member.id.slice(RADIO_ID.length + 1))
    return station ? stationName(station) : member.name
  }
  return member.name
}

/**
 * May this viewer skip, remove, move or jump to this track while DJ mode restricts them? DJs can do anything;
 * everyone else only touches their own tracks and the ones Autoplay or the radio added.
 */
export function canManageTrack(track: { requestedBy: Member }, viewer: { dj: boolean; userId: string }): boolean {
  return viewer.dj || track.requestedBy.id === viewer.userId || isAutoplay(track.requestedBy) || isRadio(track.requestedBy)
}

/** "Requested by Mei" for the player bar and full-screen player; Autoplay says so instead (the radio has its own line, see PlayerRequester). */
export const playerRequestedBy = (member: Member): string => (isAutoplay(member) ? msg.player.requestedByAutoplay : msg.player.requestedBy(requesterName(member)))

/** The same for the queue page's now-playing card. */
export const queueRequestedBy = (member: Member): string =>
  isAutoplay(member) ? msg.queue.requestedByAutoplay : isRadio(member) ? msg.queue.requestedByRadio(requesterName(member)) : msg.queue.requestedBy(member.name)

/** Whether the player's requester line has nothing to say: a radio track with no known channel while the radio capsule names the station. */
export const requesterLineEmpty = (track: { requestedBy: Member; channel?: string }, radioOn: boolean): boolean => radioOn && isRadio(track.requestedBy) && !track.channel
