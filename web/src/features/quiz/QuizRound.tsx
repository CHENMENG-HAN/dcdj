import { useEffect, useRef, type ReactNode } from 'react'
import { CheckCircleIcon, ClockIcon, FireIcon, XCircleIcon } from '@phosphor-icons/react'
import { AnimatePresence, motion, useReducedMotion, useReducedMotionConfig } from 'motion/react'
import { LikeButton } from '@/hooks/LikeButton.tsx'
import { msg } from '@/i18n/index.ts'
import { quizSfx } from '@/lib/quizSfx.ts'
import { isTypingEvent } from '@/lib/shortcuts.ts'
import { cn } from '@/lib/utils.ts'
import type { QuizState, QuizStanding } from '@/types.ts'
import { Cover, Equalizer, QuizChoice, type QuizChoiceState } from '@/ui/index.ts'
import { secondsLeft, useServerNow } from './clock.ts'
import { formatPoints, GLASS_PILL } from './theater.ts'

type Urgency = 'normal' | 'warning' | 'danger'

/** Ring geometry (SVG units): the ring hugs the record. */
const RING_R = 48
const RING_C = 2 * Math.PI * RING_R

const RING_STROKES: Record<Urgency, string> = {
  normal: 'stroke-accent',
  warning: 'stroke-warning',
  danger: 'stroke-danger',
}

export interface QuizRoundProps {
  quiz: QuizState
  viewerId: string
  serverOffset: number
  /** The viewer's pick in this round, or null. */
  myAnswer: number | null
  /** Why the viewer cannot answer (a spectator, or not in the bot's voice channel); null when they can. */
  cannotAnswer: string | null
  /** The spectator's join button, shown with the reason they cannot answer. */
  join?: ReactNode
  onAnswer: (round: number, choice: number) => void
}

/**
 * The glowing countdown ring around the record. Its arc is moved every frame from the server's deadline through an
 * SVG attribute (the CSP forbids inline style attributes); the color follows the urgency.
 */
function CountdownRing({ startedAt, endsAt, serverOffset, urgency }: { startedAt: number | null; endsAt: number | null; serverOffset: number; urgency: Urgency }) {
  const arc = useRef<SVGCircleElement>(null)
  useEffect(() => {
    if (startedAt === null || endsAt === null) {
      arc.current?.setAttribute('stroke-dashoffset', '0')
      return
    }
    let raf = 0
    const frame = () => {
      const left = Math.max(0, Math.min(1, (endsAt - (Date.now() + serverOffset)) / Math.max(1, endsAt - startedAt)))
      arc.current?.setAttribute('stroke-dashoffset', String(RING_C * (1 - left)))
      if (left > 0) raf = requestAnimationFrame(frame)
    }
    raf = requestAnimationFrame(frame)
    return () => cancelAnimationFrame(raf)
  }, [startedAt, endsAt, serverOffset])
  return (
    <svg aria-hidden viewBox="0 0 100 100" className="absolute inset-0 size-full -rotate-90 overflow-visible">
      <circle cx="50" cy="50" r={RING_R} fill="none" strokeWidth="1.4" className="stroke-surface-3" />
      <circle
        ref={arc}
        cx="50"
        cy="50"
        r={RING_R}
        fill="none"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeDasharray={RING_C}
        strokeDashoffset={0}
        className={cn('transition-[stroke] duration-(--dur-base)', RING_STROKES[urgency], urgency === 'danger' && 'animate-pulse motion-reduce:animate-none')}
      />
    </svg>
  )
}

/** The mystery record: matte grooves, slow spin while the clip plays, a purple label with a live equalizer. */
function Vinyl({ spinning }: { spinning: boolean }) {
  return (
    <span aria-hidden className="absolute inset-3 flex items-center justify-center rounded-full">
      <span className={cn('absolute inset-0 rounded-full border border-border-strong bg-vinyl', spinning && 'animate-spin-slow')} />
      <span className="relative flex size-1/3 items-center justify-center rounded-full bg-accent shadow-glow-accent">
        <Equalizer playing={spinning} className="h-5 gap-1" barClassName="w-1 bg-on-accent" />
      </span>
    </span>
  )
}

/** The revealed song in the record's place: the cover clears from a blur beside the result badges and the title. */
function RevealLockup({
  track,
  outcome,
  gain,
  streak,
  reduced,
}: {
  track: NonNullable<QuizState['reveal']>['track']
  outcome: 'correct' | 'wrong' | 'missed'
  gain: number
  streak: number
  reduced: boolean
}) {
  return (
    <div data-testid="quiz-reveal" className="flex w-full max-w-205 items-center justify-center gap-8 max-sm:flex-col max-sm:gap-4">
      <motion.div
        initial={reduced ? { opacity: 0 } : { opacity: 0.4, filter: 'blur(16px)', scale: 0.92 }}
        animate={reduced ? { opacity: 1 } : { opacity: 1, filter: 'blur(0px)', scale: 1 }}
        transition={
          reduced
            ? { duration: 0.18 }
            : {
                type: 'spring',
                stiffness: 380,
                damping: 36,
                filter: { duration: 0.6 },
                opacity: { duration: 0.6 },
              }
        }
        className="shrink-0 overflow-hidden rounded-lg shadow-glow-accent"
      >
        <Cover src={track.thumbnailUrl} size="large" className="size-55 max-sm:size-36" />
      </motion.div>
      <div className="flex min-w-0 max-w-120 flex-col gap-2 max-sm:items-center max-sm:text-center">
        <div className="flex flex-wrap items-center gap-2" aria-live="polite">
          <span
            className={cn(
              'inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-sm font-medium tabular-nums',
              outcome === 'correct' ? 'bg-success/20 text-success shadow-glow-success' : outcome === 'wrong' ? 'bg-danger/20 text-danger' : 'bg-surface-3 text-text-muted',
            )}
          >
            {outcome === 'correct' ? <CheckCircleIcon aria-hidden weight="fill" className="size-4" /> : null}
            {outcome === 'wrong' ? <XCircleIcon aria-hidden weight="fill" className="size-4" /> : null}
            {outcome === 'missed' ? <ClockIcon aria-hidden className="size-4" /> : null}
            {outcome === 'correct' ? msg.quiz.correct : outcome === 'wrong' ? msg.quiz.wrong : msg.quiz.missed}
            {gain > 0 ? <span>+{formatPoints(gain)}</span> : gain < 0 ? <span>{formatPoints(gain)}</span> : null}
          </span>
          {outcome === 'correct' && streak >= 2 ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-warning/20 px-3 py-1 text-sm font-medium text-warning tabular-nums">
              <FireIcon aria-hidden weight="fill" className="size-4" />
              {msg.quiz.streakBadge(streak)}
            </span>
          ) : null}
        </div>
        <div className="flex min-w-0 items-center gap-3 max-sm:justify-center">
          <p className="line-clamp-2 min-w-0 text-2xl font-semibold break-words text-text" title={track.title}>
            {track.title}
          </p>
          <LikeButton
            track={{
              title: `${track.artist} - ${track.title}`,
              url: track.url,
              durationMs: track.durationMs,
              thumbnailUrl: track.thumbnailUrl,
            }}
            size="md"
          />
        </div>
        <p className="truncate text-lg text-text-muted" title={track.artist}>
          {track.artist}
        </p>
      </div>
    </div>
  )
}

function choiceState(revealed: boolean, correct: boolean, mine: boolean, pickedByOthers: boolean, canPick: boolean): QuizChoiceState {
  if (revealed) return correct ? 'correct' : mine ? 'wrong' : pickedByOthers ? 'others' : 'faded'
  if (mine) return 'picked'
  return canPick ? 'open' : 'dimmed'
}

/**
 * The battle stage (DESIGN.md "Music quiz"): one fixed-size centerpiece that is the countdown, the spinning mystery record
 * inside its countdown ring, or the album reveal (zero layout shift), and the 2×2 frosted answer tiles below.
 */
export function QuizRound({ quiz, viewerId, serverOffset, myAnswer, cannotAnswer, join, onAnswer }: QuizRoundProps) {
  const { phase, question, reveal } = quiz
  const reducedSystem = useReducedMotion() === true
  const reducedConfig = useReducedMotionConfig() === true
  const reduced = reducedSystem || reducedConfig
  const now = useServerNow(serverOffset, phase === 'countdown' || phase === 'guessing')
  const guessing = phase === 'guessing' && question !== null
  const canPick = guessing && cannotAnswer === null && myAnswer === null

  const meStanding = quiz.players.find((p) => p.id === viewerId)
  const byId = new Map<string, QuizStanding>(quiz.players.map((p) => [p.id, p]))
  const choices = question?.choices ?? []
  const leftSecs = guessing && question.endsAt !== null ? secondsLeft(question.endsAt, now) : 0
  const urgency: Urgency = !guessing || myAnswer !== null ? 'normal' : leftSecs <= 3 ? 'danger' : leftSecs <= 5 ? 'warning' : 'normal'
  const countdownSec = quiz.countdownEndsAt === null ? null : Math.max(1, secondsLeft(quiz.countdownEndsAt, now))
  const revealOutcome: 'correct' | 'wrong' | 'missed' = reveal === null || myAnswer === null ? 'missed' : myAnswer === reveal.correct ? 'correct' : 'wrong'
  const viewerGain = reveal?.gains[viewerId] ?? 0

  // Web Audio SFX: tick on the last 3 seconds, a chime on the reveal.
  const lastTickRef = useRef<number | null>(null)
  useEffect(() => {
    if (!guessing || myAnswer !== null || leftSecs <= 0 || leftSecs > 3) {
      lastTickRef.current = null
      return
    }
    if (lastTickRef.current !== leftSecs) {
      lastTickRef.current = leftSecs
      quizSfx.tick(leftSecs === 1)
    }
  }, [guessing, myAnswer, leftSecs])

  const lastRevealRound = useRef<number | null>(null)
  useEffect(() => {
    if (phase !== 'reveal' || !reveal) return
    if (lastRevealRound.current === quiz.round) return
    lastRevealRound.current = quiz.round
    if (revealOutcome === 'correct') quizSfx.correct(Math.max(1, meStanding?.streak ?? 1))
    else if (revealOutcome === 'wrong') quizSfx.wrong()
  }, [phase, reveal, quiz.round, revealOutcome, meStanding?.streak])

  // Keys 1–4 answer (DESIGN.md "Keyboard shortcuts": local to this view, like the queue's own keys).
  const pick = useRef<(choice: number) => void>(() => undefined)
  useEffect(() => {
    pick.current = (choice) => {
      if (canPick && question && choice < question.choices.length) {
        quizSfx.lock()
        onAnswer(quiz.round, choice)
      }
    }
  })
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || isTypingEvent(e)) return
      const n = Number(e.key)
      if (!Number.isInteger(n) || n < 1 || n > 4) return
      e.preventDefault()
      pick.current(n - 1)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const status = phase === 'countdown' ? msg.quiz.countdown : phase === 'loading' ? msg.quiz.loading : guessing ? cannotAnswer : null

  return (
    <section aria-label={msg.quiz.title} className="flex w-full flex-col items-center gap-8 max-sm:gap-5">
      {/* The centerpiece keeps one size through countdown, guessing and reveal: nothing below it moves. */}
      <div className="relative flex h-84 w-full items-center justify-center max-sm:h-auto max-sm:min-h-60">
        <AnimatePresence mode="wait" initial={false}>
          {phase === 'reveal' && reveal ? (
            <motion.div
              key={`reveal-${quiz.round}`}
              className="flex w-full justify-center"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: reduced ? 0 : 0.18 }}
            >
              <RevealLockup track={reveal.track} outcome={revealOutcome} gain={viewerGain} streak={meStanding?.streak ?? 0} reduced={reduced} />
              {/* The next round starts in 5 seconds. */}
              <span aria-hidden className="absolute bottom-0 left-1/2 h-0.5 w-80 -translate-x-1/2 overflow-hidden rounded-full bg-surface-3 max-sm:hidden">
                <span key={quiz.round} className="block h-full animate-drain rounded-full bg-text-muted" />
              </span>
            </motion.div>
          ) : (
            <motion.div
              key="record"
              className="flex flex-col items-center gap-4"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: reduced ? 0 : 0.18 }}
            >
              <div className="relative size-66 max-sm:size-44">
                <CountdownRing startedAt={guessing ? question.startedAt : null} endsAt={guessing ? question.endsAt : null} serverOffset={serverOffset} urgency={urgency} />
                {phase === 'countdown' ? (
                  <span
                    className="absolute inset-3 flex flex-col items-center justify-center rounded-full border border-border-strong bg-surface-1/70 backdrop-blur-lg"
                    aria-live="polite"
                  >
                    <motion.span
                      key={countdownSec ?? 'done'}
                      initial={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.7 }}
                      animate={reduced ? { opacity: 1 } : { opacity: 1, scale: 1 }}
                      transition={{ duration: 0.24, ease: [0.2, 0, 0, 1] }}
                      className="text-3xl font-semibold text-accent-text tabular-nums"
                    >
                      {countdownSec ?? ''}
                    </motion.span>
                  </span>
                ) : (
                  <Vinyl spinning={guessing} />
                )}
              </div>
              <div className="flex h-10 items-center justify-center gap-3" aria-live="polite">
                {guessing && question.endsAt !== null ? (
                  <span
                    aria-label={msg.quiz.secondsLeft(leftSecs)}
                    className={cn(
                      'text-center text-3xl font-semibold tabular-nums transition-colors duration-(--dur-base)',
                      urgency === 'danger' ? 'text-danger' : urgency === 'warning' ? 'text-warning' : 'text-text',
                    )}
                  >
                    {String(leftSecs).padStart(2, '0')}
                  </span>
                ) : null}
                {status ? <span className={cn('inline-flex h-8 items-center px-3.5 text-sm text-text-muted tabular-nums', GLASS_PILL)}>{status}</span> : null}
                {guessing ? join : null}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* 2×2 answer tiles; they keep their place from guessing to reveal. */}
      <div role="group" aria-label={msg.quiz.choices} className="grid min-h-46 w-full max-w-205 grid-cols-2 gap-4 max-sm:gap-2">
        {(guessing || phase === 'reveal') &&
          choices.map((c, i) => {
            const mine = myAnswer === i
            const correct = reveal?.correct === i
            const pickers = (reveal?.picks[i] ?? []).map((id) => byId.get(id)).filter((p): p is QuizStanding => p !== undefined)
            const state = choiceState(reveal !== null, correct, mine, pickers.length > 0, canPick)
            return (
              <QuizChoice
                key={i}
                index={i + 1}
                title={c.title}
                subtitle={c.artist}
                thumbnailUrl={c.thumbnailUrl}
                state={state}
                picked={mine}
                badge={state === 'picked' ? msg.quiz.lockedBadge : state === 'correct' ? msg.quiz.answer : undefined}
                pickers={pickers}
                pickedByLabel={pickers.length > 0 ? msg.quiz.pickedBy(pickers.map((p) => p.name).join(', ')) : undefined}
                onPress={() => pick.current(i)}
              />
            )
          })}
      </div>
    </section>
  )
}
