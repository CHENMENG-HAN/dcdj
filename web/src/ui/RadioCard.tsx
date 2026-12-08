import { Button as AriaButton } from 'react-aria-components'
import { msg } from '@/i18n/index.ts'
import { stationGradient, stationName } from '@/lib/radio.ts'
import { cn } from '@/lib/utils.ts'
import type { RadioStation } from '@/types.ts'
import { Equalizer } from './Equalizer.tsx'
import { StationIcon } from './StationIcon.tsx'
import { focusRing } from './styles.ts'

export interface RadioCardProps {
  station: RadioStation
  /** This server's radio plays this station now. */
  playing: boolean
  /** The music is paused (the equalizer rests). */
  paused?: boolean
  /** Pressing the card turns this station on, or off when it is playing. Omitted, the card is inert but focusable. */
  onPress?: () => void
  className?: string
}

/**
 * A station in the home page's radio row (DESIGN.md "Shared interaction rules"): the station's colours as the artwork with its icon, then
 * its name. The playing station shows an equalizer; a station still preparing its pool says so and cannot be started.
 */
export function RadioCard({ station, playing, paused = false, onPress, className }: RadioCardProps) {
  const name = stationName(station)
  const inert = onPress === undefined || (!station.available && !playing)
  return (
    <div className={cn('group relative', className)}>
      <AriaButton
        onPress={inert ? undefined : onPress}
        aria-disabled={inert || undefined}
        // The visible name and status line name the card; pressed = this station is on air (pressing again turns it off).
        aria-pressed={playing}
        className={cn(
          'flex w-full flex-col gap-2 rounded-lg p-2 text-left transition-colors',
          'data-hovered:bg-surface-2 data-pressed:bg-surface-3 aria-disabled:cursor-default aria-disabled:data-hovered:bg-transparent aria-disabled:data-pressed:bg-transparent',
          focusRing,
        )}
      >
        <span
          aria-hidden
          data-station={station.id}
          className={cn('relative flex aspect-square w-full items-center justify-center overflow-hidden rounded-md text-on-accent', !station.available && 'opacity-50')}
          style={{ backgroundImage: stationGradient(station) }}
        >
          <StationIcon name={station.icon} className="size-1/3" />
          {playing ? (
            <span className="absolute right-2 bottom-2 flex size-7 items-center justify-center rounded-full bg-overlay/80 backdrop-blur-sm">
              <Equalizer playing={!paused} />
            </span>
          ) : null}
        </span>
        <span className="flex min-w-0 flex-col">
          <span className="truncate text-md font-medium text-text" title={name}>
            {name}
          </span>
          {/* Only a state worth saying: playing or still preparing. The row already says these are stations. The line keeps its height so cards stay aligned. */}
          <span className="h-4 truncate text-xs text-text-subtle">{playing ? msg.radio.playing : station.available ? null : msg.radio.preparing}</span>
        </span>
      </AriaButton>
    </div>
  )
}
