import { currentLocale, msg } from '@/i18n/index.ts'
import type {
  ChartKind,
  ChartRange,
  ChartRequester,
  ChartTrack,
  Guild,
  HistoryItem,
  HistoryScope,
  LoopMode,
  Member,
  PlayerState,
  QuizLeader,
  QuizPowerup,
  QuizSettings,
  QuizState,
  QuizViewerState,
  RadioStation,
  SearchResult,
  Track,
} from '@/types.ts'

/** What the viewer is not allowed to do, as decided by the server (see bot/src/web/permissions.ts). */
export type ServerBlock = 'join-voice' | 'other-channel' | null

/** Section identifiers on a server's home page (M19). */
export type HomeSectionId = 'radio' | 'quiz' | 'favorites' | 'shared' | 'mine' | 'charts' | 'recent'

/** The viewer's own preferences, kept on the server so they follow them to another browser. */
export interface Prefs {
  theme: 'system' | 'light' | 'dark'
  locale: 'system' | 'en' | 'zh-TW'
  /** Whether the full-screen player's up-next panel starts open. */
  upNextOpen: boolean
  /** Full-screen background style, intensity (0..100) and speed (0..300, 100 = 1x). Missing on a server older than M17. */
  fxStyle?: 'classic' | 'soft' | 'aurora' | 'neon' | 'film' | 'liquid'
  fxIntensity?: number
  fxSpeed?: number
  /** Custom row order and hidden rows on the home page. Missing on a server older than M19. */
  homeOrder?: HomeSectionId[]
  homeHidden?: HomeSectionId[]
  /** Whether liking the current track emits a live room activity (missing on older servers). */
  shareLikeActivity?: boolean
}

export interface Me {
  id: string
  name: string
  avatarUrl?: string
  /** Missing on an older server: preferences then stay in this browser only. */
  prefs?: Prefs
  /** The bot's owner: may open the System tab of the settings. */
  owner?: boolean
}

/** A server's settings (set by whoever has Manage Server there). */
export interface GuildSettings {
  /** DJ mode: only DJs (and the manager) may use the restricted controls. */
  djEnabled: boolean
  djRoleId: string | null
  autoplay: boolean
  /** Percent, 0..150: the guild volume. Applied when the bot joins, and at once when changed while it is in voice. */
  defaultVolume: number
  /** Seconds alone in the voice channel before the bot leaves, 60..3600. */
  idleLeaveSeconds: number
  loudnorm: boolean
  /** Show the requester ranking on the charts page. */
  showRequesterChart: boolean
}

export interface GuildRole {
  id: string
  name: string
  /** Discord colour as an integer (0 = none). */
  color: number
}

export interface GuildSettingsView {
  settings: GuildSettings
  /** The viewer has Manage Server there; without it the settings are read-only. */
  canEdit: boolean
  roles: GuildRole[]
}

export interface AdminLimits {
  maxQueue: number
  maxTrackMinutes: number
  maxPlaylistTracks: number
  /** Playlists one person may have (1..1000). */
  maxPlaylists: number
  /** Songs in one playlist (1..5000). */
  maxPlaylistSize: number
}

export interface AdminDefaults {
  idleLeaveSeconds: number
  defaultVolume: number
}

export interface AdminGuild {
  id: string
  name: string
  iconUrl?: string
  memberCount: number
  connected: boolean
  nowPlaying?: string
}

export interface AdminView {
  info: { botVersion: string; musicVersion: string; ytdlpVersion: string; spotify: boolean; commandScope: 'guild' | 'global' }
  limits: AdminLimits
  defaults: AdminDefaults
  guilds: AdminGuild[]
}

export interface GuildView {
  guild: Guild
  block: ServerBlock
  /** May use the DJ-only controls. Missing (an older server) counts as yes. */
  dj?: boolean
  state: PlayerState
  /** Optional server features; an older server omits it, which means everything is off. */
  features?: GuildFeatures
}

export interface GuildFeatures {
  spotify: boolean
  /** The bot fetches synced lyrics (LYRICS_ENABLED); off hides the lyrics tab. */
  lyrics: boolean
}

export type LyricsSource = 'lrclib' | 'youtube'

export interface LyricsSourceOption {
  source: LyricsSource
  lang?: string
  label: string
}

export interface LyricsQueryOptions {
  source?: LyricsSource
  lang?: string
}

/** Answer of `GET /api/g/:id/lyrics` (bot/src/web/types.ts `WebLyrics`). A reported song shows up as `none`. */
export interface Lyrics {
  trackId: string
  /** The track's url: ids restart with the music server, so a viewer checks both. */
  url: string
  status: 'synced' | 'plain' | 'instrumental' | 'none'
  lines?: { timeMs: number; text: string }[]
  plain?: string
  match?: { trackName: string; artistName: string }
  source?: LyricsSource
  lang?: string
  available?: LyricsSourceOption[]
}

/** Where an added track goes: the end of the queue (default), right after the current one, or playing at once. */
export type Placement = 'end' | 'next' | 'now'

export interface ClearResult {
  cleared: number
  /** Pass to `clearUndo` within a few seconds; null when there was nothing to bring back. */
  undoToken: string | null
}

export interface PlayResult {
  track: Track
  /** 0 = starts now, otherwise the 1-based queue position. */
  position: number
  added: number
  skipped: number
  playlistTitle?: string
}

/** A user's playlist without its songs. Ids are decimal strings; times are ISO. */
export interface PlaylistSummary {
  id: string
  name: string
  description: string
  trackCount: number
  durationMs: number
  /** Thumbnails of the first 4 songs (the ones without a thumbnail are left out). */
  covers: string[]
  createdAt: string
  updatedAt: string
}

/** What the owner gets back: also names the servers the playlist is shared to (ids). */
export interface OwnPlaylistSummary extends PlaylistSummary {
  sharedGuildIds: string[]
}

/** A playlist (or liked songs collection) somebody shared to a server (the viewer's own ones included, `mine`). */
export interface SharedPlaylistSummary extends PlaylistSummary {
  kind?: 'playlist' | 'favorites'
  owner: Member
  mine: boolean
}

export interface PlaylistTrack {
  id: string
  title: string
  url: string
  durationMs: number
  /** Empty when the song has none. */
  thumbnailUrl: string
  /** ISO time. */
  addedAt: string
}

export interface PlaylistDetail extends OwnPlaylistSummary {
  tracks: PlaylistTrack[]
}

export interface SharedPlaylistDetail extends SharedPlaylistSummary {
  tracks: PlaylistTrack[]
}

/** Answer of `GET /api/g/:id/home`: one list per row of the home page (later milestones add rows). */
export interface HomeView {
  shared: SharedPlaylistSummary[]
  mine: OwnPlaylistSummary[]
  recent: HistoryItem[]
  /** The week's top 10 songs (absent from servers older than M15). */
  charts?: ChartTrack[]
  /** Up to the 12 newest liked songs (absent from servers older than M18). */
  favorites?: FavoriteTrack[]
}

/** One liked song in the viewer's personal favorites (M18). */
export interface FavoriteTrack {
  id: string
  title: string
  url: string
  durationMs: number
  thumbnailUrl: string
  likedAt: string
}

export interface FavoritesView {
  trackCount: number
  durationMs: number
  covers: string[]
  /** Guilds (ids) whose members can see and play the viewer's liked songs. */
  sharedGuildIds?: string[]
  /** Newest liked first. */
  tracks: FavoriteTrack[]
  limit: number
}

export interface LikeResult {
  track: FavoriteTrack
  added: boolean
}

export interface PlaylistLimits {
  maxPlaylists: number
  maxPlaylistSize: number
}

export interface PlaylistsView {
  /** Most recently updated first. */
  playlists: OwnPlaylistSummary[]
  limits: PlaylistLimits
}

/** A song as it is stored in a playlist. */
export interface TrackInput {
  title: string
  url: string
  durationMs: number
  thumbnailUrl: string
  searchQuery?: string
}

export interface AddTracksResult {
  added: number
  /** Left out because the playlist is full, or the source had nothing playable. */
  skipped: number
  /** Already in the playlist (compared by URL). */
  duplicates: number
  playlist: OwnPlaylistSummary
}

export interface ImportResult {
  playlist: OwnPlaylistSummary
  added: number
  skipped: number
  duplicates: number
}

/** What to add from a playlist: the end of the queue (default), right after the current song, or playing at once; shuffled; or one song. */
export interface PlaylistPlayOptions {
  placement?: Placement
  shuffle?: boolean
  trackId?: string
}

export interface HistoryPage {
  items: HistoryItem[]
  /** Pass as `before` for the next (older) page; null at the end. */
  nextBefore: string | null
}

/** Answer of `GET /api/g/:id/charts` for `kind=tracks`: `requestersEnabled` says whether the requester ranking is on for this server. */
export interface ChartTracksView {
  items: ChartTrack[]
  requestersEnabled: boolean
}

/** Answer for `kind=requesters` (404 `disabled` when the server turned the ranking off). */
export interface ChartRequestersView {
  items: ChartRequester[]
}

export type ChartsView<K extends ChartKind = ChartKind> = K extends 'tracks' ? ChartTracksView : ChartRequestersView

/** Where a new quiz game takes its songs from (`POST /api/g/:id/quiz`). */
export type QuizSourceInput =
  | { source: 'server' }
  | { source: 'radio'; stationId: string }
  | { source: 'playlist'; playlistId: string }
  | { source: 'url'; url: string }
  | { source: 'dj' }

/** `GET /api/g/:id/quiz`: the game (null when there is none), the viewer's private state, and the server's clock. */
export interface QuizView {
  quiz: QuizState | null
  myAnswer: number | null
  myState?: QuizViewerState | null
  serverTime: number
}

export class ApiError extends Error {
  readonly status: number
  readonly code: string
  readonly block?: Exclude<ServerBlock, null>
  /** From the `Retry-After` header of a 429: how many seconds to wait. */
  readonly retryAfterSec?: number
  /** The rest of the error body (for example the per-source `results` of a 422 `no_playable_source`). */
  readonly detail?: Record<string, unknown>

  constructor(status: number, code: string, message: string, block?: Exclude<ServerBlock, null>, retryAfterSec?: number, detail?: Record<string, unknown>) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.block = block
    this.retryAfterSec = retryAfterSec
    this.detail = detail
  }
}

type LoopWire = 'LOOP_OFF' | 'LOOP_TRACK' | 'LOOP_QUEUE'
const LOOP_WIRE: Record<LoopMode, LoopWire> = { off: 'LOOP_OFF', track: 'LOOP_TRACK', queue: 'LOOP_QUEUE' }

/** Thin typed wrapper over the bot's REST API. Cookies are same-origin, so no tokens live in JS. */
export function createApi(fetchImpl: typeof fetch = (...args) => fetch(...args)) {
  async function request<T>(method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
    let res: Response
    try {
      res = await fetchImpl(path, {
        method,
        credentials: 'same-origin',
        // The bot words its error messages in the language named here.
        headers: { 'Accept-Language': currentLocale(), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal,
      })
    } catch (e) {
      // A cancelled request is not a failure: callers that pass a signal expect the abort itself.
      if (signal?.aborted) throw e
      throw new ApiError(0, 'network', msg.errors.network)
    }

    if (res.status === 204) return undefined as T
    const text = await res.text()
    let data: unknown
    try {
      data = text ? JSON.parse(text) : undefined
    } catch {
      data = undefined
    }
    if (!res.ok) {
      const e = (data ?? {}) as { error?: string; message?: string; block?: Exclude<ServerBlock, null> }
      const wait = Number(res.headers.get('retry-after'))
      throw new ApiError(res.status, e.error ?? 'failed', e.message ?? msg.errors.unexpected, e.block, Number.isFinite(wait) && wait > 0 ? Math.ceil(wait) : undefined, data && typeof data === 'object' ? (data as Record<string, unknown>) : undefined)
    }
    return data as T
  }

  const g = (id: string) => `/api/g/${encodeURIComponent(id)}`

  return {
    me: () => request<Me>('GET', '/api/me'),
    guilds: () => request<Guild[]>('GET', '/api/guilds'),
    guild: (id: string) => request<GuildView>('GET', g(id)),
    /** Pass a signal to cancel: an aborted request rejects with the browser's AbortError, not an ApiError. */
    search: (id: string, q: string, signal?: AbortSignal) => request<SearchResult[]>('GET', `${g(id)}/search?q=${encodeURIComponent(q)}`, undefined, signal),
    play: (id: string, query: string, placement?: Placement) =>
      request<PlayResult>('POST', `${g(id)}/play`, placement === undefined || placement === 'end' ? { query } : { query, placement }),
    pause: (id: string) => request<void>('POST', `${g(id)}/pause`),
    resume: (id: string) => request<void>('POST', `${g(id)}/resume`),
    skip: (id: string) => request<void>('POST', `${g(id)}/skip`),
    stop: (id: string) => request<void>('POST', `${g(id)}/stop`),
    shuffle: (id: string) => request<void>('POST', `${g(id)}/shuffle`),
    setLoop: (id: string, mode: LoopMode) => request<void>('POST', `${g(id)}/loop`, { mode: LOOP_WIRE[mode] }),
    /** Turns autoplay on or off for the server (the same setting as Settings, but a playback control like loop). Resolves what the server stored. */
    setAutoplay: (id: string, enabled: boolean) => request<{ autoplay: boolean }>('POST', `${g(id)}/autoplay`, { enabled }),
    /** The radio stations this bot has (the same for every server). */
    radioStations: (signal?: AbortSignal) => request<{ stations: RadioStation[] }>('GET', '/api/radio/stations', undefined, signal),
    /** Turns the server's radio on, or switches station. */
    startRadio: (id: string, stationId: string) => request<{ stationId: string }>('PUT', `${g(id)}/radio`, { stationId }),
    /** Turns the server's radio off: the song playing goes on, the radio's next one goes. */
    stopRadio: (id: string) => request<void>('DELETE', `${g(id)}/radio`),
    seek: (id: string, positionMs: number) => request<void>('POST', `${g(id)}/seek`, { positionMs: Math.round(positionMs) }),
    /** `trackId` lets the server catch a stale `position` (the queue changed under us) instead of removing a neighbour. */
    remove: (id: string, position: number, trackId?: string) => request<void>('POST', `${g(id)}/remove`, trackId === undefined ? { position } : { position, trackId }),
    /** Reorder the upcoming queue: the track at `from` ends up at `to` (both 1-based). `trackId` lets the server catch a stale `from`. */
    move: (id: string, from: number, to: number, trackId?: string) => request<void>('POST', `${g(id)}/move`, trackId === undefined ? { from, to } : { from, to, trackId }),
    /** Empties the upcoming queue (the track playing stays). */
    clear: (id: string) => request<ClearResult>('POST', `${g(id)}/clear`, {}),
    /** Puts back what `clear` removed; rejects with a 410 `undo_expired` ApiError when it is too late. */
    clearUndo: (id: string, undoToken: string) => request<{ restored: number }>('POST', `${g(id)}/clear/undo`, { undoToken }),
    /** Starts the upcoming track at 1-based `position` now (the current one is skipped). 409 `queue_changed` when `trackId` is no longer there. */
    jump: (id: string, position: number, trackId: string) => request<void>('POST', `${g(id)}/jump`, { position, trackId }),
    /** Spotify-style: early in a track goes to the previous one of this session, later restarts the current one (the server decides). */
    previous: (id: string) => request<{ restarted: boolean }>('POST', `${g(id)}/previous`, {}),
    /** Brings back the saved queue; 409 `nothing_saved` when it is gone, 403 `blocked` when the viewer is not in voice. */
    resumeSaved: (id: string) => request<{ restored: number }>('POST', `${g(id)}/saved/resume`, {}),
    discardSaved: (id: string) => request<void>('POST', `${g(id)}/saved/discard`, {}),
    history: (id: string, opts: { scope: HistoryScope; before?: string; limit?: number }, signal?: AbortSignal) => {
      const q = new URLSearchParams({ scope: opts.scope })
      if (opts.before) q.set('before', opts.before)
      if (opts.limit) q.set('limit', String(opts.limit))
      return request<HistoryPage>('GET', `${g(id)}/history?${q}`, undefined, signal)
    },
    historyPlay: (id: string, entryId: string, placement?: Placement) =>
      request<PlayResult>('POST', `${g(id)}/history/${encodeURIComponent(entryId)}/play`, placement === undefined || placement === 'end' ? {} : { placement }),
    /** The server's rankings; the requester one answers 404 `disabled` when the server turned it off. */
    charts: <K extends ChartKind>(id: string, kind: K, range: ChartRange, signal?: AbortSignal) =>
      request<ChartsView<K>>('GET', `${g(id)}/charts?${new URLSearchParams({ kind, range })}`, undefined, signal),
    /** Adds a song from the ranking again (the server looks it up by url). */
    chartsPlay: (id: string, url: string, placement?: Placement) =>
      request<PlayResult>('POST', `${g(id)}/charts/play`, placement === undefined || placement === 'end' ? { url } : { url, placement }),
    // ---- music quiz (docs/features/quiz.md) ----
    quiz: (id: string) => request<QuizView>('GET', `${g(id)}/quiz`),
    /** Opens a lobby (201). 409 `quiz_exists`, 422 `quiz_not_enough` / `nothing_found`, 403 `dj_required` with something queued. */
    createQuiz: (id: string, body: QuizSourceInput & Partial<QuizSettings>) => request<{ quiz: QuizState; serverTime: number }>('POST', `${g(id)}/quiz`, body),
    joinQuiz: (id: string) => request<void>('POST', `${g(id)}/quiz/join`, {}),
    startQuiz: (id: string) => request<void>('POST', `${g(id)}/quiz/start`, {}),
    answerQuiz: (id: string, round: number, choice: number) => request<void>('POST', `${g(id)}/quiz/answer`, { round, choice }),
    useQuizPowerup: (id: string, round: number, powerup: QuizPowerup) =>
      request<{ eliminated?: number[]; peek?: number[] }>('POST', `${g(id)}/quiz/powerup`, { round, powerup }),
    submitQuizDjPlaylist: (id: string, playlistId: string) => request<void>('POST', `${g(id)}/quiz/dj-playlist`, { playlistId }),
    /** Host only: ends the game (or closes the results). */
    endQuiz: (id: string) => request<void>('DELETE', `${g(id)}/quiz`),
    quizLeaderboard: (id: string, signal?: AbortSignal) => request<{ items: QuizLeader[] }>('GET', `${g(id)}/quiz/leaderboard`, undefined, signal),
    // ---- playlists: the viewer's own, the same in every server ----
    playlists: () => request<PlaylistsView>('GET', '/api/playlists'),
    playlist: (id: string) => request<PlaylistDetail>('GET', `/api/playlists/${encodeURIComponent(id)}`),
    createPlaylist: (name: string, description?: string) => request<OwnPlaylistSummary>('POST', '/api/playlists', description === undefined ? { name } : { name, description }),
    /** Copies a link's songs once into a new playlist (422 `nothing_found` when there is nothing to add). `name` defaults to the source's title. */
    importPlaylist: (url: string, name?: string) => request<ImportResult>('POST', '/api/playlists/import', name ? { url, name } : { url }),
    updatePlaylist: (id: string, patch: { name?: string; description?: string }) => request<OwnPlaylistSummary>('PATCH', `/api/playlists/${encodeURIComponent(id)}`, patch),
    deletePlaylist: (id: string) => request<void>('DELETE', `/api/playlists/${encodeURIComponent(id)}`),
    duplicatePlaylist: (id: string) => request<OwnPlaylistSummary>('POST', `/api/playlists/${encodeURIComponent(id)}/duplicate`, {}),
    /** Adds songs at the end: `tracks` as they are, or `url` to read a link (409 `playlist_full` when nothing fit). */
    addPlaylistTracks: (id: string, source: { tracks: TrackInput[] } | { url: string }) => request<AddTracksResult>('POST', `/api/playlists/${encodeURIComponent(id)}/tracks`, source),
    removePlaylistTrack: (id: string, trackId: string) => request<void>('DELETE', `/api/playlists/${encodeURIComponent(id)}/tracks/${encodeURIComponent(trackId)}`),
    /** The song `trackId` ends up at 1-based position `to` (clamped). */
    movePlaylistTrack: (id: string, trackId: string, to: number) => request<void>('POST', `/api/playlists/${encodeURIComponent(id)}/move`, { trackId, to }),
    /** The current song plus the upcoming ones, as a new playlist. Needs only to see the server, not to control it. 409 `queue_empty`. */
    playlistFromQueue: (guildId: string, name: string) => request<OwnPlaylistSummary>('POST', `${g(guildId)}/playlists/from-queue`, { name }),
    /** Queues a playlist (or one song of it, with `trackId`). Same result as `play`; needs control of the player. */
    playlistPlay: (guildId: string, id: string, opts: PlaylistPlayOptions = {}) => {
      const { placement, shuffle, trackId } = opts
      return request<PlayResult>('POST', `${g(guildId)}/playlists/${encodeURIComponent(id)}/play`, {
        ...(placement && placement !== 'end' ? { placement } : {}),
        ...(shuffle ? { shuffle: true } : {}),
        ...(trackId !== undefined ? { trackId } : {}),
      })
    },
    /** Replaces the set of servers a playlist is shared to (`[]` unshares). 400 `bad_guild` for a server the viewer and the bot do not share. */
    setPlaylistShares: (id: string, guildIds: string[]) => request<{ guildIds: string[] }>('PUT', `/api/playlists/${encodeURIComponent(id)}/shares`, { guildIds }),
    /** Playlists members shared to this server, the viewer's own included (`mine`), newest update first. */
    sharedPlaylists: (guildId: string, signal?: AbortSignal) => request<{ playlists: SharedPlaylistSummary[] }>('GET', `${g(guildId)}/shared-playlists`, undefined, signal),
    /** One of them with its songs; 404 `not_found` when it is not shared to this server (any more). */
    sharedPlaylist: (guildId: string, id: string, signal?: AbortSignal) => request<SharedPlaylistDetail>('GET', `${g(guildId)}/shared-playlists/${encodeURIComponent(id)}`, undefined, signal),
    /** Copies it into the viewer's own playlists (409 `playlist_limit` at the limit). `skipped`: songs that did not fit. */
    copySharedPlaylist: (guildId: string, id: string) => request<OwnPlaylistSummary & { skipped: number }>('POST', `${g(guildId)}/shared-playlists/${encodeURIComponent(id)}/copy`, {}),
    /** The home page's rows in one request. */
    home: (guildId: string, signal?: AbortSignal) => request<HomeView>('GET', `${g(guildId)}/home`, undefined, signal),
    // ---- favorites: the viewer's own liked songs (M18) ----
    favorites: (signal?: AbortSignal) => request<FavoritesView>('GET', '/api/favorites', undefined, signal),
    likeTrack: (track: TrackInput) => request<LikeResult>('POST', '/api/favorites', track),
    unlikeTrack: (url: string) => request<void>('POST', '/api/favorites/remove', { url }),
    setFavoritesShares: (guildIds: string[]) => request<{ guildIds: string[] }>('PUT', '/api/favorites/shares', { guildIds }),
    favoritesPlay: (guildId: string, opts: PlaylistPlayOptions = {}) => {
      const { placement, shuffle, trackId } = opts
      return request<PlayResult>('POST', `${g(guildId)}/favorites/play`, {
        ...(placement && placement !== 'end' ? { placement } : {}),
        ...(shuffle ? { shuffle: true } : {}),
        ...(trackId !== undefined ? { trackId } : {}),
      })
    },
    /** Saves a subset of the viewer's preferences (204). */
    putPrefs: (prefs: Partial<Prefs>) => request<void>('PUT', '/api/me/prefs', prefs),
    getSettings: (id: string) => request<GuildSettingsView>('GET', `${g(id)}/settings`),
    /** Saves a subset of a server's settings; 403 `forbidden` without Manage Server. Resolves the settings as stored. */
    putSettings: (id: string, patch: Partial<GuildSettings>) => request<{ settings: GuildSettings }>('PUT', `${g(id)}/settings`, patch),
    /** Owner only (403 otherwise). */
    admin: () => request<AdminView>('GET', '/api/admin'),
    putAdminSettings: (body: { limits?: Partial<AdminLimits>; defaults?: Partial<AdminDefaults> }) =>
      request<{ limits: AdminLimits; defaults: AdminDefaults }>('PUT', '/api/admin/settings', body),
    adminStop: (id: string) => request<void>('POST', `/api/admin/guilds/${encodeURIComponent(id)}/stop`),
    adminLeave: (id: string) => request<void>('POST', `/api/admin/guilds/${encodeURIComponent(id)}/leave`),
    /** Lyrics of the track playing now. 409 `track_changed` when `trackId` is not it; 404 `nothing_playing` / `lyrics_disabled`; 504 `lyrics_timeout` and 502 `lyrics_failed` can be retried. */
    lyrics: (id: string, trackId: string, opts?: LyricsQueryOptions, signal?: AbortSignal) => {
      const params = [`trackId=${encodeURIComponent(trackId)}`]
      if (opts?.source) params.push(`source=${encodeURIComponent(opts.source)}`)
      if (opts?.lang) params.push(`lang=${encodeURIComponent(opts.lang)}`)
      return request<Lyrics>('GET', `${g(id)}/lyrics?${params.join('&')}`, undefined, signal)
    },
    /** Marks the lyrics of the playing track as wrong: the bot stops showing them for that song (204). */
    reportLyrics: (id: string, trackId: string, opts?: LyricsQueryOptions) =>
      request<void>('POST', `${g(id)}/lyrics/report`, {
        trackId,
        ...(opts?.source ? { source: opts.source } : {}),
        ...(opts?.lang ? { lang: opts.lang } : {}),
      }),
    logout: () => request<void>('POST', '/auth/logout'),
  }
}

export type Api = ReturnType<typeof createApi>
export const api: Api = createApi()
