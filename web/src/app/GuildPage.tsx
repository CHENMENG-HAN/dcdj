import { useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence } from 'motion/react'
import type { Me } from '@/api/client.ts'
import { CommandPalette } from '@/features/search/CommandPalette.tsx'
import { createSearchCache } from '@/features/search/searchCache.ts'
import { SearchPage } from '@/features/search/SearchPage.tsx'
import { queuedKeys, trackKey } from '@/features/search/trackKey.ts'
import { ChartsPage } from '@/features/charts/ChartsPage.tsx'
import { FavoritesPage } from '@/features/favorites/FavoritesPage.tsx'
import { HistoryPage } from '@/features/history/HistoryPage.tsx'
import { HomePage } from '@/features/home/HomePage.tsx'
import { PlaylistDetailPage } from '@/features/playlists/PlaylistDetailPage.tsx'
import { PlaylistsPage } from '@/features/playlists/PlaylistsPage.tsx'
import { QuizPage } from '@/features/quiz/QuizPage.tsx'
import { SharedPlaylistPage } from '@/features/playlists/SharedPlaylistPage.tsx'
import { QueuePage } from '@/features/queue/QueuePage.tsx'
import { queueMeta } from '@/features/queue/queueMath.ts'
import { rememberLastCover } from '@/lib/fx/lastCover.ts'
import { FullScreenPlayer } from '@/features/player/FullScreenPlayer.tsx'
import type { PanelTab } from '@/features/player/panelTabPref.ts'
import { QueueList } from '@/features/queue/QueueList.tsx'
import { PlayerBar } from '@/features/player/PlayerBar.tsx'
import { useGuildSession } from '@/hooks/useGuildSession.ts'
import { usePreloadCover } from '@/hooks/usePreloadCover.ts'
import { msg } from '@/i18n/index.ts'
import { rememberGuild } from '@/lib/lastGuild.ts'
import { quizOwnsPlayer } from '@/lib/quiz.ts'
import { canManageTrack } from '@/lib/requester.ts'
import { playlistOps } from '@/hooks/playlistOps.ts'
import { usePlaylistUrls } from '@/hooks/usePlaylists.ts'
import type { SearchTarget } from '@/lib/searchTarget.ts'
import { chartsPath, favoritesPath, guildPath, historyPath, playlistPath, playlistsPath, queuePath, quizPath, searchPath, sharedPlaylistPath } from '@/router.ts'
import { Banner, ErrorState, Skeleton, showToast } from '@/ui/index.ts'
import type { Guild, Track } from '@/types.ts'
import { AppShell } from './AppShell.tsx'
import { HelpPanel } from './HelpPanel.tsx'
import { Sidebar } from './Sidebar.tsx'
import { StatusBanner } from './StatusBanner.tsx'
import { useGlobalShortcuts } from './useGlobalShortcuts.ts'

export interface GuildPageProps {
  guildId: string
  /** Which page of the server is showing. Switching pages keeps this component (and its session) mounted. */
  page: 'home' | 'queue' | 'search' | 'history' | 'charts' | 'quiz' | 'playlists' | 'playlist' | 'shared' | 'favorites'
  /** The playlist the `playlist` and `shared` pages show. */
  playlistId?: string
  me: Me
  guilds: readonly Guild[]
  onNavigate: (path: string, options?: { replace?: boolean }) => void
  onLogout: () => void
  /** Opens the settings page (the user menu's Settings entry). */
  onSettings: () => void
  /** The server is gone for this viewer (removed from it, or it no longer exists). */
  onLost: () => void
  /** The session cookie stopped working. */
  onSignedOut: () => void
}

/** One server's console: live session, sidebar, player bar, full-screen player and shortcuts. */
export function GuildPage({ guildId, page, playlistId, me, guilds, onNavigate, onLogout, onSettings, onLost, onSignedOut }: GuildPageProps) {
  const session = useGuildSession(guildId)
  const { status, player, block, connection, offlineReason, actions, features, dj, liveActivity, quiz = null } = session
  // A quiz game owns the player from its first round to its results.
  const quizLock = quizOwnsPlayer(quiz)
  // The page behind the quiz theater: the one the viewer came from (a playlist's page needs its id, so home instead).
  const [behind, setBehind] = useState<Exclude<GuildPageProps['page'], 'quiz'>>(page === 'quiz' || page === 'playlist' || page === 'shared' ? 'home' : page)
  if (page !== 'quiz' && page !== behind && page !== 'playlist' && page !== 'shared') setBehind(page)
  const view = page === 'quiz' ? behind : page
  const [fullscreen, setFullscreen] = useState(false)
  const [fullscreenTab, setFullscreenTab] = useState<PanelTab | undefined>(undefined)
  const [help, setHelp] = useState(false)
  const [palette, setPalette] = useState(false)
  // Where the palette's picks go: the queue, or (opened from a playlist's page) that playlist. Closing resets it.
  const [paletteTarget, setPaletteTarget] = useState<SearchTarget | null>(null)
  const listedUrls = usePlaylistUrls(paletteTarget?.id ?? null)
  const listed = useMemo(() => new Set(listedUrls.map(trackKey)), [listedUrls])
  const searchInput = useRef<HTMLInputElement>(null)
  // Search results are remembered for 5 minutes while this server's page stays open.
  const searchCache = useMemo(() => createSearchCache(), [])
  const { current: nowPlaying, queue: upcoming } = player
  const queued = useMemo(() => queuedKeys(nowPlaying, upcoming), [nowPlaying, upcoming])
  const [prevGuildId, setPrevGuildId] = useState(guildId)
  if (guildId !== prevGuildId) {
    setPrevGuildId(guildId)
    if (fullscreen) setFullscreen(false)
    if (fullscreenTab !== undefined) setFullscreenTab(undefined)
  }
  // Opening the full-screen player should show the sharp cover at once, so fetch it as soon as a track becomes current.
  usePreloadCover(nowPlaying?.thumbnailUrl)
  // The settings page previews the full-screen backgrounds with the last cover that played.
  useEffect(() => rememberLastCover(nowPlaying?.thumbnailUrl), [nowPlaying?.thumbnailUrl])

  useEffect(() => {
    if (status === 'ready') rememberGuild(guildId)
    else if (status === 'not-found') onLost()
    else if (status === 'unauthenticated') onSignedOut()
  }, [status, guildId, onLost, onSignedOut])

  const hasTrack = player.current !== null
  const [prevHasTrack, setPrevHasTrack] = useState(hasTrack)
  if (hasTrack !== prevHasTrack) {
    setPrevHasTrack(hasTrack)
    if (!hasTrack && fullscreen) {
      setFullscreen(false)
      setFullscreenTab(undefined)
    }
  }
  // The full-screen player would show the round's track: it closes when a game takes the player over.
  if (quizLock && fullscreen) {
    setFullscreen(false)
    setFullscreenTab(undefined)
  }
  // DJ mode: a viewer who is not a DJ may only touch their own tracks and Autoplay's (skip, remove, move, play now),
  // and the rest of the restricted controls are off for them.
  const djLocked = !dj
  const canManage = useMemo(() => (track: Track) => canManageTrack(track, { dj, userId: me.id }), [dj, me.id])
  const canSkip = player.current === null || canManage(player.current)
  const disabled = status !== 'ready' || block !== null
  // Why adding from search is off. Searching itself needs no control rights, so this only gates the add actions.
  const blockedReason =
    status !== 'ready'
      ? msg.common.loading
      : block === 'join-voice'
        ? msg.banner.joinVoice
        : block === 'other-channel'
          ? msg.banner.otherChannel
          : block === 'disconnected'
            ? msg.banner.offline
            : null
  /** Adding songs is off while a quiz game plays (the server refuses it too). */
  const addReason = blockedReason ?? (quizLock ? msg.quiz.locked : null)
  /** Opening a game takes the player over: with something playing or queued, that is a DJ's call. */
  const quizCreateReason = dj || (player.current === null && player.queue.length === 0) ? null : msg.dj.only

  const openSearch = () => {
    if (status !== 'ready') return
    setPaletteTarget(null)
    if (page === 'search') {
      searchInput.current?.focus()
      return
    }
    setFullscreen(false)
    setPalette(true)
  }
  /** Opens the palette in playlist mode (a playlist page's "search and add"); the page's own search never is. */
  const openPlaylistSearch = (target: SearchTarget) => {
    if (status !== 'ready') return
    setFullscreen(false)
    setPaletteTarget(target)
    setPalette(true)
  }
  const searchHost = { search: actions.search, cache: searchCache, add: actions.play, queued, blockedReason: addReason, spotifyEnabled: features.spotify, djLocked }

  useGlobalShortcuts({
    player,
    blocked: disabled,
    hasTrack,
    djLocked,
    canSkip,
    quizLock,
    modalOpen: help || palette,
    actions,
    onToggleFullscreen: () => {
      setFullscreenTab(undefined)
      setFullscreen((open) => (open ? false : hasTrack && !quizLock))
    },
    onToggleHelp: () => setHelp((open) => !open),
    onOpenSearch: openSearch,
    onGoHome: () => page !== 'home' && onNavigate(guildPath(guildId)),
    onGoQueue: () => page !== 'queue' && onNavigate(queuePath(guildId)),
    onGoSearch: () => (page === 'search' ? searchInput.current?.focus() : onNavigate(searchPath(guildId))),
    onGoHistory: () => page !== 'history' && onNavigate(historyPath(guildId)),
    onGoCharts: () => page !== 'charts' && onNavigate(chartsPath(guildId)),
    onGoQuiz: () => page !== 'quiz' && onNavigate(quizPath(guildId)),
    onGoPlaylists: () => page !== 'playlists' && onNavigate(playlistsPath(guildId)),
    onGoFavorites: () => page !== 'favorites' && onNavigate(favoritesPath(guildId)),
  })

  // Playlists belong to the viewer, but queueing one needs control of this server's player.
  const playlistHost = {
    guildId,
    guilds,
    play: actions.playPlaylist,
    blockedReason: addReason,
    djLocked,
    spotifyEnabled: features.spotify,
  }
  /** The queue page's "save as playlist": a toast that opens the new one. Resolves whether it was saved. */
  const saveQueueAsPlaylist = async (name: string) => {
    const made = await playlistOps.fromQueue(guildId, name)
    if (!made) return false
    showToast({ message: msg.playlists.savedFromQueue(made.name, made.trackCount), tone: 'success', action: { label: msg.playlists.open, onAction: () => onNavigate(playlistPath(guildId, made.id)) } })
    return true
  }

  if (status === 'error') {
    return (
      <div className="min-h-dvh bg-bg pt-16 text-text">
        <ErrorState title={msg.guilds.pageFailed} description={session.error} onRetry={session.retry} />
      </div>
    )
  }

  const current = guilds.find((g) => g.id === guildId) ?? session.guild
  return (
    <>
      <AppShell
        title={
          view === 'home'
            ? msg.home.title
            : view === 'search'
              ? msg.search.title
              : view === 'history'
                ? msg.history.title
                : view === 'charts'
                  ? msg.charts.title
                  : view === 'favorites'
                    ? msg.favorites.title
                    : view === 'playlists' || view === 'playlist' || view === 'shared'
                      ? msg.playlists.title
                      : msg.queue.title
        }
        subtitle={page === 'queue' && status === 'ready' ? (queueMeta(player.queue) ?? undefined) : undefined}
        onSearch={page !== 'search' ? openSearch : undefined}
        sidebar={
          <Sidebar
            guilds={guilds}
            currentGuild={current}
            user={me}
            queueCount={player.queue.length}
            page={view === 'playlist' || view === 'shared' ? 'playlists' : view}
            onGoHome={() => page !== 'home' && onNavigate(guildPath(guildId))}
            onGoQueue={() => page !== 'queue' && onNavigate(queuePath(guildId))}
            onGoSearch={() => page !== 'search' && onNavigate(searchPath(guildId))}
            onGoHistory={() => page !== 'history' && onNavigate(historyPath(guildId))}
            onGoCharts={() => page !== 'charts' && onNavigate(chartsPath(guildId))}
            onGoQuiz={() => page !== 'quiz' && onNavigate(quizPath(guildId))}
            quizLive={quiz !== null && quiz.phase !== 'results'}
            onGoPlaylists={() => page !== 'playlists' && onNavigate(playlistsPath(guildId))}
            onGoFavorites={() => page !== 'favorites' && onNavigate(favoritesPath(guildId))}
            onSelectGuild={(id) => id !== guildId && onNavigate(guildPath(id))}
            onSettings={onSettings}
            onLogout={onLogout}
          />
        }
        banner={
          <>
            <StatusBanner block={block} connection={connection} offlineReason={offlineReason} onRetry={session.retry} />
            {quiz && quiz.phase !== 'results' && page !== 'quiz' ? (
              <Banner tone="info" action={{ label: msg.quiz.bannerJoin, onPress: () => onNavigate(quizPath(guildId)) }}>
                {msg.quiz.banner}
              </Banner>
            ) : null}
          </>
        }
        playerBar={
          <PlayerBar
            player={player}
            disabled={disabled}
            quizLock={quizLock}
            actions={actions}
            djLocked={djLocked}
            canSkip={canSkip}
            liveActivity={liveActivity}
            onExpand={() => {
              setFullscreenTab(undefined)
              setFullscreen(true)
            }}
            onOpenListeners={() => {
              setFullscreenTab('listeners')
              setFullscreen(true)
            }}
          />
        }
      >
        {status === 'loading' ? (
          <div aria-busy="true" aria-label={msg.common.loading} className="flex flex-col gap-2">
            <Skeleton className="h-26" />
            <Skeleton className="mt-4 h-14" />
            <Skeleton className="h-14" />
            <Skeleton className="h-14" />
          </div>
        ) : view === 'search' ? (
          <SearchPage inputRef={searchInput} {...searchHost} />
        ) : view === 'history' ? (
          <HistoryPage load={actions.history} play={actions.playHistory} blockedReason={addReason} djLocked={djLocked} refreshKey={nowPlaying?.id ?? null} />
        ) : view === 'charts' ? (
          <ChartsPage load={actions.charts} play={actions.playChart} viewerId={me.id} blockedReason={addReason} djLocked={djLocked} refreshKey={nowPlaying?.id ?? null} loadQuiz={actions.quizLeaderboard} />
        ) : view === 'playlists' ? (
          <PlaylistsPage
            host={playlistHost}
            onOpen={(id) => onNavigate(playlistPath(guildId, id))}
            onOpenShared={(id) => onNavigate(sharedPlaylistPath(guildId, id))}
            onOpenFavorites={() => onNavigate(favoritesPath(guildId))}
            playFavorites={actions.playFavorites}
          />
        ) : view === 'favorites' ? (
          <FavoritesPage
            play={actions.playFavorites}
            blockedReason={addReason}
            djLocked={djLocked}
            onSearch={openSearch}
            guilds={guilds}
          />
        ) : view === 'playlist' && playlistId ? (
          <PlaylistDetailPage
            playlistId={playlistId}
            host={playlistHost}
            onBack={() => onNavigate(playlistsPath(guildId))}
            onOpen={(id) => onNavigate(playlistPath(guildId, id))}
            onSearch={openPlaylistSearch}
          />
        ) : view === 'shared' && playlistId ? (
          <SharedPlaylistPage
            playlistId={playlistId}
            host={playlistHost}
            onBack={() => onNavigate(playlistsPath(guildId))}
            onOpenOwn={(id, options) => onNavigate(playlistPath(guildId, id), options)}
            onOpenFavorites={(options) => onNavigate(favoritesPath(guildId), options)}
          />
        ) : view === 'home' ? (
          <HomePage
            load={actions.home}
            refreshKey={nowPlaying?.id ?? null}
            host={playlistHost}
            playHistory={actions.playHistory}
            current={nowPlaying}
            paused={player.paused}
            resume={
              player.resumable
                ? { resumable: player.resumable, blockedReason, onResume: () => actions.resumeSaved(player.resumable!.savedAt), onDiscard: () => actions.discardSaved(player.resumable!.savedAt) }
                : undefined
            }
            onOpenQueue={() => onNavigate(queuePath(guildId))}
            onOpenPlaylist={(id) => onNavigate(playlistPath(guildId, id))}
            onOpenShared={(id) => onNavigate(sharedPlaylistPath(guildId, id))}
            onOpenPlaylists={() => onNavigate(playlistsPath(guildId))}
            onOpenFavorites={() => onNavigate(favoritesPath(guildId))}
            onOpenHistory={() => onNavigate(historyPath(guildId))}
            onOpenCharts={() => onNavigate(chartsPath(guildId))}
            playChart={actions.playChart}
            playFavorites={actions.playFavorites}
            onSearch={openSearch}
            radio={{ stationId: player.radio?.stationId ?? null, onSelect: (id) => void actions.setRadio(id) }}
          />
        ) : (
          <QueuePage
            player={player}
            disabled={disabled || quizLock}
            onRemove={actions.remove}
            onMove={actions.move}
            onJump={actions.jump}
            onClear={actions.clear}
            canManage={canManage}
            djLocked={djLocked}
            onSearch={openSearch}
            onSaveAsPlaylist={saveQueueAsPlaylist}
            resume={
              player.resumable
                ? { blockedReason, onResume: () => actions.resumeSaved(player.resumable!.savedAt), onDiscard: () => actions.discardSaved(player.resumable!.savedAt) }
                : undefined
            }
          />
        )}
      </AppShell>
      {/* The quiz is a full-window theater over the last page: it fades in and out instead of swapping the page. */}
      <AnimatePresence>
        {page === 'quiz' ? (
          <QuizPage
            key="quiz"
            guildId={guildId}
            viewerId={me.id}
            quiz={quiz}
            serverOffset={session.serverOffset}
            myAnswer={session.myQuizAnswer}
            blockedReason={blockedReason}
            createBlockedReason={quizCreateReason}
            onLeave={() => onNavigate(guildPath(guildId))}
            actions={{
              create: actions.createQuiz,
              join: actions.joinQuiz,
              start: actions.startQuiz,
              end: actions.endQuiz,
              answer: actions.answerQuiz,
            }}
          />
        ) : null}
      </AnimatePresence>
      <AnimatePresence>
        {fullscreen && hasTrack ? (
          <FullScreenPlayer
            key="fullscreen"
            player={player}
            disabled={disabled}
            actions={actions}
            djLocked={djLocked}
            canSkip={canSkip}
            viewerId={me.id}
            initialTab={fullscreenTab}
            liveActivity={liveActivity}
            onClose={() => {
              setFullscreen(false)
              setFullscreenTab(undefined)
            }}
            lyrics={features.lyrics ? { guildId } : undefined}
            upNext={<QueueList variant="compact" queue={player.queue} disabled={disabled} onRemove={actions.remove} onMove={actions.move} onJump={actions.jump} canManage={canManage} aria-label={msg.player.upNext} />}
          />
        ) : null}
      </AnimatePresence>
      <CommandPalette
        isOpen={palette}
        onOpenChange={(open) => {
          setPalette(open)
          if (!open) setPaletteTarget(null)
        }}
        {...searchHost}
        target={paletteTarget ?? undefined}
        listed={listed}
      />
      <HelpPanel isOpen={help} onOpenChange={setHelp} />
    </>
  )
}
