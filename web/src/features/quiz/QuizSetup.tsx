import { useState, type ComponentType, type ReactNode } from 'react'
import { ChartBarIcon, CheckCircleIcon, InfoIcon, LinkIcon, QueueIcon, RadioIcon, WarningCircleIcon } from '@phosphor-icons/react'
import type { QuizSourceInput } from '@/api/client.ts'
import { usePlaylists } from '@/hooks/usePlaylists.ts'
import { useRadioStations } from '@/hooks/useRadioStations.ts'
import { useSharedPlaylists } from '@/hooks/useShared.ts'
import { msg } from '@/i18n/index.ts'
import { stationGradient, stationName } from '@/lib/radio.ts'
import { detectUrl } from '@/lib/urlDetect.ts'
import { cn } from '@/lib/utils.ts'
import type { QuizMode, QuizQuestionType, QuizSettings } from '@/types.ts'
import { Button, DisabledReason, RadioCardGroup, RadioCardOption, SegmentedControl, Select, StationIcon, TextField } from '@/ui/index.ts'
import { Separated } from './Separated.tsx'
import { GLASS_CARD } from './theater.ts'

/** The pools the setup offers (the API's `dj` source is not part of the theater). */
type SourceKind = 'server' | 'radio' | 'playlist' | 'url'

const SOURCES: readonly SourceKind[] = ['server', 'radio', 'playlist', 'url']
const ROUNDS = [5, 10, 15, 20] as const
const SECONDS = [10, 15, 20, 30] as const
const QUESTION_TYPES: readonly QuizQuestionType[] = ['song', 'artist']
const MODES: readonly QuizMode[] = ['mixed', 'intro', 'chorus']

const SOURCE_ICONS: Record<SourceKind, ComponentType<{ className?: string; 'aria-hidden'?: boolean }>> = {
  server: ChartBarIcon,
  radio: RadioIcon,
  playlist: QueueIcon,
  url: LinkIcon,
}

export interface QuizSetupProps {
  guildId: string
  viewerId: string
  /** Why the viewer cannot open a game (not in voice, offline, or a non-DJ while something plays); null when they can. */
  blockedReason: string | null
  onCreate: (source: QuizSourceInput, settings: QuizSettings) => Promise<unknown>
}

type Platform = 'youtube' | 'spotify' | 'soundcloud'

function platformOf(url: string): Platform | null {
  if (/^spotify:/i.test(url)) return 'spotify'
  try {
    const host = new URL(url).hostname.toLowerCase()
    if (host === 'youtu.be' || host.endsWith('youtube.com')) return 'youtube'
    if (host.endsWith('spotify.com')) return 'spotify'
    if (host.endsWith('soundcloud.com')) return 'soundcloud'
  } catch {
    // Not a URL: no platform.
  }
  return null
}

type UrlStatus = {
  ok: boolean
  tone: 'success' | 'warning' | 'danger' | 'muted'
  text: string
  platform: Platform | null
}

/** What the pasted link is, for the status line and whether a game can open from it (null while empty). */
function urlStatus(input: string): UrlStatus | null {
  if (!input.trim()) return null
  const found = detectUrl(input)
  if (!found)
    return {
      ok: false,
      tone: 'danger',
      text: msg.quiz.urlStatus.invalid,
      platform: null,
    }
  const platform = platformOf(found.url)
  if (found.kind === 'video' || found.kind === 'spotifyTrack')
    return {
      ok: false,
      tone: 'warning',
      text: msg.quiz.urlStatus.single,
      platform,
    }
  if (platform && (found.kind !== 'other' || platform === 'soundcloud'))
    return {
      ok: true,
      tone: 'success',
      text: msg.quiz.urlStatus.list(msg.quiz.urlPlatforms[platform]),
      platform,
    }
  return { ok: true, tone: 'muted', text: msg.quiz.urlStatus.other, platform }
}

const STATUS_STYLE = {
  success: 'text-success',
  warning: 'text-warning',
  danger: 'text-danger',
  muted: 'text-text-muted',
} as const
const STATUS_ICON = {
  success: CheckCircleIcon,
  warning: WarningCircleIcon,
  danger: WarningCircleIcon,
  muted: InfoIcon,
} as const

/** The external-link pool: one big link box and a live line saying what the link is. */
function UrlSource({ url, onChange }: { url: string; onChange: (url: string) => void }) {
  const status = urlStatus(url)
  const StatusIcon = status ? STATUS_ICON[status.tone] : null
  return (
    <div className="flex flex-col gap-3">
      <TextField
        label={msg.quiz.url}
        value={url}
        onChange={onChange}
        size="lg"
        icon={<LinkIcon className="size-4" />}
        placeholder={msg.quiz.urlPlaceholder}
        isInvalid={status !== null && !status.ok}
      />
      <p role="status" className={cn('flex min-h-5 items-center gap-1.5 text-sm', status ? STATUS_STYLE[status.tone] : null)}>
        {status && StatusIcon ? (
          <>
            <StatusIcon aria-hidden weight="fill" className="size-4 shrink-0" />
            {status.text}
          </>
        ) : null}
      </p>
    </div>
  )
}

function Rule({ id, label, children }: { id: string; label: string; children: (labelledBy: string) => ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      <span id={id} className="text-xs text-text-muted">
        {label}
      </span>
      {children(id)}
    </div>
  )
}

/** The theater's opening menu (DESIGN.md "Music quiz"): pick a song pool on the left, the rules and "open lobby" on the right. */
export function QuizSetup({ guildId, viewerId, blockedReason, onCreate }: QuizSetupProps) {
  const [kind, setKind] = useState<SourceKind>('server')
  const [stationId, setStationId] = useState('')
  const [playlistId, setPlaylistId] = useState(`fav:${viewerId}`)
  const [url, setUrl] = useState('')
  const [rounds, setRounds] = useState<QuizSettings['rounds']>(10)
  const [seconds, setSeconds] = useState<QuizSettings['answerSeconds']>(15)
  const [questionType, setQuestionType] = useState<QuizQuestionType>('song')
  const [mode, setMode] = useState<QuizMode>('mixed')
  const [pending, setPending] = useState(false)

  const stations = useRadioStations().filter((s) => s.available)
  const own = usePlaylists()
  const shared = useSharedPlaylists(guildId)
  const playlistOptions = [
    { id: `fav:${viewerId}`, label: msg.quiz.favorites },
    ...(own.data?.playlists ?? []).filter((p) => p.trackCount > 0).map((p) => ({ id: p.id, label: p.name })),
    ...(shared.data ?? [])
      .filter((p) => !p.mine && p.trackCount > 0)
      .map((p) => ({
        id: p.id,
        label: msg.quiz.sharedBy(p.kind === 'favorites' ? msg.quiz.favorites : p.name, p.owner.name),
      })),
  ]
  const station = stationId || stations[0]?.id || ''
  const selectedStation = stations.find((s) => s.id === station)
  const selectedPlaylist = playlistOptions.find((p) => p.id === playlistId)

  const source: QuizSourceInput | null =
    kind === 'server'
      ? { source: 'server' }
      : kind === 'radio'
        ? station
          ? { source: 'radio', stationId: station }
          : null
        : kind === 'playlist'
          ? { source: 'playlist', playlistId }
          : urlStatus(url)?.ok
            ? { source: 'url', url: url.trim() }
            : null

  const summarySource =
    kind === 'radio' && selectedStation ? stationName(selectedStation) : kind === 'playlist' && selectedPlaylist ? selectedPlaylist.label : msg.quiz.sources[kind]
  const summary = msg.quiz.summary(summarySource, rounds, seconds, msg.quiz.questionTypes[questionType], msg.quiz.modes[mode])

  const create = async () => {
    if (!source) return
    setPending(true)
    try {
      await onCreate(source, {
        rounds,
        answerSeconds: seconds,
        mode,
        questionType,
      })
    } finally {
      setPending(false)
    }
  }

  return (
    <section aria-labelledby="quiz-setup" className="flex w-full max-w-260 flex-col gap-4">
      <h2 id="quiz-setup" className="text-2xl font-semibold text-text">
        {msg.quiz.setupTitle}
      </h2>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-5">
        {/* Song pool */}
        <div className={cn('flex flex-col gap-4 p-5 lg:col-span-3', GLASS_CARD)}>
          <span id="quiz-source" className="text-md font-medium text-text">
            {msg.quiz.source}
          </span>
          <RadioCardGroup aria-labelledby="quiz-source" value={kind} onChange={(v) => setKind(v as SourceKind)} className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
            {SOURCES.map((id) => {
              const Icon = SOURCE_ICONS[id]
              return (
                <RadioCardOption key={id} value={id} variant="glass" aria-label={msg.quiz.sources[id]}>
                  <span
                    aria-hidden
                    className={cn(
                      'flex size-9 shrink-0 items-center justify-center rounded-sm transition-colors',
                      kind === id ? 'bg-accent text-on-accent' : 'bg-surface-3 text-text-muted',
                    )}
                  >
                    <Icon className="size-5" />
                  </span>
                  <span className="min-w-0 flex-1 truncate text-md font-medium text-text">{msg.quiz.sources[id]}</span>
                </RadioCardOption>
              )
            })}
          </RadioCardGroup>

          {/* The chosen pool's details (the server pool needs none). */}
          <div>
            {kind === 'radio' ? (
              <RadioCardGroup aria-label={msg.quiz.station} value={station} onChange={setStationId} className="grid grid-cols-3 gap-2.5 max-sm:grid-cols-2">
                {stations.map((s) => {
                  const name = stationName(s)
                  return (
                    <RadioCardOption key={s.id} value={s.id} variant="compact" aria-label={name}>
                      <span
                        aria-hidden
                        className="flex size-8 shrink-0 items-center justify-center rounded-sm text-on-accent"
                        ref={(el) => el?.style.setProperty('background-image', stationGradient(s))}
                      >
                        <StationIcon name={s.icon} className="size-4" />
                      </span>
                      <span className="min-w-0 truncate text-sm font-medium text-text" title={name}>
                        {name}
                      </span>
                    </RadioCardOption>
                  )
                })}
              </RadioCardGroup>
            ) : null}
            {kind === 'playlist' ? <Select aria-label={msg.quiz.playlist} options={playlistOptions} value={playlistId} onChange={setPlaylistId} className="max-w-sm" /> : null}
            {kind === 'url' ? <UrlSource url={url} onChange={setUrl} /> : null}
          </div>
        </div>

        {/* Rules and the launch button */}
        <div className={cn('flex flex-col justify-between gap-5 p-5 lg:col-span-2', GLASS_CARD)}>
          <div className="flex flex-col gap-4">
            <h3 className="text-md font-medium text-text">{msg.quiz.rules}</h3>
            <Rule id="quiz-rounds" label={msg.quiz.rounds}>
              {(by) => (
                <SegmentedControl
                  aria-labelledby={by}
                  options={ROUNDS.map((n) => ({
                    id: String(n),
                    label: msg.quiz.roundsOption(n),
                  }))}
                  value={String(rounds)}
                  onChange={(id) => setRounds(Number(id) as QuizSettings['rounds'])}
                />
              )}
            </Rule>
            <Rule id="quiz-seconds" label={msg.quiz.seconds}>
              {(by) => (
                <SegmentedControl
                  aria-labelledby={by}
                  options={SECONDS.map((n) => ({
                    id: String(n),
                    label: msg.quiz.secondsOption(n),
                  }))}
                  value={String(seconds)}
                  onChange={(id) => setSeconds(Number(id) as QuizSettings['answerSeconds'])}
                />
              )}
            </Rule>
            <Rule id="quiz-question-type" label={msg.quiz.questionType}>
              {(by) => (
                <SegmentedControl
                  aria-labelledby={by}
                  options={QUESTION_TYPES.map((id) => ({
                    id,
                    label: msg.quiz.questionTypes[id],
                  }))}
                  value={questionType}
                  onChange={(id) => setQuestionType(id as QuizQuestionType)}
                />
              )}
            </Rule>
            <Rule id="quiz-mode" label={msg.quiz.mode}>
              {(by) => (
                <SegmentedControl
                  aria-labelledby={by}
                  options={MODES.map((id) => ({
                    id,
                    label: msg.quiz.modes[id],
                  }))}
                  value={mode}
                  onChange={(id) => setMode(id as QuizMode)}
                />
              )}
            </Rule>
          </div>

          <div className="flex flex-col gap-3 border-t border-border pt-4">
            <p className="flex min-w-0 items-center gap-2.5 text-sm text-text-muted tabular-nums" title={summary.join(' / ')}>
              <Separated parts={summary} />
            </p>
            <DisabledReason reason={blockedReason} className="w-full">
              <Button variant="hero" size="xl" className="w-full" isDisabled={blockedReason !== null || source === null} isPending={pending} onPress={() => void create()}>
                {msg.quiz.create}
              </Button>
            </DisabledReason>
          </div>
        </div>
      </div>
    </section>
  )
}
