import type { Listener, PlayerState, QuizQuestionType, QuizState, RoomActivity } from '@/types.ts'
import type { ServerBlock } from './client.ts'

export interface StateEvent {
  state: PlayerState
  block: ServerBlock
  /** Present when the server includes the viewer's DJ status with the state. */
  dj?: boolean
  serverTime: number
}

export interface TickEvent {
  positionMs: number
  paused: boolean
  serverTime: number
}

/** `access`: this viewer's own permissions changed (they joined or left a voice channel, or DJ mode or their DJ role changed). */
export interface AccessEvent {
  block: ServerBlock
  /** The viewer may use the DJ-only controls; missing means unchanged. */
  dj?: boolean
}

/** `listeners`: the voice channel's listeners list changed (someone joined/left voice, opened/closed web, or DJ status changed). */
export interface ListenersEvent {
  listeners: Listener[]
  voiceChannelName?: string | null
}

/** `activity`: a live room event (member join/leave, track queue/skip/previous, or like). */
export interface ActivityEvent {
  activity: RoomActivity
}

/** `quiz`: the server's music quiz changed (null: there is no game any more). Sent on connect too while one exists. */
export interface QuizEvent {
  quiz: QuizState | null
  serverTime: number
}

/** `replaced`: the server closed this stream because the user opened too many others; do not reconnect on your own. */
export type NoticeEvent =
  | { kind: 'trackError'; title: string }
  /** YouTube refuses the music server for a while: playback stopped, the queue is kept. */
  | { kind: 'youtubeBlocked' }
  | { kind: 'stale' }
  | { kind: 'revoked' }
  | { kind: 'replaced' }
  /** A quiz lobby closed because its source has too few songs to ask about with its settings. */
  | { kind: 'quizNotEnough'; questionType: QuizQuestionType }

export interface StreamHandlers {
  onState: (e: StateEvent) => void
  onTick: (e: TickEvent) => void
  onAccess: (e: AccessEvent) => void
  onListeners?: (e: ListenersEvent) => void
  onActivity?: (e: ActivityEvent) => void
  onQuiz?: (e: QuizEvent) => void
  onNotice: (e: NoticeEvent) => void
  /** The connection is up (first connect or after a reconnect). */
  onOpen: () => void
  /** The connection dropped and the browser is retrying. */
  onReconnecting: () => void
  /** The browser gave up (e.g. the server answered 401/404): the caller should re-check access. */
  onClosed: () => void
  /** Something arrived (any event, including the server's periodic `ping`, or the connection opened). */
  onAlive?: () => void
}

/** Minimal EventSource surface, so tests can substitute a fake. */
export interface EventSourceLike {
  readyState: number
  onopen: ((ev: Event) => void) | null
  onerror: ((ev: Event) => void) | null
  addEventListener(type: string, listener: (ev: MessageEvent) => void): void
  close(): void
}

export const READY_CLOSED = 2

/** Subscribe to a guild's live stream. Returns a function that closes it. */
export function connectStream(
  guildId: string,
  handlers: StreamHandlers,
  createSource: (url: string) => EventSourceLike = (url) => new EventSource(url, { withCredentials: true }) as unknown as EventSourceLike,
): () => void {
  const es = createSource(`/api/g/${encodeURIComponent(guildId)}/events`)

  const on = <T>(type: string, fn: (data: T) => void) =>
    es.addEventListener(type, (ev) => {
      handlers.onAlive?.()
      try {
        fn(JSON.parse(ev.data as string) as T)
      } catch {
        /* a malformed event must never break the stream */
      }
    })

  on<StateEvent>('state', handlers.onState)
  on<TickEvent>('tick', handlers.onTick)
  on<AccessEvent>('access', handlers.onAccess)
  on<ListenersEvent>('listeners', (e) => handlers.onListeners?.(e))
  on<ActivityEvent>('activity', (e) => handlers.onActivity?.(e))
  on<QuizEvent>('quiz', (e) => handlers.onQuiz?.(e))
  on<NoticeEvent>('notice', handlers.onNotice)
  on('ping', () => undefined) // only proves the stream is alive (see onAlive)

  es.onopen = () => {
    handlers.onAlive?.()
    handlers.onOpen()
  }
  es.onerror = () => {
    // EventSource retries by itself (the server sends `retry: 3000`) unless the response was
    // an error status, in which case it closes for good.
    if (es.readyState === READY_CLOSED) handlers.onClosed()
    else handlers.onReconnecting()
  }

  return () => es.close()
}
