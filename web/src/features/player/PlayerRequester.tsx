import { RadioIcon } from '@phosphor-icons/react'
import { msg } from '@/i18n/index.ts'
import { isRadio, playerRequestedBy, requesterName } from '@/lib/requester.ts'
import type { Track } from '@/types.ts'

export interface PlayerRequesterProps {
  track: Track
  /** Put the channel before the requester. */
  withChannel?: boolean
  /** The radio is on: the radio capsule already names the station, so a radio track shows only its channel here. */
  radioOn?: boolean
  /** Keep the line's height when there is nothing to say (the player bar, so the title does not jump). */
  placeholder?: boolean
}

/**
 * The requester line of the player bar and the full-screen player: the channel and who requested the track, set apart
 * by space rather than a separator dot. A radio track names its station with a radio icon in the viewer's language.
 */
export function PlayerRequester({ track, withChannel = false, radioOn = false, placeholder = false }: PlayerRequesterProps) {
  const radio = isRadio(track.requestedBy)
  const channel = withChannel || (radio && radioOn) ? track.channel : undefined
  const who = radio ? (
    radioOn ? null : (
      <span className="inline-flex shrink-0 items-center gap-1">
        <RadioIcon aria-hidden weight="fill" className="size-3.5" />
        <span className="sr-only">{msg.radio.title}</span>
        {requesterName(track.requestedBy)}
      </span>
    )
  ) : (
    <span className="shrink-0">{playerRequestedBy(track.requestedBy)}</span>
  )
  if (!channel && !who) return placeholder ? <>{' '}</> : null
  return (
    <span className="inline-flex max-w-full min-w-0 items-center gap-3 align-bottom">
      {channel ? <span className="min-w-0 truncate">{channel}</span> : null}
      {who}
    </span>
  )
}
