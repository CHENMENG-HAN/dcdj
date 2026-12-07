import { useEffect, useRef, useState } from 'react'
import { msg } from '@/i18n/index.ts'
import { formatTime, minSec } from '@/lib/format.ts'
import { cn } from '@/lib/utils.ts'
import { DisabledReason, Slider } from '@/ui/index.ts'

/** After a seek, keep showing the chosen spot until the server's new position has had time to arrive. */
const HOLD_MS = 800

export interface ProgressBarProps {
  positionMs: number
  durationMs: number
  disabled: boolean
  /** Why the bar is off, shown on hover and focus (the DJ lock). */
  reason?: string | null
  onSeek: (ms: number) => void
  className?: string
}

/** Elapsed time, seek slider and total. The seek is sent when the drag (or key press) ends. */
export function ProgressBar({ positionMs, durationMs, disabled, reason, onSeek, className }: ProgressBarProps) {
  const [chosen, setChosen] = useState<number | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])

  const shown = chosen ?? Math.min(positionMs, durationMs)
  return (
    <div className={cn('flex w-full items-center gap-2 text-xs text-text-subtle tabular-nums', className)}>
      <span className="w-10 shrink-0 text-right">{formatTime(shown)}</span>
      <DisabledReason reason={reason} className="min-w-0 flex-1">
      <Slider
        isDisabled={disabled || durationMs === 0}
        aria-label={msg.player.progress}
        aria-valuetext={msg.player.progressValueText(minSec(shown), minSec(durationMs))}
        minValue={0}
        maxValue={Math.max(durationMs, 1)}
        step={1000}
        value={shown}
        onChange={setChosen}
        onChangeEnd={(ms) => {
          onSeek(ms)
          clearTimeout(timer.current)
          timer.current = setTimeout(() => setChosen(null), HOLD_MS)
        }}
      />
      </DisabledReason>
      <span className="w-10 shrink-0">{durationMs > 0 ? formatTime(durationMs) : msg.track.unknownDuration}</span>
    </div>
  )
}
