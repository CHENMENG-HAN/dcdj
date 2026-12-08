import { useCallback, useEffect, useRef, useState } from 'react'
import { CaretDownIcon, MicrophoneStageIcon, MusicNoteIcon, MusicNotesIcon, TranslateIcon } from '@phosphor-icons/react'
import { useReducedMotion } from 'motion/react'
import { Button as AriaButton, Link } from 'react-aria-components'
import type { LyricsSourceOption } from '@/api/client.ts'
import { msg } from '@/i18n/index.ts'
import { cn } from '@/lib/utils.ts'
import { Button, EmptyState, ErrorState, Menu, Skeleton, type MenuItemDef } from '@/ui/index.ts'
import { focusRing } from '@/ui/styles.ts'
import { activeLineIndex, FOLLOW_PAUSE_MS, type LyricLine } from './lyricsTiming.ts'
import type { LyricsSelection, LyricsState } from './useLyrics.ts'

/** How often the view advances its own clock between two position updates while playing. */
const LOCAL_TICK_MS = 100
/** Never project further than this past the last reported position (a stalled stream must not run away). */
const MAX_PROJECT_MS = 600

/**
 * The page re-renders about every 250 ms with the interpolated position; a line change could be that late.
 * While playing, this view adds the time since the last update from its own 100 ms timer, so only the lyrics
 * re-render in between, and the rest of the player is untouched.
 */
function useLivePosition(positionMs: number, playing: boolean): number {
  // The elapsed time counts only for the position it was measured against; a new position starts again from 0.
  const [tick, setTick] = useState({ at: positionMs, elapsed: 0 })
  useEffect(() => {
    if (!playing) return
    const start = performance.now()
    const id = setInterval(() => setTick({ at: positionMs, elapsed: performance.now() - start }), LOCAL_TICK_MS)
    return () => clearInterval(id)
  }, [positionMs, playing])
  const elapsed = tick.at === positionMs ? tick.elapsed : 0
  return playing ? positionMs + Math.min(elapsed, MAX_PROJECT_MS) : positionMs
}

export interface LyricsViewProps {
  state: LyricsState
  onRetry: () => void
  /** The lyrics are wrong ("歌詞不對"). */
  onReport: () => void
  onSelectSource?: (sel: LyricsSelection) => void
  positionMs: number
  paused: boolean
  /** The viewer may seek (same permission and DJ rules as the progress bar): lines are buttons. Otherwise plain text. */
  canSeek: boolean
  onSeek: (ms: number) => void
}

const sourceOptionId = (o: Pick<LyricsSourceOption, 'source' | 'lang'>) => (o.source === 'youtube' ? `youtube:${o.lang ?? ''}` : 'lrclib')

/** The lyrics tab's content: synced lines that follow the song, plain text, or an empty, loading or error state (docs/features/lyrics.md). */
export function LyricsView({ state, onRetry, onReport, onSelectSource, positionMs, paused, canSeek, onSeek }: LyricsViewProps) {
  if (state.kind === 'nothing') {
    return <EmptyState icon={<MusicNotesIcon />} title={msg.lyrics.nothingPlaying} className="flex-1 justify-center" />
  }
  if (state.kind === 'loading') {
    return (
      <div aria-busy="true" aria-label={msg.common.loading} className="flex flex-col gap-5 px-4 py-6">
        <Skeleton className="h-7 w-3/4" />
        <Skeleton className="h-7 w-1/2" />
        <Skeleton className="h-7 w-2/3" />
      </div>
    )
  }
  if (state.kind === 'error') {
    return <ErrorState title={msg.lyrics.errorTitle} description={msg.lyrics.errorDescription} onRetry={onRetry} className="flex-1 justify-center" />
  }

  const { lyrics } = state
  const body =
    lyrics.status === 'synced' && lyrics.lines && lyrics.lines.length > 0 ? (
      <SyncedLines lines={lyrics.lines} positionMs={positionMs} paused={paused} canSeek={canSeek} onSeek={onSeek} />
    ) : lyrics.status === 'plain' && lyrics.plain ? (
      <PlainLyrics text={lyrics.plain} />
    ) : lyrics.status === 'instrumental' ? (
      <EmptyState icon={<MusicNotesIcon />} title={msg.lyrics.instrumentalTitle} description={msg.lyrics.instrumentalDescription} className="flex-1 justify-center" />
    ) : (
      <EmptyState icon={<MicrophoneStageIcon />} title={msg.lyrics.noneTitle} description={msg.lyrics.noneDescription} className="flex-1 justify-center" />
    )
  // Only a song with lyrics (or an "instrumental" verdict that may be wrong) has something to report.
  const showFooter = lyrics.status !== 'none'
  const isYoutube = lyrics.source === 'youtube'
  const activeOption = isYoutube ? lyrics.available?.find((o) => o.source === 'youtube' && o.lang === lyrics.lang) : undefined
  const youtubeLangLabel = activeOption?.label ?? lyrics.lang
  const matched = !isYoutube && lyrics.match ? msg.lyrics.matched(lyrics.match.artistName, lyrics.match.trackName) : null

  const available = lyrics.available ?? []
  const showSwitcher = available.length >= 2 && onSelectSource !== undefined
  const currentId = isYoutube ? sourceOptionId({ source: 'youtube', lang: lyrics.lang }) : lyrics.source === 'lrclib' ? 'lrclib' : undefined
  const currentLabel = isYoutube ? (youtubeLangLabel ?? msg.lyrics.youtubeSourceName) : lyrics.source === 'lrclib' ? msg.lyrics.sourceName : msg.lyrics.sourceLabel
  const switchItems: MenuItemDef[] = available.map((o) => ({
    id: sourceOptionId(o),
    label: o.source === 'lrclib' ? msg.lyrics.sourceName : o.label,
    hint: o.source === 'youtube' ? msg.lyrics.youtubeShort : undefined,
    onAction: () => onSelectSource?.(o.source === 'youtube' ? { source: 'youtube', lang: o.lang } : { source: 'lrclib' }),
  }))

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {showSwitcher ? (
        <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-border px-4">
          <span className="text-xs text-text-muted">{msg.lyrics.sourceLabel}</span>
          <Menu
            aria-label={msg.lyrics.sourceMenu}
            placement="bottom end"
            selectedId={currentId}
            items={switchItems}
            trigger={
              <Button variant="ghost" size="sm" aria-label={msg.lyrics.switchSource(currentLabel)} className="gap-1.5 text-xs">
                <TranslateIcon aria-hidden className="size-3.5" />
                <span className="max-w-36 truncate">{currentLabel}</span>
                <CaretDownIcon aria-hidden className="size-3" />
              </Button>
            }
          />
        </div>
      ) : null}
      {body}
      {showFooter ? (
        <div className="flex h-11 shrink-0 items-center gap-2 border-t border-border pr-2 pl-4 text-xs text-text-muted">
          {isYoutube ? (
            <p className="min-w-0 truncate" title={youtubeLangLabel}>
              {msg.lyrics.source}
              <span className="text-text">{msg.lyrics.youtubeSourceName}</span>
              {youtubeLangLabel ? ` · ${youtubeLangLabel}` : null}
            </p>
          ) : (
            <p className="min-w-0 truncate" title={matched ?? undefined}>
              {msg.lyrics.source}
              <Link
                href="https://lrclib.net"
                target="_blank"
                rel="noopener noreferrer"
                className={cn('rounded-xs underline underline-offset-2 data-hovered:text-text', focusRing)}
              >
                {msg.lyrics.sourceName}
              </Link>
              {matched ? ` ${matched}` : null}
            </p>
          )}
          <Button variant="ghost" size="sm" className="ml-auto shrink-0" onPress={onReport}>
            {msg.lyrics.wrong}
          </Button>
        </div>
      ) : null}
    </div>
  )
}

function PlainLyrics({ text }: { text: string }) {
  const paragraphs = text.split(/\n\s*\n/).filter((p) => p.trim() !== '')
  return (
    <div className="scrollbar-none min-h-0 flex-1 overflow-y-auto px-4 py-2">
      <p className="mb-4 text-xs text-text-muted">{msg.lyrics.unsynced}</p>
      <div className="flex flex-col gap-4">
        {paragraphs.map((p, i) => (
          <p key={i} className="text-md whitespace-pre-line text-text">
            {p.trim()}
          </p>
        ))}
      </div>
    </div>
  )
}

/** Keys that scroll the lyrics box. */
const SCROLL_KEYS: ReadonlySet<string> = new Set(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'])

function SyncedLines({ lines, positionMs, paused, canSeek, onSeek }: { lines: readonly LyricLine[]; positionMs: number; paused: boolean; canSeek: boolean; onSeek: (ms: number) => void }) {
  const reduced = useReducedMotion()
  const live = useLivePosition(positionMs, !paused)
  const active = activeLineIndex(lines, live)

  const boxRef = useRef<HTMLDivElement>(null)
  const activeRef = useRef<HTMLLIElement>(null)
  const firstScroll = useRef(true)
  // The viewer scrolled by hand: stop following until this runs out.
  const [manual, setManual] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  const pauseFollow = useCallback(() => {
    setManual(true)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setManual(false), FOLLOW_PAUSE_MS)
  }, [])
  const resumeFollow = () => {
    clearTimeout(timer.current)
    setManual(false)
  }

  // The viewer's own scrolling (wheel, touch, keys) pauses auto-follow. Native listeners: programmatic scrolls fire none of these.
  useEffect(() => {
    const box = boxRef.current
    if (!box) return
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return
      // Only keys that scroll the box count: Tab, Shift, Shift+L and the like move nothing. Space scrolls only when it is
      // not pressing a line's button (that is a seek, which should be followed); Enter never scrolls.
      if (SCROLL_KEYS.has(e.key) || (e.key === ' ' && !(e.target as Element | null)?.closest('button'))) pauseFollow()
    }
    box.addEventListener('wheel', pauseFollow, { passive: true })
    box.addEventListener('touchmove', pauseFollow, { passive: true })
    box.addEventListener('keydown', onKey)
    return () => {
      box.removeEventListener('wheel', pauseFollow)
      box.removeEventListener('touchmove', pauseFollow)
      box.removeEventListener('keydown', onKey)
    }
  }, [pauseFollow])

  // Keep the active line about a third of the way down. The first scroll (opening the tab mid-song) is instant.
  useEffect(() => {
    if (manual) return
    const box = boxRef.current
    const el = activeRef.current
    if (!box || !el || typeof box.scrollTo !== 'function') return
    const top = el.offsetTop + el.offsetHeight / 2 - box.clientHeight / 3
    box.scrollTo({ top: Math.max(0, top), behavior: firstScroll.current || reduced ? 'auto' : 'smooth' })
    firstScroll.current = false
  }, [active, manual, reduced])

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={boxRef}
        className="scrollbar-none min-h-0 flex-1 overflow-y-auto px-4"
      >
        {/* role="list" is explicit on purpose: list-style: none makes Safari drop the list semantics. */}
        {/* oxlint-disable-next-line jsx-a11y/no-redundant-roles */}
        <ol role="list" aria-label={msg.lyrics.list} className="relative flex list-none flex-col gap-1 pt-6 pb-[60%]">
          {lines.map((line, i) => {
            const isActive = i === active
            const tone = isActive ? 'text-text' : i < active ? 'text-text-muted opacity-50' : 'text-text-muted'
            const cls = cn(
              'block w-full rounded-md px-2 py-1 text-left text-xl font-bold transition-[color,opacity] duration-(--dur-base) motion-reduce:transition-none',
              tone,
            )
            // An empty line (an instrumental break) shows a note icon as tall as the text, labelled for screen readers: the "♪" glyph comes from a fallback font and looks off.
            const text = line.text.trim() === '' ? <MusicNoteIcon weight="bold" role="img" aria-label={msg.lyrics.interlude} className="inline-block h-[1em] w-[1em] align-[-0.125em]" /> : line.text
            return (
              <li key={i} ref={isActive ? activeRef : undefined} aria-current={isActive ? 'true' : undefined}>
                {canSeek ? (
                  <AriaButton
                    className={cn(cls, 'cursor-pointer data-hovered:text-text', focusRing)}
                    onPress={() => onSeek(line.timeMs)}
                  >
                    {text}
                  </AriaButton>
                ) : (
                  <span className={cls}>{text}</span>
                )}
              </li>
            )
          })}
        </ol>
      </div>
      {manual && active >= 0 ? (
        <div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center">
          <Button size="sm" className="pointer-events-auto border-border-strong bg-surface-1/70 backdrop-blur" onPress={resumeFollow}>
            {msg.lyrics.backToCurrent}
          </Button>
        </div>
      ) : null}
    </div>
  )
}
