/** UI-level models. A thin adapter will map the bot's REST/SSE payloads onto these in M5c. */

export interface Member {
  id: string
  name: string
  avatarUrl?: string
}

export interface Listener {
  id: string
  name: string
  avatarUrl?: string
  /** True only when DJ mode is enabled for the server and this member qualifies as a DJ. */
  dj: boolean
  /** Has at least one active web console stream open for this server. */
  inWeb: boolean
}

export interface Track {
  id: string
  title: string
  url: string
  /** 0 when unknown (e.g. some playlist entries). */
  durationMs: number
  requestedBy: Member
  thumbnailUrl?: string
  channel?: string
}

/** A queue saved by the server (restart, or the bot left an empty room) that can still be resumed. */
export interface Resumable {
  count: number
  title: string | null
  thumbnailUrl: string | null
  /** ISO time. */
  savedAt: string
}

export interface HistoryItem {
  id: string
  title: string
  url: string
  durationMs: number
  thumbnailUrl?: string
  requestedBy: Member
  /** ISO time the track started playing. */
  playedAt: string
}

export type HistoryScope = 'all' | 'mine'

export type ChartKind = 'tracks' | 'requesters'
export type ChartRange = 'week' | 'month' | 'all'

/** One song of the server's play ranking. Ties share a rank (1, 1, 3). */
export interface ChartTrack {
  rank: number
  url: string
  title: string
  thumbnailUrl?: string
  /** 0 when unknown. */
  durationMs: number
  plays: number
  /** ISO time. */
  lastPlayedAt: string
}

/** One person of the requester ranking. */
export interface ChartRequester {
  rank: number
  user: Member
  plays: number
  /** Total listening time of the plays whose length is known (ms). */
  listenedMs: number
}

export type LoopMode = 'off' | 'track' | 'queue'

export type RoomActivityKind = 'join' | 'leave' | 'play' | 'skip' | 'previous' | 'like'
export type RoomActivityPlacement = 'end' | 'next' | 'now'

export interface RoomActivity {
  id: string
  kind: RoomActivityKind
  actor: Member
  /** ISO timestamp. */
  at: string
  title?: string
  count?: number
  placement?: RoomActivityPlacement
  restarted?: boolean
}

export interface LiveRoomActivity {
  seq: number
  activity: RoomActivity
}

export interface PlayerState {
  current: Track | null
  positionMs: number
  paused: boolean
  loop: LoopMode
  /** Percent, 0..150. */
  volume: number
  /** The server's autoplay setting; a missing value (older server) means off. */
  autoplay?: boolean
  /** The station the server's radio plays (docs/features/radio.md); null or missing (older server) means off. */
  radio?: { stationId: string } | null
  queue: Track[]
  /** Members currently in the bot's voice channel (absent from servers older than M21). */
  listeners?: Listener[]
  /** Name of the bot's current voice channel, or null when disconnected (absent from older servers). */
  voiceChannelName?: string | null
  /** Recent room activities, newest first (absent from older servers). */
  roomActivities?: RoomActivity[]
  /** Set only while idle with a saved queue to bring back; a missing value (older server) means none. */
  resumable?: Resumable | null
}

/** A radio station (`GET /api/radio/stations`). */
export interface RadioStation {
  id: string
  name: { en: string; 'zh-TW': string }
  /** 2–3 `#rrggbb` colours: the station's own look (cards, capsule dot, full-screen background). */
  colors: string[]
  /** A Phosphor icon name; unknown names fall back to a radio icon. */
  icon: string
  /** False while the bot is still preparing its pool: starting it fails for now. */
  available: boolean
}

export type ConnectionState = 'connected' | 'reconnecting' | 'offline'

export interface Guild {
  id: string
  name: string
  iconUrl?: string
  /** Title currently playing there, if any (shown on the guild picker). */
  nowPlaying?: string
}

/** Why the viewer may look but not touch. `null` = full control. */
export type ControlBlock = null | 'join-voice' | 'other-channel' | 'disconnected'

export interface SearchResult {
  id: string
  title: string
  url: string
  durationMs: number
  channel: string
  thumbnailUrl?: string
}

/** Music quiz (docs/features/quiz.md): the public state of a server's game, as the bot sends it. */
export type QuizPhase = 'lobby' | 'countdown' | 'loading' | 'guessing' | 'reveal' | 'results'
export type QuizMode = 'intro' | 'chorus' | 'mixed'
export type QuizQuestionType = 'song' | 'artist'
export type QuizPowerup = 'double' | 'eliminate' | 'shield' | 'peek'
export interface QuizSettings {
  rounds: 5 | 10 | 15 | 20
  answerSeconds: 10 | 15 | 20 | 30
  mode: QuizMode
  questionType?: QuizQuestionType
}
export interface QuizChoice {
  title: string
  artist: string
  thumbnailUrl?: string
}
export interface QuizRevealTrack {
  title: string
  artist: string
  url: string
  thumbnailUrl: string
  durationMs: number
}
export interface QuizRoundSummary {
  track: QuizRevealTrack
  correctCount: number
  eligibleCount: number
  fastest: { userId: string; ms: number } | null
  djId?: string
}
export interface QuizAward {
  kind: 'gambler' | 'close_second' | 'best_dj'
  userId: string
  value: number
}
export interface QuizViewerState {
  answer: number | null
  remainingPowerups: QuizPowerup[]
  roundPowerup: QuizPowerup | null
  eliminated: number[]
  peek: number[] | null
  isDj: boolean
}
export interface QuizStanding extends Member {
  points: number
  streak: number
  /** Points of the last revealed round (may be negative for Double Down). */
  lastGain: number
  /** Answered the round being played. */
  answered: boolean
  djReady?: boolean
  djLabel?: string
}
export interface QuizState {
  id: string
  phase: QuizPhase
  hostId: string
  settings: QuizSettings
  sourceLabel: string
  djMode?: boolean
  /** Rounds this game plays (may shrink when the source runs short). */
  total: number
  /** Rounds prepared so far. */
  ready: number
  canStart: boolean
  /** 1-based; 0 before the first round. */
  round: number
  /** Server time (ms since epoch). */
  countdownEndsAt: number | null
  question: {
    choices: QuizChoice[]
    startedAt: number | null
    endsAt: number | null
    answered: number
    eligible: number
  } | null
  reveal: {
    correct: number
    track: QuizRevealTrack
    picks: string[][]
    gains: Record<string, number>
    powerups?: Record<string, QuizPowerup>
    djId?: string
  } | null
  results: {
    fastest: { userId: string; ms: number } | null
    longestStreak: { userId: string; streak: number } | null
    perfect: string[]
    tracks: QuizRevealTrack[]
    scoreHistory?: Record<string, number[]>
    rounds?: QuizRoundSummary[]
    awards?: QuizAward[]
  } | null
  /** Sorted by points, best first. */
  players: QuizStanding[]
}
/** One row of the server's all-time quiz ranking. */
export interface QuizLeader {
  rank: number
  user: Member
  games: number
  wins: number
  points: number
  rounds: number
  correct: number
  /** Average time of the correct answers (ms); null without any. */
  avgCorrectMs: number | null
  bestStreak: number
}
