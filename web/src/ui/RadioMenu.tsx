import { RadioIcon, StopIcon } from '@phosphor-icons/react'
import { Button as AriaButton } from 'react-aria-components'
import { msg } from '@/i18n/index.ts'
import { stationName } from '@/lib/radio.ts'
import { cn } from '@/lib/utils.ts'
import type { RadioStation } from '@/types.ts'
import { DisabledReason } from './DisabledReason.tsx'
import { IconButton } from './IconButton.tsx'
import { Menu } from './Menu.tsx'
import { StationIcon } from './StationIcon.tsx'
import { focusRing } from './styles.ts'

export interface RadioMenuProps {
  stations: readonly RadioStation[]
  /** The station on air in this server, or null when the radio is off. */
  stationId: string | null
  /** The viewer cannot control playback (permission or connection). */
  disabled: boolean
  /** DJ mode is on and the viewer is not a DJ. */
  djLocked?: boolean
  /** Switch to a station, or turn the radio off with null. */
  onSelect: (stationId: string | null) => void
  /** Sizes for the full-screen player's bigger controls. */
  className?: string
}

/**
 * The radio control of the player bar and the full-screen player (DESIGN.md section 4.1). Off, a radio icon button; on,
 * a capsule with the station's icon and name. Either opens the station menu, with "Turn off" when on.
 */
export function RadioMenu({ stations, stationId, disabled, djLocked = false, onSelect, className }: RadioMenuProps) {
  const on = stations.find((s) => s.id === stationId) ?? null
  if (stations.length === 0 && !on) return null
  const reason = disabled ? null : djLocked ? msg.dj.only : null
  const locked = disabled || djLocked
  const items = [
    ...stations.map((s) => ({
      id: s.id,
      label: stationName(s),
      icon: <StationIcon name={s.icon} />,
      hint: s.available ? undefined : msg.radio.preparing,
      isDisabled: !s.available && s.id !== stationId,
      onAction: () => s.id !== stationId && onSelect(s.id),
    })),
    ...(on ? [{ id: 'off', label: msg.radio.stop, icon: <StopIcon aria-hidden />, separatorBefore: true, onAction: () => onSelect(null) }] : []),
  ]
  const trigger = on ? (
    <AriaButton
      isDisabled={locked}
      aria-label={msg.radio.onAir(stationName(on))}
      className={cn(
        'inline-flex h-7 max-w-48 min-w-0 items-center gap-1.5 rounded-full border border-border-strong px-2.5 text-sm transition-colors select-none',
        'data-hovered:bg-surface-2 data-pressed:bg-surface-3 data-disabled:opacity-40',
        focusRing,
        className,
      )}
    >
      <span aria-hidden className="flex shrink-0 text-text-muted">
        <StationIcon name={on.icon} className="size-4" />
      </span>
      <span className="truncate text-text">{stationName(on)}</span>
    </AriaButton>
  ) : (
    <IconButton isDisabled={locked} aria-label={msg.radio.open} className={className}>
      <RadioIcon aria-hidden />
    </IconButton>
  )
  return (
    <DisabledReason reason={reason}>
      <Menu aria-label={msg.radio.stations} placement="top end" items={items} selectedId={stationId ?? undefined} trigger={trigger} />
    </DisabledReason>
  )
}
