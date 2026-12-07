import { useCallback } from 'react'
import { GameControllerIcon } from '@phosphor-icons/react'
import { useRemote } from '@/hooks/useRemote.ts'
import { msg } from '@/i18n/index.ts'
import { cn } from '@/lib/utils.ts'
import type { QuizLeader } from '@/types.ts'
import { EmptyState, ErrorState, Requester, Skeleton } from '@/ui/index.ts'

export interface QuizLeaderboardProps {
  load: (signal: AbortSignal) => Promise<{ items: QuizLeader[] }>
  viewerId: string
}

const cell = 'px-2 py-2 text-right text-sm whitespace-nowrap text-text-muted tabular-nums'

/** The server's all-time quiz ranking (docs/features/quiz.md): points first, then wins. The viewer's row is tinted. */
export function QuizLeaderboard({ load, viewerId }: QuizLeaderboardProps) {
  const fetchItems = useCallback((signal: AbortSignal) => load(signal).then((r) => r.items), [load])
  const remote = useRemote(fetchItems, 'quiz-leaderboard')
  if (remote.status === 'loading' || remote.status === 'not-found') {
    return (
      <div aria-busy="true" aria-label={msg.common.loading} className="flex flex-col gap-2">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-12" />
        ))}
      </div>
    )
  }
  if (remote.status === 'error') return <ErrorState title={msg.quiz.leaderboardFailed} description={remote.error} onRetry={remote.reload} />
  const items = remote.data ?? []
  if (items.length === 0) return <EmptyState icon={<GameControllerIcon />} title={msg.quiz.leaderboardEmpty} description={msg.quiz.leaderboardEmptyHint} />
  return (
    <table aria-label={msg.quiz.leaderboardLabel} className="w-full border-collapse">
      <thead>
        <tr className="border-b border-border text-xs text-text-subtle">
          <th scope="col" className="w-10 px-2 py-2 text-center font-medium">
            #
          </th>
          <th scope="col" className="w-full px-2 py-2 text-left font-medium">
            {msg.quiz.players}
          </th>
          <th scope="col" className="px-2 py-2 text-right font-medium max-md:hidden">
            {msg.quiz.games}
          </th>
          <th scope="col" className="px-2 py-2 text-right font-medium">
            {msg.quiz.wins}
          </th>
          <th scope="col" className="px-2 py-2 text-right font-medium max-md:hidden">
            {msg.quiz.accuracy}
          </th>
          <th scope="col" className="px-2 py-2 text-right font-medium max-lg:hidden">
            {msg.quiz.avgTime}
          </th>
          <th scope="col" className="px-2 py-2 text-right font-medium max-lg:hidden">
            {msg.quiz.bestStreak}
          </th>
          <th scope="col" className="px-2 py-2 text-right font-medium">
            {msg.quiz.totalPoints}
          </th>
        </tr>
      </thead>
      <tbody>
        {items.map((item) => {
          const mine = item.user.id === viewerId
          return (
            <tr key={item.user.id} aria-current={mine || undefined} className={cn('border-b border-border', mine && 'bg-surface-2')}>
              <td className={cn('px-2 py-2 text-center text-md tabular-nums', item.rank <= 3 ? 'font-semibold text-text' : 'text-text-subtle')}>{item.rank}</td>
              {/* w-full + max-w-0: the name takes the room left and truncates instead of pushing the numbers out. */}
              <td className="w-full max-w-0 px-2 py-2">
                <Requester member={item.user} />
              </td>
              <td className={cn(cell, 'max-md:hidden')}>{item.games}</td>
              <td className={cell}>{item.wins}</td>
              <td className={cn(cell, 'max-md:hidden')}>{item.rounds > 0 ? `${Math.round((item.correct / item.rounds) * 100)}%` : '–'}</td>
              <td className={cn(cell, 'max-lg:hidden')}>{item.avgCorrectMs === null ? '–' : `${(item.avgCorrectMs / 1000).toFixed(1)} s`}</td>
              <td className={cn(cell, 'max-lg:hidden')}>{item.bestStreak}</td>
              <td className="px-2 py-2 text-right text-md font-medium text-text tabular-nums">{item.points}</td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}
