import { useEffect, useRef, useState } from 'react'
import { CheckIcon, CrownSimpleIcon, FireIcon } from '@phosphor-icons/react'
import { motion, useReducedMotion, useReducedMotionConfig } from 'motion/react'
import { msg } from '@/i18n/index.ts'
import { cn } from '@/lib/utils.ts'
import type { QuizState } from '@/types.ts'
import { MemberAvatar } from '@/ui/index.ts'
import { formatPoints } from './theater.ts'

export interface QuizScoreboardProps {
  quiz: QuizState
  viewerId: string
}

function AnimatedPoints({ value, reduced }: { value: number; reduced: boolean }) {
  const [shown, setShown] = useState(value)
  const fromRef = useRef(value)
  useEffect(() => {
    if (reduced || fromRef.current === value) {
      fromRef.current = value
      setShown(value)
      return
    }
    const start = fromRef.current
    const diff = value - start
    const started = performance.now()
    const dur = 360
    let raf = 0
    const step = (t: number) => {
      const p = Math.min(1, (t - started) / dur)
      const eased = 1 - (1 - p) ** 3
      setShown(Math.round(start + diff * eased))
      if (p < 1) raf = requestAnimationFrame(step)
      else fromRef.current = value
    }
    raf = requestAnimationFrame(step)
    return () => {
      cancelAnimationFrame(raf)
      fromRef.current = value
    }
  }, [value, reduced])
  return <span className="w-16 text-right text-md font-semibold text-text tabular-nums">{formatPoints(shown)}</span>
}

/** The drawer's full live scoreboard: smooth rank-overtake motion, rolling scores, streaks and gain pills. */
export function QuizScoreboard({ quiz, viewerId }: QuizScoreboardProps) {
  const reducedSystem = useReducedMotion() === true
  const reducedConfig = useReducedMotionConfig() === true
  const reduced = reducedSystem || reducedConfig
  const revealing = quiz.phase === 'reveal' || quiz.phase === 'results'
  const guessing = quiz.phase === 'guessing'

  return (
    <section aria-label={msg.quiz.scoreboard} className="flex flex-col gap-3 px-4 pb-4">
      <ol className="flex flex-col gap-1.5">
        {quiz.players.map((p, i) => {
          const gain = revealing ? (quiz.reveal?.gains[p.id] ?? 0) : 0
          const isMe = p.id === viewerId
          return (
            <motion.li
              key={p.id}
              layout={reduced ? false : 'position'}
              transition={reduced ? { duration: 0 } : { duration: 0.24, ease: [0.2, 0, 0, 1] }}
              className={cn('flex items-center gap-2.5 rounded-md border px-2.5 py-2', isMe ? 'border-accent/40 bg-accent-soft/60' : 'border-transparent bg-surface-2/60')}
            >
              <span className={cn('w-5 text-center text-sm font-semibold tabular-nums', i === 0 ? 'text-warning' : 'text-text-subtle')}>{i + 1}</span>
              <MemberAvatar member={p} size="lg" />
              <div className="min-w-0 flex-1">
                <span className="flex items-center gap-1">
                  <span className="truncate text-md font-medium text-text" title={p.name}>
                    {p.name}
                    {isMe ? <span className="font-normal text-text-muted"> ({msg.quiz.you})</span> : null}
                  </span>
                  {p.id === quiz.hostId ? <CrownSimpleIcon aria-label={msg.quiz.host} weight="fill" className="size-3.5 shrink-0 text-warning" /> : null}
                </span>
                {p.streak >= 2 ? (
                  <span className="mt-0.5 inline-flex items-center gap-0.5 text-xs text-warning tabular-nums" title={msg.quiz.streak(p.streak)}>
                    <FireIcon aria-hidden weight="fill" className="size-3.5" />
                    <span className="sr-only">{msg.quiz.streak(p.streak)}</span>
                    <span aria-hidden>{p.streak}</span>
                  </span>
                ) : null}
              </div>
              {guessing && p.answered ? (
                <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-success/15 text-success">
                  <CheckIcon aria-label={msg.quiz.hasAnswered} className="size-3.5" weight="bold" />
                </span>
              ) : null}
              {gain !== 0 ? (
                <motion.span
                  initial={reduced ? { opacity: 1 } : { opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.18 }}
                  className={cn('rounded-full px-1.5 py-0.5 text-xs font-semibold tabular-nums', gain > 0 ? 'bg-success/15 text-success' : 'bg-danger/15 text-danger')}
                >
                  {gain > 0 ? `+${gain}` : gain}
                </motion.span>
              ) : null}
              <AnimatedPoints value={p.points} reduced={reduced} />
            </motion.li>
          )
        })}
      </ol>
    </section>
  )
}
