import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { CaretDownIcon, CaretLeftIcon, SidebarSimpleIcon, SpeakerHighIcon } from '@phosphor-icons/react'
import { AnimatePresence, motion, useReducedMotion, useReducedMotionConfig } from 'motion/react'
import { Dialog, Modal, ModalOverlay } from 'react-aria-components'
import { useColorScheme } from '@/hooks/useColorScheme.ts'
import { useCoverPalette } from '@/hooks/useCoverPalette.ts'
import { LikeButton } from '@/hooks/LikeButton.tsx'
import { useFx } from '@/hooks/useFx.ts'
import { usePulsingActor } from '@/hooks/usePulsingActor.ts'
import { useRadioStations } from '@/hooks/useRadioStations.ts'
import { msg } from '@/i18n/index.ts'
import { stationPalette } from '@/lib/radio.ts'
import { isRadio, requesterLineEmpty } from '@/lib/requester.ts'
import { formatRoomActivity } from '@/lib/roomActivity.ts'
import { isTypingEvent, matchShortcut, shortcutLabel } from '@/lib/shortcuts.ts'
import { toTrackInput } from '@/lib/trackInput.ts'
import { cn } from '@/lib/utils.ts'
import type { LiveRoomActivity, RoomActivity } from '@/types.ts'
import { Button, IconButton, Kbd, MemberAvatar, RadioMenu, RoomActivityIcon, Tab, TabList, TabPanel, Tabs } from '@/ui/index.ts'
import { CoverArt } from './CoverArt.tsx'
import { ListenersView } from './ListenersView.tsx'
import { LyricsView } from './LyricsView.tsx'
import { readPanelTab, rememberPanelTab, type PanelTab } from './panelTabPref.ts'
import { useLyrics, type LyricsApi } from './useLyrics.ts'
import { CoverFx } from './CoverFx.tsx'
import { PlayerControls } from './PlayerControls.tsx'
import { PlayerRequester } from './PlayerRequester.tsx'
import { ProgressBar } from './ProgressBar.tsx'
import type { PlayerViewProps } from './types.ts'
import { readUpNextOpen, rememberUpNextOpen } from './upNextPref.ts'

const FADE = { duration: 0.18, ease: [0.2, 0, 0, 1] } as const
// The panel's width and opacity: --dur-slow (240ms) with --ease-out (DESIGN.md "Type, spacing, radius, layers, and motion").
const PANEL = { duration: 0.24, ease: [0.2, 0, 0, 1] } as const
const INSTANT = { duration: 0 } as const

/** The translucent surface of the exit button and the reopen pill: reads on any cover tint, light or dark. */
const FLOATING = 'border-border-strong bg-surface-1/70 backdrop-blur data-hovered:bg-surface-2/80 data-pressed:bg-surface-3/80'

/**
 * Opacity-only enter and exit: the one kind of motion the overlay's chrome gets (everything else is the cover's spring).
 * The delay staggers the enter only: on exit everything fades together, in step with the cover flying back.
 */
export function Fade({ children, className, delay = 0 }: { children: ReactNode; className?: string; delay?: number }) {
  return (
    <motion.div
      className={className}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1, transition: { ...FADE, delay } }}
      exit={{ opacity: 0, transition: FADE }}
    >
      {children}
    </motion.div>
  )
}

export interface FullScreenPlayerProps extends PlayerViewProps {
  onClose: () => void
  /** The up-next list for the right panel. Passed in by the page so this feature does not import the queue feature (DESIGN.md "Frontend directory structure and dependency boundaries"). */
  upNext: ReactNode
  /** The signed-in viewer's Discord user ID (used to pin and highlight their row in Listeners). */
  viewerId?: string
  /** Optional initial tab when opened from a targeted trigger (e.g. PlayerBar's listeners count button). */
  initialTab?: PanelTab
  /** Most recent live SSE activity (for avatar pulse and bottom-left whisper feed). */
  liveActivity?: LiveRoomActivity | null
  /**
   * Turns on the lyrics tab (`features.lyrics`). Without it the panel still shows Queue and Listeners. `api` is for tests.
   * The page passes this in so the player does not need to know where the flag comes from.
   */
  lyrics?: { guildId: string; api?: LyricsApi }
}

/**
 * The full-screen player (DESIGN.md "Full-screen player"). A modal dialog over the whole window: focus
 * moves in on open and back to the opener on close, Esc closes it. Mount it inside AnimatePresence
 * so the exit animation (cover flying back to the player bar) can play.
 */
export function FullScreenPlayer({ player, disabled, actions, djLocked = false, canSkip = true, onClose, upNext, viewerId = '', initialTab, liveActivity = null, lyrics }: FullScreenPlayerProps) {
  const { current } = player
  const djReason = djLocked && !disabled ? msg.dj.only : null
  const scheme = useColorScheme()
  const coverPalette = useCoverPalette(current?.thumbnailUrl)
  const stations = useRadioStations()
  const station = stations.find((s) => s.id === player.radio?.stationId) ?? null
  // A radio track takes the station's colours instead of its cover's (DESIGN.md "Full-screen background effects").
  const radioPalette = useMemo(() => (station ? stationPalette(station) : null), [station])
  const palette = radioPalette && current && isRadio(current.requestedBy) ? radioPalette : coverPalette
  const fx = useFx()
  const infoRef = useRef<HTMLDivElement>(null)
  const reducedSystem = useReducedMotion() === true
  const reducedConfig = useReducedMotionConfig() === true
  const reduced = reducedSystem || reducedConfig
  const durationMs = current?.durationMs ?? 0
  const upcoming = player.queue.length
  const listeners = player.listeners ?? []
  const channelName = player.voiceChannelName?.trim() || null
  const requesterId = current?.requestedBy.id ?? null
  const pulsingActorId = usePulsingActor(liveActivity, 1200)

  const [whispers, setWhispers] = useState<RoomActivity[]>([])
  const [prevLiveSeq, setPrevLiveSeq] = useState<number | null>(null)
  if (liveActivity && liveActivity.seq !== prevLiveSeq) {
    setPrevLiveSeq(liveActivity.seq)
    if (liveActivity.activity.actor.id !== viewerId) {
      setWhispers((prev) => [...prev.filter((w) => w.id !== liveActivity.activity.id), liveActivity.activity].slice(-2))
    }
  }

  const whisperTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>())

  useEffect(() => {
    if (!liveActivity || liveActivity.activity.actor.id === viewerId) return
    const id = liveActivity.activity.id
    const existing = whisperTimers.current.get(id)
    if (existing) clearTimeout(existing)
    whisperTimers.current.set(
      id,
      setTimeout(() => {
        whisperTimers.current.delete(id)
        setWhispers((prev) => prev.filter((w) => w.id !== id))
      }, 3800),
    )
  }, [liveActivity, viewerId])

  useEffect(() => {
    const timers = whisperTimers.current
    return () => {
      for (const t of timers.values()) clearTimeout(t)
      timers.clear()
    }
  }, [])

  // The right panel: open when targeted by initialTab, else follows the viewer's remembered preference.
  const [panelOpen, setPanelOpen] = useState(() => (initialTab ? true : readUpNextOpen()))
  // Which tab the panel shows (remembered). Without the lyrics feature, 'lyrics' falls back to 'queue'.
  const lyricsOn = lyrics !== undefined
  const [storedTab, setStoredTab] = useState<PanelTab>(() => initialTab ?? readPanelTab())
  const tab: PanelTab = storedTab === 'lyrics' && !lyricsOn ? 'queue' : storedTab
  const lyricsData = useLyrics({ guildId: lyrics?.guildId ?? '', trackId: current?.id ?? null, url: current?.url ?? null, enabled: lyricsOn && panelOpen && tab === 'lyrics', api: lyrics?.api })
  const canSeek = !disabled && !djLocked && current !== null
  const dialogRef = useRef<HTMLElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const pillRef = useRef<HTMLDivElement>(null)
  // Where focus goes after the next toggle: the pill (the panel collapsed under focus) or the panel's own button (the pill was pressed).
  const refocus = useRef<'pill' | 'hide' | null>(null)
  const latest = useRef({ panelOpen, tab, lyricsOn, setOpen, showTab })

  function showTab(next: PanelTab) {
    setStoredTab(next)
    rememberPanelTab(next)
  }
  function setOpen(open: boolean, next?: PanelTab) {
    if (next) showTab(next)
    const active = document.activeElement
    if (!open && panelRef.current?.contains(active)) refocus.current = 'pill'
    else if (open && pillRef.current?.contains(active)) refocus.current = 'hide'
    setPanelOpen(open)
    rememberUpNextOpen(open)
  }
  useEffect(() => {
    latest.current = { panelOpen, tab, lyricsOn, setOpen, showTab }
  })

  useEffect(() => {
    const target = refocus.current
    refocus.current = null
    if (target === 'pill') pillRef.current?.querySelector('button')?.focus()
    // The panel mounts on this render; its first button is the hide button.
    else if (target === 'hide') panelRef.current?.querySelector('button')?.focus()
  }, [panelOpen])

  // Q opens the panel on the queue (or closes it when it already shows the queue); Shift+L and U do the same for lyrics and listeners.
  // The global handler (app/useGlobalShortcuts) knows nothing about it: this listener exists only while the full-screen player is mounted.
  // The modal portals into <body>, so key presses made inside it still bubble up to window.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || isTypingEvent(e)) return
      const id = matchShortcut(e)?.id
      if (id !== 'toggleUpNext' && id !== 'toggleListeners' && (id !== 'toggleLyrics' || !latest.current.lyricsOn)) return
      // The help panel opens on top and keeps its own keys; focus there is outside this dialog.
      const inside = e.target === document.body || (e.target instanceof Node && !!dialogRef.current?.contains(e.target))
      if (!inside) return
      e.preventDefault()
      const want: PanelTab = id === 'toggleLyrics' ? 'lyrics' : id === 'toggleListeners' ? 'listeners' : 'queue'
      const { panelOpen: open, tab: shown, setOpen: toggle } = latest.current
      toggle(!(open && shown === want), want)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  const hideButton = (
    <IconButton
      className="ml-auto"
      aria-label={tab === 'queue' ? msg.player.upNextHide : msg.player.panelHide}
      shortcut={shortcutLabel(tab === 'lyrics' ? 'toggleLyrics' : tab === 'listeners' ? 'toggleListeners' : 'toggleUpNext')}
      onPress={() => setOpen(false)}
    >
      <SidebarSimpleIcon aria-hidden className="-scale-x-100" />
    </IconButton>
  )

  return (
    <ModalOverlay isOpen onOpenChange={(open) => !open && onClose()} className="fixed inset-0 z-(--z-fullscreen)">
      <Modal className="size-full outline-hidden">
        <Dialog ref={dialogRef} aria-label={msg.player.fullscreen} data-scheme={fx.style === 'neon' ? 'dark' : undefined} className="relative flex size-full overflow-hidden text-text outline-hidden">
          <Fade className="absolute inset-0">
            <CoverFx fx={fx} palette={palette} scheme={scheme} reduced={reduced === true} measureRef={infoRef} />
          </Fade>

          <div className="relative flex min-w-0 flex-1 flex-col px-12 pb-10">
            {/* -mx-6 puts the edge buttons 24px from the stage edge, mirroring the reopen pill's right-6. */}
            <Fade className="-mx-6 grid h-16 shrink-0 grid-cols-bar-center items-center gap-3">
              {/* The Esc hint is aria-hidden, so the accessible name stays "收合". An aria-label would trip axe's label-content-name-mismatch. */}
              <Button className={cn(FLOATING, 'justify-self-start')} onPress={onClose}>
                <CaretDownIcon aria-hidden />
                {msg.player.collapse}
                <Kbd aria-hidden>{shortcutLabel('close')}</Kbd>
              </Button>
              {listeners.length > 0 ? (
                <Button
                  className={cn(FLOATING, 'h-8 max-w-60 min-w-0 justify-self-center rounded-full px-3 sm:max-w-80 lg:max-w-md')}
                  onPress={() => setOpen(!(panelOpen && tab === 'listeners'), 'listeners')}
                >
                  <span aria-hidden className="flex min-w-0 items-center gap-2">
                    <SpeakerHighIcon className="size-4 shrink-0 text-text-muted" />
                    {channelName ? (
                      <>
                        <span className="min-w-0 truncate text-sm text-text" title={channelName}>
                          {channelName}
                        </span>
                        <span className="h-3.5 w-px shrink-0 bg-border-strong" />
                      </>
                    ) : null}
                    <span className="flex shrink-0 items-center -space-x-1.5">
                      {listeners.slice(0, 4).map((l) => (
                        <MemberAvatar
                          key={l.id}
                          member={l}
                          size="sm"
                          cutout
                          requester={l.id === requesterId}
                          pulsing={pulsingActorId === l.id}
                        />
                      ))}
                      {listeners.length > 4 ? (
                        <span className="flex h-5.5 min-w-5.5 items-center justify-center rounded-full border-2 border-surface-1 bg-surface-2 px-1 text-xs font-medium text-text-muted tabular-nums">
                          {msg.listeners.moreCount(listeners.length - 4)}
                        </span>
                      ) : null}
                    </span>
                  </span>
                  <span className="sr-only">
                    {panelOpen && tab === 'listeners'
                      ? msg.listeners.roomPillClose(channelName, listeners.length)
                      : msg.listeners.roomPillOpen(channelName, listeners.length)}
                  </span>
                </Button>
              ) : (
                <span aria-hidden />
              )}
              <div aria-hidden className={cn('pointer-events-none justify-self-end', !panelOpen && 'w-32 max-sm:w-24')} />
            </Fade>

            <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-6">
              <div className="flex min-h-0 w-full flex-1 items-center justify-center">
                <CoverArt src={current?.thumbnailUrl} variant="full" />
              </div>
              {/* The info block may be wider than the cover (up to 720px); the progress bar and controls keep the cover's width. */}
              <Fade className="flex w-full max-w-180 flex-col items-center gap-4" delay={reduced ? 0 : 0.08}>
                <div ref={infoRef} className="w-full min-w-0 text-center">
                  <div className="flex items-center justify-center gap-2">
                    <h2 className="min-w-0 truncate text-2xl font-semibold" title={current?.title}>
                      {current ? current.title : msg.player.nothingPlaying}
                    </h2>
                    {current ? <LikeButton track={toTrackInput(current)} size="md" /> : null}
                  </div>
                  {current && requesterLineEmpty(current, station !== null) ? null : (
                    <p className="truncate text-md text-text-muted">
                      {current ? <PlayerRequester track={current} withChannel radioOn={station !== null} /> : msg.player.nothingPlayingHint}
                    </p>
                  )}
                  {/* Right under the title and channel, as part of the track's info rather than a block of its own. */}
                  {station && actions.setRadio ? (
                    <div className="mt-2 flex justify-center">
                      <RadioMenu
                        stations={stations}
                        stationId={station.id}
                        disabled={disabled}
                        djLocked={djLocked}
                        onSelect={(id) => void actions.setRadio?.(id)}
                      />
                    </div>
                  ) : null}
                </div>
                <div className="flex w-full max-w-120 flex-col gap-4">
                  <ProgressBar
                    positionMs={player.positionMs}
                    durationMs={durationMs}
                    disabled={disabled || current === null || djLocked}
                    reason={current === null ? null : djReason}
                    onSeek={(ms) => void actions.seek(ms)}
                  />
                  <PlayerControls
                    large
                    className="justify-center"
                    player={player}
                    disabled={disabled}
                    actions={actions}
                    djLocked={djLocked}
                    canSkip={canSkip}
                  />
                </div>
              </Fade>
            </div>
            <div className="pointer-events-none absolute bottom-6 left-6 z-10 flex max-w-80 flex-col items-start gap-2">
              <AnimatePresence initial={false}>
                {whispers.map((w) => (
                  <motion.div
                    key={w.id}
                    initial={reduced ? { opacity: 0 } : { opacity: 0, y: 8 }}
                    animate={reduced ? { opacity: 1 } : { opacity: 1, y: 0 }}
                    exit={reduced ? { opacity: 0 } : { opacity: 0, y: -4 }}
                    transition={FADE}
                    data-whisper
                    className="flex max-w-full items-center gap-2 rounded-full border border-border-strong bg-surface-1/75 py-1 pr-3 pl-1.5 backdrop-blur"
                  >
                    <MemberAvatar member={w.actor} size="xs" />
                    <RoomActivityIcon kind={w.kind} className="size-3.5 shrink-0 text-text-muted" />
                    <span className="min-w-0 truncate text-xs text-text">{formatRoomActivity(w)}</span>
                  </motion.div>
                ))}
              </AnimatePresence>
            </div>
          </div>

          <Fade className="relative flex shrink-0">
            <AnimatePresence initial={false}>
              {panelOpen ? (
                <motion.div
                  key="panel"
                  ref={panelRef}
                  className="flex overflow-hidden"
                  initial={{ width: 0, opacity: 0 }}
                  animate={{ width: 'auto', opacity: 1 }}
                  exit={{ width: 0, opacity: 0 }}
                  transition={reduced ? INSTANT : PANEL}
                >
                  <div className="flex w-100 shrink-0 flex-col border-l border-border bg-surface-1/50">
                    <Tabs
                      selectedKey={tab}
                      onSelectionChange={(key) => {
                        if (key === 'lyrics' || key === 'queue' || key === 'listeners') showTab(key)
                      }}
                      className="min-h-0 flex-1 gap-0"
                    >
                      <div className="flex h-16 shrink-0 items-center gap-2 pr-2 pl-4">
                        <TabList aria-label={msg.player.panelTabs} className="border-b-0">
                          {lyricsOn ? <Tab id="lyrics">{msg.player.tabLyrics}</Tab> : null}
                          <Tab id="queue">{msg.player.tabQueue}</Tab>
                          <Tab id="listeners">{msg.player.tabListeners}</Tab>
                        </TabList>
                        {tab === 'queue' && upcoming > 0 ? (
                          <span className="text-sm text-text-muted tabular-nums">{msg.player.upNextCount(upcoming)}</span>
                        ) : tab === 'listeners' && listeners.length > 0 ? (
                          <span className="text-sm text-text-muted tabular-nums">{msg.listeners.count(listeners.length)}</span>
                        ) : null}
                        {hideButton}
                      </div>
                      {lyricsOn ? (
                        <TabPanel id="lyrics" className="flex min-h-0 flex-1 flex-col">
                          <LyricsView
                            state={lyricsData.state}
                            onRetry={lyricsData.retry}
                            onReport={() => void lyricsData.report()}
                            onSelectSource={lyricsData.selectSource}
                            positionMs={player.positionMs}
                            paused={player.paused}
                            canSeek={canSeek}
                            onSeek={(ms) => void actions.seek(ms)}
                          />
                        </TabPanel>
                      ) : null}
                      <TabPanel id="queue" className="min-h-0 flex-1 overflow-y-auto px-2 pb-4">
                        {upNext}
                      </TabPanel>
                      <TabPanel id="listeners" className="flex min-h-0 flex-1 flex-col overflow-y-auto px-2 pb-4">
                        <ListenersView
                          listeners={listeners}
                          viewerId={viewerId}
                          voiceChannelName={player.voiceChannelName}
                          requesterId={requesterId}
                          roomActivities={player.roomActivities}
                          liveActivity={liveActivity}
                        />
                      </TabPanel>
                    </Tabs>
                  </div>
                </motion.div>
              ) : null}
            </AnimatePresence>
          </Fade>

          {/* The pill enters with ui-in (on open and on each toggle), but must fade out with the rest of the chrome when the
              player closes: without an exit it would stay fully visible until the cover's spring finishes. */}
          {panelOpen ? null : (
            <motion.div ref={pillRef} className="animate-ui-in absolute top-3 right-6" exit={{ opacity: 0, transition: FADE }}>
              <Button className={cn(FLOATING, 'tabular-nums')} onPress={() => setOpen(true)}>
                <CaretLeftIcon aria-hidden />
                {msg.player.upNextShow(upcoming)}
              </Button>
            </motion.div>
          )}
        </Dialog>
      </Modal>
    </ModalOverlay>
  )
}
