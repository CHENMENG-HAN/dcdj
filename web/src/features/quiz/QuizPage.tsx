import { useRef, useState } from 'react'
import { ArrowLeftIcon, BellSimpleIcon, BellSimpleSlashIcon, CaretDownIcon, CaretLeftIcon } from '@phosphor-icons/react'
import type { QuizSourceInput } from '@/api/client.ts'
import { msg } from '@/i18n/index.ts'
import { isSfxMuted, setSfxMuted } from '@/lib/quizSfx.ts'
import { shortcutLabel } from '@/lib/shortcuts.ts'
import { cn } from '@/lib/utils.ts'
import type { QuizSettings, QuizState } from '@/types.ts'
import { Button, DisabledReason, IconButton, Kbd } from '@/ui/index.ts'
import { QuizLobby } from './QuizLobby.tsx'
import { QuizResults } from './QuizResults.tsx'
import { QuizRound } from './QuizRound.tsx'
import { QuizScoreboard } from './QuizScoreboard.tsx'
import { QuizSetup } from './QuizSetup.tsx'
import { QuizTheater } from './QuizTheater.tsx'
import { GLASS_PILL } from './theater.ts'

export interface QuizActions {
  create: (source: QuizSourceInput, settings: QuizSettings) => Promise<unknown>
  join: () => Promise<unknown>
  start: () => Promise<unknown>
  end: () => Promise<unknown>
  answer: (round: number, choice: number) => unknown
}

export interface QuizPageProps {
  guildId: string
  viewerId: string
  quiz: QuizState | null
  /** Server time = Date.now() + this. */
  serverOffset: number
  /** The viewer's pick in the round being played (before the server confirms it), or null. */
  myAnswer: number | null
  /** Why the viewer cannot play (not in the bot's voice channel, offline); null when they can. */
  blockedReason: string | null
  /** Opening a game takes the player over: with something playing that is a DJ's call. Null when allowed. */
  createBlockedReason: string | null
  /** Leave the theater (the header's back button and Esc): back to the server's home. */
  onLeave: () => void
  actions: QuizActions
}

/** A header button whose press waits for its action. */
function HeaderAction({
  onPress,
  children,
  variant = 'floating',
  isDisabled,
}: {
  onPress: () => Promise<unknown>
  children: string
  variant?: 'hero' | 'floating'
  isDisabled?: boolean
}) {
  const [pending, setPending] = useState(false)
  return (
    <Button
      variant={variant}
      size="md"
      isDisabled={isDisabled}
      isPending={pending}
      onPress={() => {
        setPending(true)
        void onPress().finally(() => setPending(false))
      }}
    >
      {children}
    </Button>
  )
}

/** Round progress: past rounds lit, the current one a long bar, the rest dim. */
function RoundDots({ current, total }: { current: number; total: number }) {
  return (
    <span aria-hidden className="flex items-center gap-1 max-lg:hidden">
      {Array.from({ length: total }, (_, i) => {
        const round = i + 1
        return (
          <span
            key={round}
            className={cn(
              'h-1.5 rounded-full transition-all duration-(--dur-base)',
              round === current ? 'w-5 bg-accent' : round < current ? 'w-1.5 bg-accent-text' : 'w-1.5 bg-surface-3',
            )}
          />
        )
      })}
    </span>
  )
}

/**
 * The server's music quiz (docs/features/quiz.md, DESIGN.md "Music quiz"): a full-window dark theater for the whole flow,
 * setup → lobby → countdown / guessing → reveal → results, with no sidebar and no player bar.
 */
export function QuizPage({ guildId, viewerId, quiz: live, serverOffset, myAnswer, blockedReason, createBlockedReason, onLeave, actions }: QuizPageProps) {
  const [sfxMuted, setSfxMutedState] = useState(() => isSfxMuted())
  const [drawerOpen, setDrawerOpen] = useState(false)
  // Each viewer leaves the results on their own: "new game" only takes this viewer back to the setup, while the
  // game's results stay up for everybody else until someone opens a new game (which replaces them) or they expire.
  const [dismissed, setDismissed] = useState<string | null>(null)
  const quiz = live && !(live.phase === 'results' && live.id === dismissed) ? live : null
  const stage = useRef<HTMLDivElement>(null)

  const toggleSfx = () => {
    const next = !sfxMuted
    setSfxMuted(next)
    setSfxMutedState(next)
  }

  const phase = quiz?.phase ?? null
  const battle = phase === 'countdown' || phase === 'loading' || phase === 'guessing' || phase === 'reveal'
  const host = quiz !== null && quiz.hostId === viewerId
  const joined = quiz !== null && quiz.players.some((p) => p.id === viewerId)
  // After a reload the answer comes back with the reveal's picks.
  const mine = myAnswer ?? (quiz?.phase === 'reveal' ? (quiz.reveal?.picks.findIndex((ids) => ids.includes(viewerId)) ?? -1) : -1)

  const back = (
    <Button variant="floating" onPress={onLeave}>
      {battle ? <CaretDownIcon aria-hidden /> : <ArrowLeftIcon aria-hidden />}
      <span className="max-sm:hidden">{battle ? msg.player.collapse : msg.quiz.back}</span>
      <Kbd aria-hidden className="max-sm:hidden">
        {shortcutLabel('close')}
      </Kbd>
    </Button>
  )

  const center =
    battle && quiz ? (
      <div className="flex items-center gap-3">
        <h2 className="text-md font-medium whitespace-nowrap text-text tabular-nums">{msg.quiz.round(Math.max(1, quiz.round), quiz.total)}</h2>
        <RoundDots current={Math.max(1, quiz.round)} total={quiz.total} />
      </div>
    ) : null

  // Styled like the back (收合) button; it toggles the leaderboard drawer, and the host ends the game from that drawer.
  const right = battle ? (
    <Button variant="floating" onPress={() => setDrawerOpen((open) => !open)}>
      <CaretLeftIcon aria-hidden />
      {msg.quiz.scoreboard}
    </Button>
  ) : host && phase === 'lobby' ? (
    <HeaderAction onPress={actions.end}>{msg.quiz.end}</HeaderAction>
  ) : null

  // The sound sits apart from the header, in the theater's bottom-right corner: the UI sound effects (the music volume is each listener's own, in Discord).
  const sound = (
    <div className={cn('flex items-center gap-0.5 p-0.5', GLASS_PILL)}>
      <IconButton aria-label={sfxMuted ? msg.quiz.sfxOff : msg.quiz.sfxOn} size="md" onPress={toggleSfx}>
        {sfxMuted ? <BellSimpleSlashIcon className="size-4" /> : <BellSimpleIcon className="size-4" />}
      </IconButton>
    </div>
  )

  const join =
    battle && quiz && !joined ? (
      <DisabledReason reason={blockedReason}>
        <HeaderAction variant="hero" isDisabled={blockedReason !== null} onPress={actions.join}>
          {msg.quiz.join}
        </HeaderAction>
      </DisabledReason>
    ) : null

  const body = !quiz ? (
    <QuizSetup guildId={guildId} viewerId={viewerId} blockedReason={blockedReason ?? createBlockedReason} onCreate={actions.create} />
  ) : quiz.phase === 'lobby' ? (
    <QuizLobby quiz={quiz} viewerId={viewerId} blockedReason={blockedReason} onJoin={actions.join} onStart={actions.start} />
  ) : quiz.phase === 'results' ? (
    <QuizResults quiz={quiz} viewerId={viewerId} onAgain={() => setDismissed(quiz.id)} />
  ) : (
    <QuizRound
      quiz={quiz}
      viewerId={viewerId}
      serverOffset={serverOffset}
      myAnswer={mine >= 0 ? mine : null}
      cannotAnswer={blockedReason ?? (joined ? null : msg.quiz.spectating)}
      join={join}
      onAnswer={(round, choice) => void actions.answer(round, choice)}
    />
  )

  return (
    <QuizTheater
      backdrop={phase === 'reveal' ? 'reveal' : phase === 'results' ? 'spotlight' : 'ambient'}
      revealCover={quiz?.reveal?.track.thumbnailUrl}
      onLeave={onLeave}
      left={back}
      center={center}
      right={right}
      corner={sound}
      drawer={battle && quiz ? <QuizScoreboard quiz={quiz} viewerId={viewerId} /> : undefined}
      drawerTitle={
        quiz ? (
          <>
            {msg.quiz.scoreboard}
          </>
        ) : null
      }
      drawerFooter={
        battle && host ? (
          <HeaderAction variant="floating" onPress={actions.end}>
            {msg.quiz.end}
          </HeaderAction>
        ) : null
      }
      drawerOpen={battle && drawerOpen}
      onDrawerOpenChange={setDrawerOpen}
      scroll={phase === 'results'}
      stageRef={stage}
    >
      {body}
    </QuizTheater>
  )
}
