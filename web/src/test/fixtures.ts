import { vi } from 'vitest'
import type { FavoriteTrack, HomeView, OwnPlaylistSummary, PlaylistDetail, PlaylistTrack, SharedPlaylistSummary } from '@/api/client.ts'
import type { ChartTrack, Guild, PlayerState, Track } from '@/types.ts'

export function track(n = 1, overrides: Partial<Track> = {}): Track {
  return {
    id: `t${n}`,
    title: `Song ${n}`,
    url: `https://example.test/${n}`,
    durationMs: 231_000,
    requestedBy: { id: 'u1', name: 'Mei' },
    channel: `Channel ${n}`,
    ...overrides,
  }
}

export function playerState(overrides: Partial<PlayerState> = {}): PlayerState {
  return { current: track(1), positionMs: 42_000, paused: false, loop: 'off', volume: 100, queue: [track(2), track(3)], ...overrides }
}

export function guild(n = 1, overrides: Partial<Guild> = {}): Guild {
  return { id: `${n}`.repeat(18), name: `Guild ${n}`, ...overrides }
}

export function fakeActions() {
  return {
    togglePause: vi.fn(),
    skip: vi.fn(),
    previous: vi.fn(),
    shuffle: vi.fn(),
    setLoop: vi.fn(),
    setAutoplay: vi.fn(),
    seek: vi.fn(),
    remove: vi.fn(async () => true),
    move: vi.fn(async () => true),
    jump: vi.fn(async () => true),
    clear: vi.fn(async () => 2),
  }
}

export function playlist(n = 1, overrides: Partial<OwnPlaylistSummary> = {}): OwnPlaylistSummary {
  return {
    sharedGuildIds: [],
    id: `${n}`,
    name: `Playlist ${n}`,
    description: '',
    trackCount: 3,
    durationMs: 600_000,
    covers: [],
    createdAt: '2026-11-01T10:00:00.000Z',
    updatedAt: '2026-11-02T10:00:00.000Z',
    ...overrides,
  }
}

export function playlistTrack(n = 1, overrides: Partial<PlaylistTrack> = {}): PlaylistTrack {
  return { id: `${100 + n}`, title: `Song ${n}`, url: `https://example.test/${n}`, durationMs: 200_000, thumbnailUrl: '', addedAt: '2026-11-03T10:00:00.000Z', ...overrides }
}

export function favoriteTrack(n = 1, overrides: Partial<FavoriteTrack> = {}): FavoriteTrack {
  return { id: `${200 + n}`, title: `Liked ${n}`, url: `https://example.test/fav${n}`, durationMs: 180_000, thumbnailUrl: '', likedAt: '2026-11-20T10:00:00.000Z', ...overrides }
}

/** A playlist with `count` songs, Song 1..count. */
export function playlistDetail(n = 1, count = 3, overrides: Partial<PlaylistDetail> = {}): PlaylistDetail {
  const tracks = Array.from({ length: count }, (_, i) => playlistTrack(i + 1))
  return { ...playlist(n, { trackCount: count, durationMs: count * 200_000 }), tracks, ...overrides }
}

/** A playlist somebody else shared to the server. */
export function sharedPlaylist(n = 1, overrides: Partial<SharedPlaylistSummary> = {}): SharedPlaylistSummary {
  const { sharedGuildIds: _unused, ...summary } = playlist(n)
  return { ...summary, owner: { id: 'u9', name: 'Aiko' }, mine: false, ...overrides }
}

/** The home page's data: a shared playlist, an own one and two recent songs. */
export function chartTrack(n: number, overrides: Partial<ChartTrack> = {}): ChartTrack {
  return { rank: n, url: `https://example.test/c${n}`, title: `Chart Song ${n}`, durationMs: 200_000, plays: 10 - n, lastPlayedAt: '2026-11-20T10:00:00.000Z', ...overrides }
}

export function homeView(overrides: Partial<HomeView> = {}): HomeView {
  return {
    shared: [sharedPlaylist(11, { name: 'Night Chill' })],
    mine: [playlist(1, { name: 'Lofi' })],
    recent: [
      { id: 'h1', title: 'Recent One', url: 'https://example.test/r1', durationMs: 200_000, requestedBy: { id: 'u9', name: 'Aiko' }, playedAt: '2026-11-20T10:00:00.000Z' },
      { id: 'h2', title: 'Recent Two', url: 'https://example.test/r2', durationMs: 180_000, requestedBy: { id: 'u1', name: 'Mei' }, playedAt: '2026-11-20T09:00:00.000Z' },
    ],
    ...overrides,
  }
}
