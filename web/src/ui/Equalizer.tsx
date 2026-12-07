import { cn } from '@/lib/utils.ts'

// Three bars of different resting heights; while playing each scales at its own pace.
const BARS = [
  { rest: 'h-2', playing: 'animate-eq-a' },
  { rest: 'h-3', playing: 'animate-eq-b' },
  { rest: 'h-1.5', playing: 'animate-eq-c' },
]

export interface EqualizerProps {
  playing?: boolean
  className?: string
  barClassName?: string
}

/** Three-bar animated equalizer; stops when paused or under `prefers-reduced-motion: reduce`. */
export function Equalizer({ playing = true, className, barClassName }: EqualizerProps) {
  return (
    <span aria-hidden className={cn('flex h-3 items-end gap-0.5', className)} data-playing={playing}>
      {BARS.map((bar, i) => (
        <span key={i} className={cn('w-0.5 rounded-full bg-accent-text', bar.rest, playing && bar.playing, barClassName)} />
      ))}
    </span>
  )
}
