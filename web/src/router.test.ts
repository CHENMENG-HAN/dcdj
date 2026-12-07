import { describe, expect, it } from 'vitest'
import { chartsPath, favoritesPath, guildPath, historyPath, parseRoute, playlistPath, playlistsPath, queuePath, quizPath, searchPath, settingsPath, sharedPlaylistPath } from './router.ts'

describe('parseRoute', () => {
  it('recognises the home and guild routes', () => {
    expect(parseRoute('/')).toEqual({ name: 'home' })
    expect(parseRoute('/g/123456789012345678')).toEqual({ name: 'guild-home', guildId: '123456789012345678' })
    expect(parseRoute('/g/123456789012345678/')).toEqual({ name: 'guild-home', guildId: '123456789012345678' })
  })

  it('recognises the queue page of a guild at /g/:id/queue', () => {
    expect(parseRoute('/g/123456789012345678/queue')).toEqual({ name: 'guild', guildId: '123456789012345678' })
    expect(parseRoute('/g/123456789012345678/queue/')).toEqual({ name: 'guild', guildId: '123456789012345678' })
    expect(parseRoute(queuePath('123456789012345678'))).toEqual({ name: 'guild', guildId: '123456789012345678' })
    expect(parseRoute('/g/123456789012345678/queue/more')).toEqual({ name: 'not-found' })
  })

  it('recognises a playlist shared to a guild', () => {
    const g = '123456789012345678'
    expect(parseRoute(`/g/${g}/shared/42`)).toEqual({ name: 'guild-shared-playlist', guildId: g, playlistId: '42' })
    expect(parseRoute(`/g/${g}/shared/42/`)).toEqual({ name: 'guild-shared-playlist', guildId: g, playlistId: '42' })
    expect(parseRoute(sharedPlaylistPath(g, '42'))).toEqual({ name: 'guild-shared-playlist', guildId: g, playlistId: '42' })
    expect(parseRoute(`/g/${g}/shared/fav:222222222222222222`)).toEqual({ name: 'guild-shared-playlist', guildId: g, playlistId: 'fav:222222222222222222' })
    for (const bad of [`/g/${g}/shared`, `/g/${g}/shared/abc`, `/g/${g}/shared/1/2`, `/g/${g}/shared/1234567890123456`, `/g/${g}/shared/fav:123`]) expect(parseRoute(bad)).toEqual({ name: 'not-found' })
  })

  it('recognises the search page of a guild, keeping /g/:id as the home', () => {
    expect(parseRoute('/g/123456789012345678/search')).toEqual({ name: 'guild-search', guildId: '123456789012345678' })
    expect(parseRoute('/g/123456789012345678/search/')).toEqual({ name: 'guild-search', guildId: '123456789012345678' })
    expect(parseRoute('/g/123456789012345678')).toEqual({ name: 'guild-home', guildId: '123456789012345678' })
  })

  it('recognises the history page of a guild', () => {
    expect(parseRoute('/g/123456789012345678/history')).toEqual({ name: 'guild-history', guildId: '123456789012345678' })
    expect(parseRoute('/g/123456789012345678/history/')).toEqual({ name: 'guild-history', guildId: '123456789012345678' })
    expect(parseRoute(historyPath('123456789012345678'))).toEqual({ name: 'guild-history', guildId: '123456789012345678' })
    expect(parseRoute('/g/123456789012345678/history/more')).toEqual({ name: 'not-found' })
  })

  it('recognises the quiz page of a guild', () => {
    expect(parseRoute('/g/123456789012345678/quiz')).toEqual({ name: 'guild-quiz', guildId: '123456789012345678' })
    expect(parseRoute(quizPath('123456789012345678'))).toEqual({ name: 'guild-quiz', guildId: '123456789012345678' })
  })

  it('recognises the charts page of a guild', () => {
    expect(parseRoute('/g/123456789012345678/charts')).toEqual({ name: 'guild-charts', guildId: '123456789012345678' })
    expect(parseRoute('/g/123456789012345678/charts/')).toEqual({ name: 'guild-charts', guildId: '123456789012345678' })
    expect(parseRoute(chartsPath('123456789012345678'))).toEqual({ name: 'guild-charts', guildId: '123456789012345678' })
    expect(parseRoute('/g/123456789012345678/charts/more')).toEqual({ name: 'not-found' })
  })

  it('recognises the favorites page of a guild', () => {
    expect(parseRoute('/g/123456789012345678/favorites')).toEqual({ name: 'guild-favorites', guildId: '123456789012345678' })
    expect(parseRoute('/g/123456789012345678/favorites/')).toEqual({ name: 'guild-favorites', guildId: '123456789012345678' })
    expect(parseRoute(favoritesPath('123456789012345678'))).toEqual({ name: 'guild-favorites', guildId: '123456789012345678' })
    expect(parseRoute('/g/123456789012345678/favorites/more')).toEqual({ name: 'not-found' })
  })

  it('recognises the playlists page and one playlist of a guild', () => {
    const g = '123456789012345678'
    expect(parseRoute(`/g/${g}/playlists`)).toEqual({ name: 'guild-playlists', guildId: g })
    expect(parseRoute(`/g/${g}/playlists/`)).toEqual({ name: 'guild-playlists', guildId: g })
    expect(parseRoute(`/g/${g}/playlists/42`)).toEqual({ name: 'guild-playlist', guildId: g, playlistId: '42' })
    expect(parseRoute(playlistsPath(g))).toEqual({ name: 'guild-playlists', guildId: g })
    expect(parseRoute(playlistPath(g, '42'))).toEqual({ name: 'guild-playlist', guildId: g, playlistId: '42' })
    for (const bad of [`/g/${g}/playlists/abc`, `/g/${g}/playlists/1/2`, `/g/${g}/playlists/1234567890123456`]) expect(parseRoute(bad)).toEqual({ name: 'not-found' })
  })

  it('recognises the settings page and its tabs', () => {
    expect(parseRoute('/settings')).toEqual({ name: 'settings', tab: 'personal' })
    expect(parseRoute('/settings/')).toEqual({ name: 'settings', tab: 'personal' })
    expect(parseRoute('/settings/personal')).toEqual({ name: 'settings', tab: 'personal' })
    expect(parseRoute('/settings/system')).toEqual({ name: 'settings', tab: 'system' })
    expect(parseRoute('/settings/server')).toEqual({ name: 'settings', tab: 'server' })
    expect(parseRoute('/settings/server/123456789012345678')).toEqual({ name: 'settings', tab: 'server', guildId: '123456789012345678' })
    expect(parseRoute('/settings/server/123456789012345678/')).toEqual({ name: 'settings', tab: 'server', guildId: '123456789012345678' })
  })

  it.each(['/settings/other', '/settings/personal/123456789012345678', '/settings/server/abc', '/settingsx', '/settings/server/123456789012345678/more'])('treats %s as not found', (path) => {
    expect(parseRoute(path)).toEqual({ name: 'not-found' })
  })

  it('builds settings paths that parse back', () => {
    expect(settingsPath()).toBe('/settings/personal')
    expect(settingsPath('system')).toBe('/settings/system')
    expect(settingsPath('server')).toBe('/settings/server')
    expect(settingsPath('server', '123456789012345678')).toBe('/settings/server/123456789012345678')
    expect(parseRoute(settingsPath('server', '123456789012345678'))).toEqual({ name: 'settings', tab: 'server', guildId: '123456789012345678' })
  })

  it('recognises the dev gallery route', () => {
    expect(parseRoute('/dev/gallery')).toEqual({ name: 'dev-gallery' })
    expect(parseRoute('/dev/gallery/')).toEqual({ name: 'dev-gallery' })
  })

  it.each(['/g/', '/g/abc', '/g/123', '/g/123456789012345678/extra', '/g/123456789012345678/search/more', '/g/abc/search', '/g//search', '/search', '/guild/123456789012345678', '/api/me', '//evil.example', '/dev', '/dev/other'])(
    'treats %s as not found',
    (p) => expect(parseRoute(p)).toEqual({ name: 'not-found' }),
  )

  it('round-trips guild paths', () => {
    expect(parseRoute(guildPath('123456789012345678'))).toEqual({ name: 'guild-home', guildId: '123456789012345678' })
    expect(parseRoute(searchPath('123456789012345678'))).toEqual({ name: 'guild-search', guildId: '123456789012345678' })
  })
})
