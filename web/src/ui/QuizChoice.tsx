import { CheckCircleIcon, LockSimpleIcon, XCircleIcon } from '@phosphor-icons/react'
import { Button as AriaButton } from 'react-aria-components'
import { cn } from '@/lib/utils.ts'
import type { Member } from '@/types.ts'
import { Cover } from './Cover.tsx'
import { MemberAvatar } from './MemberAvatar.tsx'
import { focusRing } from './styles.ts'

/**
 * `open`: can be picked. `picked`: the viewer's answer, locked in until the reveal. `dimmed`: not pickable (another
 * one was picked, or the viewer cannot answer). On the reveal: `correct` (the right answer), `wrong` (the viewer's
 * wrong pick), `others` (a wrong answer somebody else picked) and `faded` (a wrong answer nobody picked).
 */
export type QuizChoiceState = 'open' | 'picked' | 'dimmed' | 'correct' | 'wrong' | 'others' | 'faded'

export interface QuizChoiceProps {
  /** 1-based; also the key that picks it. */
  index: number
  title: string
  subtitle: string
  thumbnailUrl?: string
  state: QuizChoiceState
  /** The viewer's own pick (also when it turned out right or wrong). */
  picked: boolean
  onPress: () => void
  /** A small visible badge in the top-right corner (e.g. "Locked", "Answer"). */
  badge?: string
  /** Players who picked this option (stacked in the bottom-right corner on the reveal). */
  pickers?: readonly Member[]
  /** Accessible label for `pickers` (e.g. "Picked by: Aiko"). */
  pickedByLabel?: string
}

const STATES: Record<QuizChoiceState, string> = {
  open: 'border-border-strong bg-surface-1/70 data-hovered:border-accent/50 data-hovered:bg-surface-2/85 data-pressed:scale-98',
  picked: 'border-accent bg-accent/18 shadow-glow-accent',
  dimmed: 'border-border bg-surface-1/50 opacity-55',
  correct: 'border-success bg-success/16 shadow-glow-success',
  wrong: 'border-danger bg-danger/14 shadow-glow-danger',
  others: 'border-border bg-surface-1/50 opacity-80',
  faded: 'border-border bg-surface-1/50 opacity-45',
}

const KEYCAP_STATES: Record<QuizChoiceState, string> = {
  open: 'border-border-strong bg-surface-2 text-text-muted',
  picked: 'border-accent bg-accent text-on-accent',
  dimmed: 'border-border bg-surface-2 text-text-subtle',
  correct: 'border-success bg-success text-on-accent',
  wrong: 'border-danger bg-danger text-on-accent',
  others: 'border-border bg-surface-2 text-text-subtle',
  faded: 'border-border bg-surface-2 text-text-subtle',
}

const BADGE_STATES: Partial<Record<QuizChoiceState, string>> = {
  picked: 'bg-accent text-on-accent',
  correct: 'bg-success text-on-accent',
  wrong: 'bg-danger text-on-accent',
}

/** One answer of a quiz round: a frosted keycap tile with the song title, artist, state badge and picker avatars. */
export function QuizChoice({ index, title, subtitle, thumbnailUrl, state, picked, onPress, badge, pickers, pickedByLabel }: QuizChoiceProps) {
  return (
    <AriaButton
      aria-pressed={picked}
      isDisabled={state !== 'open'}
      onPress={onPress}
      className={cn(
        'relative flex min-h-21 w-full items-center gap-3.5 overflow-hidden rounded-lg border px-4 py-3 text-left backdrop-blur-lg transition-[background-color,border-color,opacity,box-shadow,scale] duration-(--dur-base) max-sm:min-h-18 max-sm:gap-2 max-sm:px-3',
        focusRing,
        STATES[state],
      )}
    >
      <span
        aria-hidden
        className={cn(
          'flex size-8 shrink-0 items-center justify-center rounded-sm border font-mono text-md font-medium tabular-nums transition-colors duration-(--dur-fast) max-sm:hidden',
          KEYCAP_STATES[state],
        )}
      >
        {index}
      </span>
      {thumbnailUrl !== undefined ? <Cover src={thumbnailUrl} className="size-12 shrink-0 max-sm:size-10" /> : null}
      <span className={cn('min-w-0 flex-1', (badge || state === 'correct' || state === 'wrong') && 'pr-12')}>
        {/* Two lines before it cuts: the 2×2 grid is narrow on a phone. */}
        <span className="line-clamp-2 text-lg font-medium break-words text-text max-sm:text-md" title={title}>
          {title}
        </span>
        {subtitle ? (
          <span className="mt-0.5 block truncate text-sm text-text-muted" title={subtitle}>
            {subtitle}
          </span>
        ) : null}
      </span>

      {badge || state === 'correct' || state === 'wrong' ? (
        <span className="absolute top-2.5 right-3 flex items-center gap-1">
          {state === 'correct' ? <CheckCircleIcon aria-hidden weight="fill" className="size-4 text-success" /> : null}
          {state === 'wrong' ? <XCircleIcon aria-hidden weight="fill" className="size-4 text-danger" /> : null}
          {badge ? (
            <span className={cn('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium', BADGE_STATES[state] ?? 'bg-surface-3 text-text-muted')}>
              {state === 'picked' ? <LockSimpleIcon aria-hidden weight="fill" className="size-3" /> : null}
              {badge}
            </span>
          ) : null}
        </span>
      ) : null}

      {pickers && pickers.length > 0 ? (
        <span className="absolute right-3 bottom-2.5 flex items-center" title={pickedByLabel}>
          {pickedByLabel ? <span className="sr-only">{pickedByLabel}</span> : null}
          <span aria-hidden className="flex -space-x-1.5">
            {pickers.slice(0, 6).map((p) => (
              <MemberAvatar key={p.id} member={p} size="md" cutout />
            ))}
          </span>
        </span>
      ) : null}
    </AriaButton>
  )
}
