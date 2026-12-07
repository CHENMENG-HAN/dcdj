import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { showToast, toast } from '@/ui/Toast.tsx'
import { api as defaultApi, ApiError, type Api, type ChartsView, type GuildFeatures, type HistoryPage, type HomeView, type Placement, type PlayResult, type PlaylistPlayOptions, type QuizSourceInput, type ServerBlock } from '@/api/client.ts'
import { connectStream as defaultConnect, type StreamHandlers } from '@/api/stream.ts'
import { msg } from '@/i18n/index.ts'
import { projectPosition, type PositionAnchor } from '@/lib/playback.ts'
import type { ChartKind, ChartRange, ConnectionState, ControlBlock, Guild, HistoryScope, LiveRoomActivity, LoopMode, PlayerState, QuizPowerup, QuizSettings, QuizState, QuizViewerState, SearchResult } from '@/types.ts'

export type SessionStatus = 'loading' | 'ready' | 'unauthenticated' | 'not-found' | 'error'

/** How long a dropped stream may keep retrying before the UI calls it offline. */
export const OFFLINE_AFTER_MS = 15_000
/**
 * The server sends something at least every 5 s (a `ping` when nothing else happens). A stream silent for this long
 * is dead even if the browser still thinks it is open (a flaky network can leave it hanging): open a new one.
 */
export const STALE_AFTER_MS = 12_000
/** When a page comes back to the front, a shorter silence is enough to reconnect (one ping missed). */
export const STALE_ON_VISIBLE_MS = 7_000
/** A quiz round's answer window closed this long ago and its result has not arrived: the stream missed it. */
export const QUIZ_STALE_GRACE_MS = 3_000
const WATCHDOG_MS = 1_000
/** Reconnect delays after the stream closes for good: 1 s doubling up to 30 s, with jitter. */
export const RETRY_BASE_MS = 1000
export const RETRY_MAX_MS = 30_000
/** Delay before reconnect number `attempt` (0-based): exponential, capped, then spread over 50-100% so tabs do not retry in lockstep. */
export function retryDelay(attempt: number, random: () => number = Math.random): number {
  const base = Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** attempt)
  return Math.round(base * (0.5 + random() * 0.5))
}
const POSITION_TICK_MS = 250
/** How long the "cleared" toast (and so the Undo button) stays, unless hovered or focused. */
export const CLEAR_UNDO_MS = 5000

export interface SessionDeps {
  api: Pick<Api, 'guild' | 'play' | 'pause' | 'resume' | 'skip' | 'stop' | 'shuffle' | 'setLoop' | 'setAutoplay' | 'startRadio' | 'stopRadio' | 'seek' | 'remove' | 'move' | 'search' | 'clear' | 'clearUndo' | 'jump' | 'previous' | 'resumeSaved' | 'discardSaved' | 'history' | 'historyPlay' | 'charts' | 'chartsPlay' | 'playlistPlay' | 'favoritesPlay' | 'home'> &
    Partial<Pick<Api, 'quiz' | 'createQuiz' | 'joinQuiz' | 'startQuiz' | 'answerQuiz' | 'useQuizPowerup' | 'submitQuizDjPlaylist' | 'endQuiz' | 'quizLeaderboard'>>
  connect: typeof defaultConnect
  now: () => number
}

const defaults: SessionDeps = { api: defaultApi, connect: defaultConnect, now: () => Date.now() }

/** Entries asked for per history request. */
export const HISTORY_PAGE = 30

const NO_FEATURES: GuildFeatures = { spotify: false, lyrics: false }

const EMPTY: PlayerState = { current: null, positionMs: 0, paused: false, loop: 'off', volume: 100, queue: [] }

/**
 * Everything the guild page needs: the initial snapshot, the live stream, a smoothly advancing
 * position, connection health, and the actions. State only ever changes from what the server
 * reports (no optimistic updates), so the screen cannot drift from reality.
 */
export function useGuildSession(guildId: string, deps: Partial<SessionDeps> = {}) {
  const { api, connect, now } = useMemo(() => ({ ...defaults, ...deps }), [deps.api, deps.connect, deps.now]) // eslint-disable-line react-hooks/exhaustive-deps

  const [status, setStatus] = useState<SessionStatus>('loading')
  const [error, setError] = useState<string>()
  const [guild, setGuild] = useState<Guild>()
  const [player, setPlayer] = useState<PlayerState>(EMPTY)
  const [features, setFeatures] = useState<GuildFeatures>(NO_FEATURES)
  const [serverBlock, setServerBlock] = useState<ServerBlock>('join-voice')
  /** May use the DJ-only controls. True until the server says otherwise (DJ mode off, or an older server). */
  const [dj, setDj] = useState(true)
  const [connection, setConnection] = useState<ConnectionState>('connected')
  /** Why the connection is offline, when it is more specific than "could not connect". */
  const [offlineReason, setOfflineReason] = useState<'replaced' | undefined>(undefined)
  const [attempt, setAttempt] = useState(0)
  const [clock, setClock] = useState(() => now())
  const [anchor, setAnchorState] = useState<PositionAnchor>({ positionMs: 0, paused: false, durationMs: 0, receivedAt: 0 })
  /** `savedAt` of a saved queue the viewer already resumed, discarded or found gone: hidden until the server reports another. */
  const [hiddenSaved, setHiddenSaved] = useState<string | null>(null)
  /** Most recent live SSE room activity (distinct from initial snapshot history so load/reconnect never pulses or whispers). */
  const [liveActivity, setLiveActivity] = useState<LiveRoomActivity | null>(null)
  /** The server's music quiz (null: none), and how far the server's clock is ahead of ours (its deadlines are server times). */
  const [quiz, setQuiz] = useState<QuizState | null>(null)
  const [serverOffset, setServerOffset] = useState(0)
  /** The viewer's answer to a round: shown at once, before the server confirms it. */
  const [myAnswer, setMyAnswer] = useState<{ round: number; choice: number } | null>(null)
  /** The viewer's private M25b state (remaining power-ups, active power-up, 50/50, peek, wager, DJ flag). */
  const [myQuizState, setMyQuizState] = useState<QuizViewerState | null>(null)
  const lastQuizRoundRef = useRef<{ id: string; round: number; phase: string } | null>(null)
  const liveSeq = useRef(0)
  const liveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  /** The station the screen shows now, for setRadio to go back to when the server refuses a change. */
  const latestRadio = useRef<PlayerState['radio']>(null)
  useEffect(() => {
    latestRadio.current = player.radio ?? null
  }, [player.radio])

  // ---- snapshot + live stream ----
  useEffect(() => {
    let cancelled = false
    let stop: (() => void) | undefined
    let offlineTimer: ReturnType<typeof setTimeout> | undefined
    let retryTimer: ReturnType<typeof setTimeout> | undefined
    let watchdog: ReturnType<typeof setInterval> | undefined
    let onVisibility: (() => void) | undefined
    let failures = 0
    /** A stream is open (or the browser is retrying it by itself), as opposed to closed for good / not yet opened. */
    let streamOpen = false
    let lastAlive = now()
    /** The quiz as last received, and the server clock offset with it (for the round-deadline check). */
    let liveQuiz: QuizState | null = null
    let liveOffset = 0
    /** `game:round` whose missed result already caused a reconnect (once per round, so a slow server cannot loop us). */
    let quizKicked: string | null = null
    const clearOffline = () => offlineTimer && clearTimeout(offlineTimer)
    clearTimeout(liveTimer.current)

    const classify = (e: unknown) => {
      if (e instanceof ApiError && e.status === 401) setStatus('unauthenticated')
      else if (e instanceof ApiError && e.status === 404) setStatus('not-found')
      else {
        setError(e instanceof ApiError ? e.message : undefined)
        setStatus('error')
      }
    }
    /** The quiz as the server has it now, with the viewer's answer (after a reconnect the stream may have missed its end). */
    const syncQuiz = () => {
      api.quiz?.(guildId).then(
        (v) => {
          if (cancelled) return
          liveQuiz = v.quiz
          liveOffset = v.serverTime - now()
          setQuiz(v.quiz)
          setServerOffset(liveOffset)
          if (v.quiz && v.myAnswer !== null) setMyAnswer({ round: v.quiz.round, choice: v.myAnswer })
          setMyQuizState(v.myState ?? null)
        },
        () => undefined, // the stream still brings the next change
      )
    }
    const setAnchor = (p: Pick<PlayerState, 'positionMs' | 'paused'>, durationMs: number) => {
      setAnchorState({ positionMs: p.positionMs, paused: p.paused, durationMs, receivedAt: now() })
      setClock(now())
    }

    api
      .guild(guildId)
      .then((view) => {
        if (cancelled) return
        setLiveActivity(null)
        setGuild(view.guild)
        setPlayer(view.state)
        setServerBlock(view.block)
        setDj(view.dj !== false)
        setFeatures({ spotify: view.features?.spotify === true, lyrics: view.features?.lyrics === true })
        setAnchor(view.state, view.state.current?.durationMs ?? 0)
        setStatus('ready')

        const openStream = () => {
          retryTimer = undefined
          streamOpen = true
          lastAlive = now()
          stop = connect(guildId, handlers)
        }
        /** The open stream went quiet: drop it and open a fresh one (onOpen then re-syncs the quiz). */
        const reopen = () => {
          stop?.()
          handlers.onReconnecting()
          openStream()
        }
        const checkAlive = () => {
          if (cancelled || !streamOpen) return
          const t = now()
          if (t - lastAlive > STALE_AFTER_MS) return reopen()
          const q = liveQuiz
          const endsAt = q?.phase === 'guessing' ? q.question?.endsAt : null
          if (q && endsAt != null && t + liveOffset > endsAt + QUIZ_STALE_GRACE_MS && quizKicked !== `${q.id}:${q.round}`) {
            quizKicked = `${q.id}:${q.round}`
            reopen()
          }
        }
        const scheduleRetry = () => {
          clearTimeout(retryTimer)
          retryTimer = setTimeout(openStream, retryDelay(failures++))
        }
        const handlers: StreamHandlers = {
          onState: ({ state, block, dj: djNow }) => {
            setPlayer(state)
            if (block !== undefined) setServerBlock(block)
            if (djNow !== undefined) setDj(djNow)
            setAnchor(state, state.current?.durationMs ?? 0)
          },
          onTick: ({ positionMs, paused }) => {
            setPlayer((p) => ({ ...p, positionMs, paused }))
            setAnchorState((a) => ({ positionMs, paused, durationMs: a.durationMs, receivedAt: now() }))
            setClock(now())
          },
          onAccess: ({ block, dj: djNow }) => {
            setServerBlock(block)
            if (djNow !== undefined) setDj(djNow)
          },
          onListeners: ({ listeners, voiceChannelName }) => {
            setPlayer((p) => ({
              ...p,
              listeners,
              ...(voiceChannelName !== undefined ? { voiceChannelName } : {}),
            }))
          },
          onActivity: ({ activity }) => {
            liveSeq.current += 1
            setLiveActivity({ seq: liveSeq.current, activity })
            clearTimeout(liveTimer.current)
            liveTimer.current = setTimeout(() => setLiveActivity(null), 4000)
            setPlayer((p) => ({
              ...p,
              roomActivities: [activity, ...(p.roomActivities ?? []).filter((a) => a.id !== activity.id)].slice(0, 20),
            }))
          },
          onQuiz: ({ quiz: next, serverTime }) => {
            liveQuiz = next
            liveOffset = serverTime - now()
            setQuiz(next)
            setServerOffset(liveOffset)
            if (!next) {
              setMyQuizState(null)
              lastQuizRoundRef.current = null
              return
            }
            const prev = lastQuizRoundRef.current
            const isNewGame = !prev || prev.id !== next.id
            const isNewRound = !prev || prev.id !== next.id || prev.round !== next.round
            lastQuizRoundRef.current = { id: next.id, round: next.round, phase: next.phase }
            if (isNewGame) {
              setMyQuizState({
                answer: null,
                remainingPowerups: ['double', 'eliminate', 'shield', 'peek'],
                roundPowerup: null,
                eliminated: [],
                peek: null,
                isDj: false,
              })
            } else if (isNewRound) {
              setMyQuizState((cur) => (cur ? { ...cur, answer: null, roundPowerup: null, eliminated: [], peek: null, isDj: false } : null))
            }
            // In DJ-Pick mode, fetch private state when a guessing round opens so the DJ learns `isDj`.
            if (next.djMode && next.phase === 'guessing' && (!prev || prev.phase !== 'guessing' || prev.round !== next.round)) {
              syncQuiz()
            }
          },
          onNotice: (n) => {
            if (n.kind === 'trackError') toast.error(msg.errors.trackFailed(n.title))
            if (n.kind === 'youtubeBlocked') toast.error(msg.errors.youtubeBlocked)
            if (n.kind === 'quizNotEnough') toast.error(msg.quiz.notEnoughPlayable[n.questionType])
            // The server removed this viewer (they left the guild): show the "no longer a member" page.
            if (n.kind === 'revoked') setStatus('not-found')
            // Another tab or device took this viewer's slot. Stay offline and leave reconnecting to the viewer,
            // or two tabs would keep pushing each other out.
            if (n.kind === 'replaced') {
              cancelled = true
              clearOffline()
              clearTimeout(retryTimer)
              stop?.()
              setOfflineReason('replaced')
              setConnection('offline')
            }
          },
          onOpen: () => {
            syncQuiz()
            failures = 0
            clearOffline()
            setConnection('connected')
          },
          onReconnecting: () => {
            setConnection((c) => (c === 'offline' ? c : 'reconnecting'))
            clearOffline()
            offlineTimer = setTimeout(() => setConnection('offline'), OFFLINE_AFTER_MS)
          },
          onAlive: () => {
            lastAlive = now()
          },
          onClosed: () => {
            // The browser gave up: find out why (signed out? removed from the server?).
            streamOpen = false
            stop?.()
            clearOffline()
            api.guild(guildId).then(
              () => {
                if (cancelled) return
                setConnection('offline')
                scheduleRetry()
              },
              (e: unknown) => !cancelled && classify(e),
            )
          },
        }
        openStream()
        watchdog = setInterval(checkAlive, WATCHDOG_MS)
        // Background tabs run timers rarely: check as soon as the page is looked at again.
        onVisibility = () => {
          if (document.visibilityState === 'visible' && !cancelled && streamOpen && now() - lastAlive > STALE_ON_VISIBLE_MS) reopen()
        }
        document.addEventListener('visibilitychange', onVisibility)
      })
      .catch((e: unknown) => !cancelled && classify(e))

    return () => {
      cancelled = true
      clearInterval(watchdog)
      if (onVisibility) document.removeEventListener('visibilitychange', onVisibility)
      clearOffline()
      clearTimeout(retryTimer)
      clearTimeout(liveTimer.current)
      stop?.()
    }
  }, [guildId, attempt, api, connect, now])

  // ---- smooth position while a track is playing ----
  const playing = player.current !== null && !player.paused
  useEffect(() => {
    if (!playing) return
    const id = setInterval(() => setClock(now()), POSITION_TICK_MS)
    return () => clearInterval(id)
  }, [playing, now])

  // ---- actions ----
  const run = useCallback(
    async <T,>(action: () => Promise<T>): Promise<T | undefined> => {
      try {
        return await action()
      } catch (e) {
        if (e instanceof ApiError) {
          if (e.block) setServerBlock(e.block)
          // The viewer's DJ status changed under them (DJ mode was switched on, or they lost the role): lock the
          // controls now rather than wait for the stream, and say why with the server's own words.
          if (e.code === 'dj_required') setDj(false)
          toast.error(e.message)
        } else {
          toast.error(msg.errors.unexpected)
        }
        return undefined
      }
    },
    [],
  )

  /** Brings back a cleared queue. Too late (410) is a plain message, not an error toast with server wording. */
  const undoClear = useCallback(
    async (undoToken: string) => {
      try {
        const { restored } = await api.clearUndo(guildId, undoToken)
        toast.success(msg.queue.restored(restored))
      } catch (e) {
        if (e instanceof ApiError && (e.status === 410 || e.code === 'undo_expired')) toast.error(msg.queue.undoTooLate)
        else await run(() => Promise.reject(e))
      }
    },
    [api, guildId, run],
  )

  /** Brings back the saved queue. 409 (already gone) is a short note, and the banner goes away either way. */
  const resumeSaved = useCallback(
    async (savedAt: string): Promise<number | undefined> => {
      try {
        const { restored } = await api.resumeSaved(guildId)
        setHiddenSaved(savedAt)
        toast.success(msg.resume.restored(restored))
        return restored
      } catch (e) {
        if (e instanceof ApiError && e.status === 409) {
          setHiddenSaved(savedAt)
          toast.message(msg.resume.gone)
          return undefined
        }
        return run(() => Promise.reject(e))
      }
    },
    [api, guildId, run],
  )

  const actions = useMemo(
    () => ({
      togglePause: () => run(() => (player.paused ? api.resume(guildId) : api.pause(guildId))),
      skip: () => run(() => api.skip(guildId)),
      stop: () => run(() => api.stop(guildId)),
      shuffle: () => run(() => api.shuffle(guildId)),
      setLoop: (mode: LoopMode) => run(() => api.setLoop(guildId, mode)),
      /** The switch moves at once; if the server refuses it goes back (and the failure is toasted). The stream confirms the real value. */
      setAutoplay: async (enabled: boolean) => {
        setPlayer((p) => ({ ...p, autoplay: enabled }))
        const stored = await run(() => api.setAutoplay(guildId, enabled))
        if (stored === undefined) setPlayer((p) => ({ ...p, autoplay: !enabled }))
        else setPlayer((p) => ({ ...p, autoplay: stored.autoplay }))
        return stored?.autoplay
      },
      /**
       * Turns the radio on, switches station, or (null) turns it off. Like autoplay, the capsule and the cards change at
       * once; if the server refuses (toasted) they go back. The stream confirms the real station.
       */
      setRadio: async (stationId: string | null) => {
        const before = latestRadio.current
        setPlayer((p) => ({ ...p, radio: stationId === null ? null : { stationId } }))
        const ok = await run(async () => {
          if (stationId === null) await api.stopRadio(guildId)
          else await api.startRadio(guildId, stationId)
          return true as const
        })
        if (ok === undefined) setPlayer((p) => ({ ...p, radio: before }))
        return ok
      },
      seek: (ms: number) => run(() => api.seek(guildId, ms)),
      /** The server decides: early in a track goes to the previous one, later restarts this one. */
      previous: () => run(() => api.previous(guildId)),
      resumeSaved,
      discardSaved: (savedAt: string) =>
        run(async () => {
          await api.discardSaved(guildId)
          setHiddenSaved(savedAt)
          return true as const
        }),
      /** One page of the play history. Like `search`: no toast, the page shows its own error; rejects with ApiError or AbortError. */
      history: (scope: HistoryScope, before?: string, signal?: AbortSignal): Promise<HistoryPage> =>
        api.history(guildId, { scope, before, limit: HISTORY_PAGE }, signal),
      /** The home page's rows. Like `history`: no toast, the page shows its own error; rejects with ApiError or AbortError. */
      home: (signal?: AbortSignal): Promise<HomeView> => api.home(guildId, signal),
      /** One ranking of the charts page. Like `history`: no toast, the page shows its own error; rejects with ApiError or AbortError. */
      charts: <K extends ChartKind>(kind: K, range: ChartRange, signal?: AbortSignal): Promise<ChartsView<K>> => api.charts(guildId, kind, range, signal),
      /** Adds a song of the ranking again, by url. Failures are toasted; resolves the result, or `undefined` on failure. */
      playChart: (url: string, placement?: Placement): Promise<PlayResult | undefined> => run(() => api.chartsPlay(guildId, url, placement)),
      /** Adds a history entry again. Failures are toasted; resolves the result, or `undefined` on failure. */
      playHistory: (entryId: string, placement?: Placement): Promise<PlayResult | undefined> => run(() => api.historyPlay(guildId, entryId, placement)),
      /** Queues a playlist (or one song of it). Failures are toasted (a 403 `blocked` also updates the permission state); resolves the result, or `undefined` on failure. */
      playPlaylist: (playlistId: string, opts?: PlaylistPlayOptions): Promise<PlayResult | undefined> => run(() => api.playlistPlay(guildId, playlistId, opts)),
      /** Queues the viewer's liked songs (or one song of them). */
      playFavorites: (opts?: PlaylistPlayOptions): Promise<PlayResult | undefined> => run(() => api.favoritesPlay(guildId, opts)),
      /**
       * `position` is 1-based within the upcoming queue; `trackId` lets the server verify it. Resolves `true` once the
       * server accepted it, `undefined` if it failed (already toasted, e.g. "queue changed" when the track is gone).
       */
      remove: (position: number, trackId?: string) =>
        run(async () => {
          await api.remove(guildId, position, trackId)
          return true as const
        }),
      /**
       * Moves an upcoming track: the one at `from` ends up at `to` (both 1-based). Like `remove`: no optimistic state here,
       * `true` once the server accepted it, `undefined` if it failed (already toasted).
       */
      move: (from: number, to: number, trackId?: string) =>
        run(async () => {
          await api.move(guildId, from, to, trackId)
          return true as const
        }),
      /**
       * Starts the upcoming track at `position` now, skipping the current one. Like `remove`: `true` once the server accepted
       * it, `undefined` if it failed (already toasted, e.g. "queue changed").
       */
      jump: (position: number, trackId: string) =>
        run(async () => {
          await api.jump(guildId, position, trackId)
          return true as const
        }),
      /**
       * Empties the upcoming queue and toasts how many went, with an Undo for a few seconds. Resolves the count, or
       * `undefined` if it failed (already toasted).
       */
      clear: () =>
        run(async () => {
          const result = await api.clear(guildId)
          if (result.cleared > 0) {
            const { undoToken } = result
            showToast(
              {
                message: msg.queue.cleared(result.cleared),
                tone: 'success',
                action: undoToken === null ? undefined : { label: msg.queue.undo, onAction: () => void undoClear(undoToken) },
              },
              CLEAR_UNDO_MS,
            )
          }
          return result.cleared
        }),
      /**
       * Adds a URL or query. Failures are toasted here; a success is not, because only the caller knows
       * whether it is one add (toast the track) or one of many (toast the total).
       */
      play: (query: string, placement?: Placement): Promise<PlayResult | undefined> => run(() => (placement ? api.play(guildId, query, placement) : api.play(guildId, query))),
      /**
       * Searches without toasting: the search UI shows its own inline errors, and a 429 carries its
       * wait time. Rejects with ApiError, or with the AbortError when `signal` is aborted.
       */
      search: (q: string, signal?: AbortSignal): Promise<SearchResult[]> => api.search(guildId, q, signal),
      /** The quiz ranking. Like `history`: no toast, the page shows its own error. */
      quizLeaderboard: (signal?: AbortSignal) => api.quizLeaderboard!(guildId, signal),
      /** Opens a quiz lobby. Failures are toasted; resolves the new game, or `undefined` on failure. */
      createQuiz: async (source: QuizSourceInput, settings: QuizSettings): Promise<QuizState | undefined> => {
        const made = await run(() => api.createQuiz!(guildId, { ...source, ...settings }))
        if (made) {
          setQuiz(made.quiz)
          setServerOffset(made.serverTime - now())
        }
        return made?.quiz
      },
      joinQuiz: () => run(() => api.joinQuiz!(guildId)),
      startQuiz: () => run(() => api.startQuiz!(guildId)),
      /** Host only: ends the game, or closes its results. */
      endQuiz: () => run(() => api.endQuiz!(guildId)),
      /** The pick shows at once; if the server refuses it (toasted) it goes away again. */
      answerQuiz: async (round: number, choice: number) => {
        setMyAnswer({ round, choice })
        const ok = await run(async () => {
          await api.answerQuiz!(guildId, round, choice)
          return true as const
        })
        if (ok === undefined) setMyAnswer((a) => (a?.round === round && a.choice === choice ? null : a))
        return ok
      },
      useQuizPowerup: async (round: number, powerup: QuizPowerup) => {
        const res = await run(() => api.useQuizPowerup!(guildId, round, powerup))
        if (res) {
          setMyQuizState((cur) => {
            const base: QuizViewerState = cur ?? {
              answer: null,
              remainingPowerups: ['double', 'eliminate', 'shield', 'peek'],
              roundPowerup: null,
              eliminated: [],
              peek: null,
              isDj: false,
            }
            return {
              ...base,
              remainingPowerups: base.remainingPowerups.filter((p) => p !== powerup),
              roundPowerup: powerup,
              eliminated: res.eliminated ?? base.eliminated,
              peek: res.peek ?? base.peek,
            }
          })
        }
        return res
      },
      submitQuizDjPlaylist: (playlistId: string) => run(() => api.submitQuizDjPlaylist!(guildId, playlistId)),
    }),
    [api, guildId, now, player.paused, run, undoClear, resumeSaved],
  )

  const block: ControlBlock = connection === 'offline' ? 'disconnected' : serverBlock
  const position = projectPosition(anchor, clock)

  return {
    status,
    error,
    guild,
    features,
    dj,
    liveActivity,
    player: { ...player, positionMs: position, resumable: player.resumable && player.resumable.savedAt !== hiddenSaved ? player.resumable : null },
    block,
    connection,
    offlineReason,
    quiz,
    /** Server time = Date.now() + this (ms). */
    serverOffset,
    /** The viewer's choice in the round being played, or null. */
    myQuizAnswer: quiz && myAnswer && myAnswer.round === quiz.round ? myAnswer.choice : null,
    myQuizState,
    retry: () => {
      setStatus('loading')
      setConnection('connected')
      setOfflineReason(undefined)
      setAttempt((n) => n + 1)
    },
    actions,
  }
}
