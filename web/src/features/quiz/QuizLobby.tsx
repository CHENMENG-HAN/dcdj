import { useEffect, useRef, useState } from 'react'
import { CrownSimpleIcon, PlayIcon } from '@phosphor-icons/react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { msg } from '@/i18n/index.ts'
import { cn } from '@/lib/utils.ts'
import type { QuizState } from '@/types.ts'
import { Button, DisabledReason, MemberAvatar } from '@/ui/index.ts'
import { GLASS_CARD } from './theater.ts'

/** Seats ease in and the row re-centers smoothly as players join or leave. */
const SEAT = { type: 'spring', stiffness: 380, damping: 32 } as const

const HALO_R = 46
const HALO_C = 2 * Math.PI * HALO_R

export interface QuizLobbyProps {
  quiz: QuizState
  viewerId: string
  /** Why the viewer cannot join (not in the bot's voice channel, offline); null when they can. */
  blockedReason: string | null
  onJoin: () => Promise<unknown>
  onStart: () => Promise<unknown>
}

/** The record with a glowing ring that fills as rounds get prepared; it breathes green once the game can start. */
function PreparationHalo({ ready, total, canStart }: { ready: number; total: number; canStart: boolean }) {
  const arc = useRef<SVGCircleElement>(null)
  const fraction = total > 0 ? ready / total : 0
  // An SVG attribute, not a style: the CSP forbids inline style attributes.
  useEffect(() => arc.current?.setAttribute('stroke-dashoffset', String(HALO_C * (1 - fraction))), [fraction])
  return (
    <div role="progressbar" aria-label={msg.quiz.preparing(ready, total)} aria-valuemin={0} aria-valuemax={total} aria-valuenow={ready} className="relative size-40">
      {canStart ? <span aria-hidden className="absolute inset-2 animate-breathe rounded-full shadow-glow-success" /> : null}
      <svg aria-hidden viewBox="0 0 100 100" className="absolute inset-0 size-full -rotate-90">
        <circle cx="50" cy="50" r={HALO_R} fill="none" strokeWidth="2" className="stroke-surface-3" />
        <circle
          ref={arc}
          cx="50"
          cy="50"
          r={HALO_R}
          fill="none"
          strokeWidth="2.4"
          strokeLinecap="round"
          strokeDasharray={HALO_C}
          strokeDashoffset={HALO_C}
          className={cn('transition-[stroke-dashoffset,stroke] duration-(--dur-slow)', canStart ? 'stroke-success' : 'stroke-accent')}
        />
      </svg>
      <span aria-hidden className="absolute inset-4 flex items-center justify-center rounded-full border border-border-strong bg-vinyl">
        <span className="size-1/3 rounded-full bg-accent shadow-glow-accent" />
      </span>
    </div>
  )
}

/** A button whose press waits for its action (the spinner shows while it runs). */
function PendingButton({ onPress, label, isDisabled, icon = false }: { onPress: () => Promise<unknown>; label: string; isDisabled: boolean; icon?: boolean }) {
  const [pending, setPending] = useState(false)
  return (
    <Button
      variant="hero"
      size="xl"
      isDisabled={isDisabled}
      isPending={pending}
      onPress={() => {
        setPending(true)
        void onPress().finally(() => setPending(false))
      }}
      className="w-60"
    >
      {icon && !pending ? <PlayIcon aria-hidden weight="fill" className="size-4" /> : null}
      {label}
    </Button>
  )
}

/**
 * The party salon (DESIGN.md "Music quiz"): the preparation record halo, the players' seats with one empty seat inviting
 * more, and the start (host) or join action.
 */
export function QuizLobby({ quiz, viewerId, blockedReason, onJoin, onStart }: QuizLobbyProps) {
  const host = quiz.hostId === viewerId
  const joined = quiz.players.some((p) => p.id === viewerId)
  const reduced = useReducedMotion() === true
  const ready = Math.min(quiz.ready, quiz.total)
  // The status under the halo already says when the songs are ready; the hint only covers what it does not.
  const hint = host ? (quiz.canStart ? null : msg.quiz.startHint) : msg.quiz.waitingHost

  return (
    <section aria-labelledby="quiz-lobby" className="flex w-full max-w-220 flex-col items-center gap-10 max-sm:gap-7">
      <h2 id="quiz-lobby" className="sr-only">
        {msg.quiz.lobby}
      </h2>

      <div className="flex flex-col items-center gap-3">
        <PreparationHalo ready={ready} total={quiz.total} canStart={quiz.canStart} />
        <p className={cn('text-md', quiz.canStart ? 'text-success' : 'text-text-muted')}>{quiz.canStart ? msg.quiz.lobbyReady : msg.quiz.lobbyPreparing}</p>
      </div>

      <div role="region" aria-labelledby="quiz-players" className="flex w-full flex-col gap-3">
        <h3 id="quiz-players" className="sr-only">
          {msg.quiz.players}
        </h3>
        <ol className="flex flex-wrap justify-center gap-3">
          <AnimatePresence initial={false} mode="popLayout">
            {quiz.players.map((p) => {
              const isMe = p.id === viewerId
              return (
                <motion.li
                  key={p.id}
                  layout={!reduced}
                  initial={reduced ? false : { opacity: 0, scale: 0.92 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={reduced ? { opacity: 0, transition: { duration: 0 } } : { opacity: 0, scale: 0.92 }}
                  transition={SEAT}
                  className={cn('flex h-16 w-70 max-w-full items-center gap-3 px-3.5', GLASS_CARD, isMe && 'border-accent/50 bg-accent-soft')}
                >
                  <MemberAvatar member={p} size="xl" />
                  <span className="min-w-0 flex-1 truncate text-md font-medium text-text" title={p.name}>
                    {p.name}
                    {isMe ? <span className="font-normal text-text-muted"> ({msg.quiz.you})</span> : null}
                  </span>
                  {p.id === quiz.hostId ? (
                    <CrownSimpleIcon aria-label={msg.quiz.host} weight="fill" className="size-4 shrink-0 text-warning" />
                  ) : (
                    <span aria-hidden className="size-2 shrink-0 rounded-full bg-success" />
                  )}
                </motion.li>
              )
            })}
          </AnimatePresence>
        </ol>
      </div>

      <div className="flex flex-col items-center gap-3">
        {joined ? null : (
          <DisabledReason reason={blockedReason}>
            <PendingButton label={msg.quiz.join} isDisabled={blockedReason !== null} onPress={onJoin} />
          </DisabledReason>
        )}
        {host ? <PendingButton label={msg.quiz.start} isDisabled={!quiz.canStart} onPress={onStart} icon /> : null}
        {hint ? <p className="text-sm text-text-muted">{hint}</p> : null}
      </div>
    </section>
  )
}
