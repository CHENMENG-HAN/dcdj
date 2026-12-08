import { useState, type KeyboardEvent, type ReactNode } from 'react'
import { DotsThreeIcon, PlayIcon, PlusIcon, QueueIcon, TrophyIcon, WarningIcon } from '@phosphor-icons/react'
import { ToggleButton, ToggleButtonGroup } from 'react-aria-components'
import type { ChartRequestersView, ChartsView, ChartTracksView, Placement, PlayResult } from '@/api/client.ts'
import { useAddToPlaylist } from '@/hooks/useAddToPlaylist.tsx'
import { LikeButton } from '@/hooks/LikeButton.tsx'
import { useRemote } from '@/hooks/useRemote.ts'
import { msg } from '@/i18n/index.ts'
import { addedMessage } from '@/lib/addedMessage.ts'
import { playlistMeta } from '@/lib/playlistMeta.ts'
import { toTrackInput } from '@/lib/trackInput.ts'
import { cn } from '@/lib/utils.ts'
import type { ChartKind, ChartRange, ChartTrack, QuizLeader } from '@/types.ts'
import { Button, EmptyState, ErrorState, Menu, Requester, Skeleton, toast, TrackList, TrackRow } from '@/ui/index.ts'
import { focusRing } from '@/ui/styles.ts'
import { QuizLeaderboard } from './QuizLeaderboard.tsx'

const SKELETON_ROWS = 8

export interface ChartsPageProps {
  /** One ranking (the session's `charts` action). A 404 means the requester ranking is switched off for this server. */
  load: <K extends ChartKind>(kind: K, range: ChartRange, signal?: AbortSignal) => Promise<ChartsView<K>>
  /** Adds a ranked song again by its url; resolves undefined when it failed (already toasted). */
  play: (url: string, placement?: Placement) => Promise<PlayResult | undefined>
  /** The signed-in viewer: their row in the requester ranking is highlighted. */
  viewerId: string
  /** Why adding is off (permission, connection), or null. Reading the rankings always works. */
  blockedReason: string | null
  /** DJ mode is on and the viewer is not a DJ: adding at the end still works, play next and play now do not. */
  djLocked?: boolean
  /** Changes when a new track starts (its id): the ranking refreshes quietly. */
  refreshKey: string | null
  /** The quiz ranking (all time); omitted hides its tab. */
  loadQuiz?: (signal: AbortSignal) => Promise<{ items: QuizLeader[] }>
}

const rowsOf = (container: HTMLElement | null) => (container ? Array.from(container.querySelectorAll<HTMLElement>('[role="row"][data-key]')) : [])

/** Adding to the queue needs control of the player (the items go off without it); "Add to playlist" does not, so the button stays. */
function RowMenu({ item, disabled, djLocked, onAdd }: { item: ChartTrack; disabled: boolean; djLocked: boolean; onAdd: (placement: Placement) => void }) {
  const playlists = useAddToPlaylist()
  return (
    <>
      <Menu
        aria-label={msg.history.rowMenu(item.title)}
        placement="bottom end"
        onOpenChange={playlists.onMenuOpen}
        items={[
          { id: 'end', label: msg.history.addToQueue, icon: <PlusIcon aria-hidden />, isDisabled: disabled, onAction: () => onAdd('end') },
          { id: 'next', label: msg.history.playNext, icon: <QueueIcon aria-hidden />, shortcut: 'Alt+↵', isDisabled: disabled || djLocked, onAction: () => onAdd('next') },
          { id: 'now', label: msg.history.playNow, icon: <PlayIcon aria-hidden />, shortcut: 'Alt+Shift+↵', isDisabled: disabled || djLocked, onAction: () => onAdd('now') },
          playlists.item([toTrackInput(item)], { separatorBefore: true }),
        ]}
        trigger={
          <Button
            iconOnly
            size="sm"
            variant="ghost"
            aria-label={msg.history.rowMenu(item.title)}
            className={cn(
              'opacity-0 group-data-hovered:opacity-100 group-data-focus-visible:opacity-100 group-focus-within:opacity-100',
              'aria-expanded:opacity-100 data-focus-visible:opacity-100 pointer-coarse:opacity-100',
            )}
          >
            <DotsThreeIcon aria-hidden weight="bold" />
          </Button>
        }
      />
      {playlists.dialog}
    </>
  )
}

const segment = cn(
  'flex h-7 items-center rounded-sm px-3 text-sm text-text-muted transition-colors',
  'data-hovered:text-text data-selected:bg-surface-3 data-selected:text-text',
  focusRing,
)

/** A radio group of segments, like the history page's scope switch. */
function Segments<K extends string>({ label, value, options, onChange }: { label: string; value: K; options: readonly { id: K; label: string }[]; onChange: (id: K) => void }) {
  return (
    <ToggleButtonGroup
      aria-label={label}
      selectionMode="single"
      disallowEmptySelection
      selectedKeys={[value]}
      onSelectionChange={(keys) => {
        const next = options.find((o) => o.id === [...keys][0])
        if (next) onChange(next.id)
      }}
      className="flex gap-0.5 rounded-md border border-border bg-surface-1 p-0.5"
    >
      {options.map((o) => (
        <ToggleButton key={o.id} id={o.id} className={segment}>
          {o.label}
        </ToggleButton>
      ))}
    </ToggleButtonGroup>
  )
}

/** The rank number: tabular so the column lines up; the first three places are bold and full-strength, nothing else (no medals, no colours). */
function Rank({ rank }: { rank: number }) {
  return (
    <span className={cn('w-7 shrink-0 text-center text-md tabular-nums', rank <= 3 ? 'font-semibold text-text' : 'text-text-subtle')}>
      {rank}
    </span>
  )
}

function ListSkeleton() {
  return (
    <div aria-busy="true" aria-label={msg.common.loading} className="flex flex-col gap-0.5">
      {Array.from({ length: SKELETON_ROWS }, (_, i) => (
        <div key={i} className="flex h-14 items-center gap-3 px-2">
          <Skeleton className="h-4 w-7" />
          <Skeleton className="size-10" />
          <div className="flex flex-1 flex-col gap-1.5">
            <Skeleton className="h-3.5 w-3/5" />
          </div>
          <Skeleton className="h-3 w-10" />
        </div>
      ))}
    </div>
  )
}

/**
 * The server's rankings (docs/features/charts-and-history.md): the most played songs and the most active requesters, for this week,
 * this month or all time. A song can be added to the queue again (same rules as the history page); the requester
 * ranking is read-only, with the viewer's own row tinted. The kind and range live in component state only.
 */
export function ChartsPage({ load, play, viewerId, blockedReason, djLocked = false, refreshKey, loadQuiz }: ChartsPageProps) {
  const [wantedKind, setKind] = useState<ChartKind | 'quiz'>('tracks')
  const [range, setRange] = useState<ChartRange>('week')
  // Whether the server shows the requester ranking: the song ranking says so with every answer; a 404 on the requester
  // ranking says it was switched off since. Until we hear otherwise it is on.
  const [requestersOn, setRequestersOn] = useState(true)
  const kind: ChartKind = requestersOn && wantedKind === 'requesters' ? 'requesters' : 'tracks'
  const quizTab = wantedKind === 'quiz' && loadQuiz !== undefined

  const remote = useRemote<ChartTracksView | ChartRequestersView>((signal) => load(kind, range, signal), `${kind}:${range}`, refreshKey)
  const heard = kind === 'tracks' ? (remote.data as ChartTracksView | undefined)?.requestersEnabled : remote.status === 'not-found' ? false : undefined
  if (heard !== undefined && heard !== requestersOn) setRequestersOn(heard)
  if (heard === false && wantedKind === 'requesters') setKind('tracks')

  const [pending, setPending] = useState<ReadonlySet<string>>(new Set())
  const [list, setList] = useState<HTMLDivElement | null>(null)
  const blocked = blockedReason !== null

  async function add(item: ChartTrack, placement: Placement = 'end') {
    if (blocked || pending.has(item.url)) return
    if (djLocked && placement !== 'end') return
    setPending((p) => new Set(p).add(item.url))
    try {
      const result = await play(item.url, placement)
      if (result) toast.success(addedMessage(result, placement))
    } finally {
      setPending((p) => {
        const next = new Set(p)
        next.delete(item.url)
        return next
      })
    }
  }

  const items = remote.data?.items ?? []
  // Alt+Enter and Alt+Shift+Enter are placements, taken in the capture phase so the list does not also treat them as a
  // plain Enter. Only on the row itself, not on its menu button.
  function onKeyDownCapture(e: KeyboardEvent<HTMLElement>) {
    if (e.key !== 'Enter' || !e.altKey || e.ctrlKey || e.metaKey || e.nativeEvent.isComposing) return
    if (!(e.target instanceof Element) || e.target.getAttribute('role') !== 'row') return
    e.preventDefault()
    e.stopPropagation()
    const item = (items as ChartTrack[])[rowsOf(list).indexOf(e.target as HTMLElement)]
    if (item) void add(item, e.shiftKey ? 'now' : 'next')
  }

  let body: ReactNode
  if (quizTab) {
    body = <QuizLeaderboard load={loadQuiz} viewerId={viewerId} />
  } else if (remote.status === 'loading' || remote.status === 'not-found') {
    // A "not-found" is the requester ranking being switched off: the page is already moving to the song ranking.
    body = <ListSkeleton />
  } else if (remote.status === 'error') {
    body = <ErrorState title={msg.charts.loadFailed} description={remote.error} onRetry={remote.reload} />
  } else if (items.length === 0) {
    body = <EmptyState icon={<TrophyIcon />} title={msg.charts.emptyTitle} description={msg.charts.emptyDescription} />
  } else if (kind === 'tracks') {
    body = (
      <div ref={setList} role="presentation" onKeyDownCapture={onKeyDownCapture}>
        <TrackList aria-label={msg.charts.tracksLabel}>
          {(items as ChartTrack[]).map((item) => (
            <TrackRow
              key={item.url}
              id={item.url}
              leading={<Rank rank={item.rank} />}
              title={item.title}
              cover={item.thumbnailUrl}
              durationMs={item.durationMs}
              meta={<span className="w-16 shrink-0 text-right text-sm text-text-muted tabular-nums max-md:w-14">{msg.charts.plays(item.plays)}</span>}
              isPending={pending.has(item.url)}
              onAction={blocked ? undefined : () => void add(item)}
              trailing={
                <>
                  <LikeButton track={toTrackInput(item)} reveal />
                  <RowMenu item={item} disabled={blocked} djLocked={djLocked} onAdd={(placement) => void add(item, placement)} />
                </>
              }
            />
          ))}
        </TrackList>
      </div>
    )
  } else {
    body = (
      <ol aria-label={msg.charts.requestersLabel} className="flex flex-col gap-0.5">
        {(items as ChartRequestersView['items']).map((item) => {
          const mine = item.user.id === viewerId
          return (
            <li key={item.user.id} aria-current={mine || undefined} className={cn('flex h-14 items-center gap-3 rounded-md px-2', mine && 'bg-surface-2')}>
              <Rank rank={item.rank} />
              <Requester member={item.user} className="flex-1 text-md text-text" />
              {mine ? <span className="shrink-0 rounded-sm bg-accent-soft px-1.5 py-0.5 text-xs text-accent-text">{msg.charts.you}</span> : null}
              <span className="shrink-0 text-sm text-text-muted tabular-nums">{playlistMeta(item.plays, item.listenedMs)}</span>
            </li>
          )
        })}
      </ol>
    )
  }

  return (
    <div className="flex max-w-4xl flex-col gap-4 pb-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          {requestersOn || loadQuiz ? (
            <Segments<ChartKind | 'quiz'>
              label={msg.charts.kindLabel}
              value={quizTab ? 'quiz' : kind}
              onChange={setKind}
              options={[
                { id: 'tracks', label: msg.charts.tracks },
                ...(requestersOn ? [{ id: 'requesters' as const, label: msg.charts.requesters }] : []),
                ...(loadQuiz ? [{ id: 'quiz' as const, label: msg.quiz.leaderboard }] : []),
              ]}
            />
          ) : null}
          {quizTab ? null : (
            <Segments
              label={msg.charts.rangeLabel}
              value={range}
              onChange={setRange}
              options={[
                { id: 'week', label: msg.charts.week },
                { id: 'month', label: msg.charts.month },
                { id: 'all', label: msg.charts.all },
              ]}
            />
          )}
        </div>
        {blocked && kind === 'tracks' && !quizTab ? (
          <p className="flex min-w-0 items-center gap-2 text-sm text-text">
            <WarningIcon aria-hidden className="size-4 shrink-0 text-warning" />
            <span className="truncate">{blockedReason}</span>
          </p>
        ) : null}
      </div>
      {body}
    </div>
  )
}
