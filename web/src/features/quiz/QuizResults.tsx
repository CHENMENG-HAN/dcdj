import { useEffect, useState, type ReactNode } from 'react'
import { CrownSimpleIcon, FireIcon, LightningIcon, ListPlusIcon, SealCheckIcon, TrophyIcon } from '@phosphor-icons/react'
import { motion, useReducedMotion, useReducedMotionConfig } from 'motion/react'
import { api } from '@/api/client.ts'
import { LikeButton } from '@/hooks/LikeButton.tsx'
import { msg } from '@/i18n/index.ts'
import { quizSfx } from '@/lib/quizSfx.ts'
import { cn } from '@/lib/utils.ts'
import type { QuizState, QuizStanding } from '@/types.ts'
import { Button, Cover, MemberAvatar, showToast, type MemberAvatarSize } from '@/ui/index.ts'
import { Separated } from './Separated.tsx'
import { GLASS_CARD, GLASS_PILL } from './theater.ts'

export interface QuizResultsProps {
  quiz: QuizState
  viewerId: string
  /** Back to the setup, for this viewer only. */
  onAgain: () => void
}

const PLATFORMS: Record<1 | 2 | 3, { height: string; avatar: MemberAvatarSize; delay: number }> = {
  1: { height: 'h-60 max-sm:h-48', avatar: '3xl', delay: 0.36 },
  2: { height: 'h-47.5 max-sm:h-38', avatar: '2xl', delay: 0.22 },
  3: { height: 'h-41 max-sm:h-33', avatar: '2xl', delay: 0.08 },
}

function Platform({ player, rank, viewerId, reduced }: { player: QuizStanding; rank: 1 | 2 | 3; viewerId: string; reduced: boolean }) {
  const first = rank === 1
  const { height, avatar, delay } = PLATFORMS[rank]
  return (
    <motion.li
      initial={reduced ? { opacity: 0 } : { opacity: 0, y: 24 }}
      animate={{ opacity: 1, y: 0 }}
      transition={reduced ? { duration: 0.18 } : { duration: 0.4, delay, ease: [0.2, 0, 0, 1] }}
      className={cn('flex max-w-60 min-w-0 flex-1 flex-col items-center', rank === 1 ? 'order-2' : rank === 2 ? 'order-1' : 'order-3')}
    >
      {first ? <CrownSimpleIcon aria-hidden weight="fill" className="mb-1 size-7 text-warning" /> : null}
      <div
        className={cn(
          'flex w-full flex-col items-center justify-start gap-1.5 rounded-t-lg border border-b-0 px-3 pt-4 text-center backdrop-blur-lg',
          height,
          first ? 'border-accent/60 bg-accent/18 shadow-glow-gold' : 'border-border bg-surface-1/70',
        )}
      >
        <MemberAvatar member={player} size={avatar} />
        <span className={cn('text-sm font-semibold tabular-nums', first ? 'text-warning' : 'text-text-muted')}>#{rank}</span>
        <span className="w-full truncate text-md font-medium text-text" title={player.name}>
          {player.name}
          {player.id === viewerId ? <span className="font-normal text-text-muted"> ({msg.quiz.you})</span> : null}
        </span>
        <span className={cn('font-semibold text-text tabular-nums', first ? 'text-xl' : 'text-lg')}>{msg.quiz.points(player.points)}</span>
      </div>
    </motion.li>
  )
}

function Highlight({ icon, label, value }: { icon: ReactNode; label: string; value: readonly string[] }) {
  return (
    <div className={cn('flex min-w-0 items-center gap-2 px-4 py-2 text-sm', GLASS_PILL)}>
      {icon}
      <dt className="shrink-0 text-text-muted">{label}</dt>
      <dd className="flex min-w-0 items-center gap-2 font-medium text-text tabular-nums" title={value.join(' / ')}>
        <Separated parts={value} />
      </dd>
    </div>
  )
}

/**
 * Two-stage results (DESIGN.md "Music quiz"): the first screen is the award ceremony (2-1-3 podium rising #3 → #1,
 * the other standings, up to three highlights, new game); below it, the round's songs.
 */
export function QuizResults({ quiz, viewerId, onAgain }: QuizResultsProps) {
  const reducedSystem = useReducedMotion() === true
  const reducedConfig = useReducedMotionConfig() === true
  const reduced = reducedSystem || reducedConfig
  const results = quiz.results
  const name = (id: string) => quiz.players.find((p) => p.id === id)?.name ?? ''
  const solo = quiz.players.length === 1 ? quiz.players[0] : null
  const podium = quiz.players.slice(0, 3)
  const rest = quiz.players.slice(3)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)

  useEffect(() => {
    quizSfx.fanfare()
  }, [quiz.id])

  const saveAsPlaylist = async () => {
    if (!results || results.tracks.length === 0 || saving || saved) return
    setSaving(true)
    try {
      const playlistName = msg.quiz.savePlaylistName(quiz.sourceLabel)
      const created = await api.createPlaylist(playlistName)
      await api.addPlaylistTracks(created.id, {
        tracks: results.tracks.map((t) => ({
          url: t.url,
          title: `${t.artist} - ${t.title}`,
          durationMs: t.durationMs,
          thumbnailUrl: t.thumbnailUrl,
        })),
      })
      setSaved(true)
      showToast({
        tone: 'success',
        message: msg.quiz.savedPlaylist(playlistName, results.tracks.length),
      })
    } catch {
      showToast({ tone: 'error', message: msg.errors.unexpected })
    } finally {
      setSaving(false)
    }
  }

  // The hardest track ("本局大魔王"): the lowest share of right answers among rounds somebody could answer.
  const rounds = results?.rounds ?? []
  let bossIndex = -1
  let worstRate = 1
  rounds.forEach((r, i) => {
    if (r.eligibleCount <= 0) return
    const rate = r.correctCount / r.eligibleCount
    if (rate < worstRate) {
      worstRate = rate
      bossIndex = i
    }
  })

  const showReport = Boolean(results && results.tracks.length > 0)

  return (
    <section aria-labelledby="quiz-results" className="flex w-full flex-col items-center">
      {/* First screen: the ceremony */}
      <div className="flex w-full max-w-190 flex-col items-center gap-7 pt-6">
        <div className="flex items-center gap-2.5">
          <TrophyIcon aria-hidden weight="fill" className="size-7 text-warning" />
          <h2 id="quiz-results" className="text-2xl font-semibold text-text">
            {msg.quiz.results}
          </h2>
        </div>

        {solo ? (
          <div className={cn('flex w-full max-w-90 flex-col items-center gap-2 border-accent/60 bg-accent/18 p-6 text-center shadow-glow-gold', GLASS_CARD)}>
            <span className="text-sm font-medium text-accent-text">{msg.quiz.soloTitle}</span>
            <MemberAvatar member={solo} size="3xl" />
            <span className="text-lg font-medium text-text">{solo.name}</span>
            <span className="text-2xl font-semibold text-text tabular-nums">{msg.quiz.points(solo.points)}</span>
          </div>
        ) : (
          <ol className="flex w-full items-end justify-center gap-3 max-sm:gap-2">
            {podium.map((p, i) => (
              <Platform key={p.id} player={p} rank={(i + 1) as 1 | 2 | 3} viewerId={viewerId} reduced={reduced} />
            ))}
          </ol>
        )}

        {rest.length > 0 ? (
          <ol className={cn('flex max-w-full flex-wrap items-center justify-center gap-x-4 gap-y-1 px-5 py-2 text-sm', GLASS_PILL)}>
            {rest.map((p, i) => (
              <li key={p.id} className="flex items-center gap-1.5 tabular-nums">
                <span className="text-text-subtle">#{i + 4}</span>
                <span className="max-w-32 truncate text-text" title={p.name}>
                  {p.name}
                </span>
                <span className="text-text-muted">{msg.quiz.points(p.points)}</span>
              </li>
            ))}
          </ol>
        ) : null}

        {results && (results.fastest || results.longestStreak || results.perfect.length > 0) ? (
          <dl className="flex max-w-full flex-wrap items-center justify-center gap-2">
            {results.fastest ? (
              <Highlight
                icon={<LightningIcon aria-hidden weight="fill" className="size-4 shrink-0 text-warning" />}
                label={msg.quiz.fastest}
                value={msg.quiz.fastestValue(name(results.fastest.userId), (results.fastest.ms / 1000).toFixed(2))}
              />
            ) : null}
            {results.longestStreak ? (
              <Highlight
                icon={<FireIcon aria-hidden weight="fill" className="size-4 shrink-0 text-warning" />}
                label={msg.quiz.longestStreak}
                value={msg.quiz.streakValue(name(results.longestStreak.userId), results.longestStreak.streak)}
              />
            ) : null}
            {results.perfect.length > 0 ? (
              <Highlight
                icon={<SealCheckIcon aria-hidden weight="fill" className="size-4 shrink-0 text-success" />}
                label={msg.quiz.perfect}
                value={[results.perfect.map(name).join(', ')]}
              />
            ) : null}
          </dl>
        ) : null}

        <Button variant="hero" size="xl" onPress={onAgain}>
          {msg.quiz.again}
        </Button>
      </div>

      {/* Second screen: the report */}
      {showReport && results ? (
        <div className="flex w-full max-w-230 flex-col gap-6 pt-12">
          {results.tracks.length > 0 ? (
            <div className={cn('flex flex-col gap-3 p-5', GLASS_CARD)}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 id="quiz-songs" className="text-md font-medium text-text">
                  {msg.quiz.songs(results.tracks.length)}
                </h3>
                <Button variant="glass" size="md" isPending={saving} isDisabled={saved} onPress={() => void saveAsPlaylist()}>
                  <ListPlusIcon aria-hidden className="size-4" />
                  {msg.quiz.savePlaylist}
                </Button>
              </div>
              <ol aria-labelledby="quiz-songs" className="flex flex-col gap-0.5">
                {results.tracks.map((t, i) => {
                  const summary = rounds[i]
                  const facts = [
                    t.artist,
                    ...(summary && summary.eligibleCount > 0 ? [msg.quiz.correctRate(summary.correctCount, summary.eligibleCount)] : []),
                    ...(summary?.fastest ? msg.quiz.fastestValue(name(summary.fastest.userId), (summary.fastest.ms / 1000).toFixed(2)) : []),
                  ]
                  return (
                    <li key={`${t.url}-${i}`} className="flex items-center gap-3 rounded-md px-2 py-2 transition-colors hover:bg-surface-2/70">
                      <span className="w-6 text-right font-mono text-sm text-text-subtle tabular-nums">{String(i + 1).padStart(2, '0')}</span>
                      <Cover src={t.thumbnailUrl} className="size-11" />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-2">
                          <span className="truncate text-md font-medium text-text" title={t.title}>
                            {t.title}
                          </span>
                          {i === bossIndex ? <span className="shrink-0 rounded-full bg-danger/20 px-2 py-0.5 text-xs font-medium text-danger">{msg.quiz.bossTrack}</span> : null}
                        </span>
                        <span className="flex min-w-0 items-center gap-2 text-sm text-text-muted tabular-nums" title={facts.join(' / ')}>
                          <Separated parts={facts} />
                        </span>
                      </span>
                      <LikeButton
                        track={{
                          title: `${t.artist} - ${t.title}`,
                          url: t.url,
                          durationMs: t.durationMs,
                          thumbnailUrl: t.thumbnailUrl,
                        }}
                        size="sm"
                      />
                    </li>
                  )
                })}
              </ol>
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  )
}
