import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '@/api/client.ts'
import { localeStore } from '@/lib/locale.ts'
import { resetPlaylistStore } from '@/lib/playlistStore.ts'
import { fakeActions, guild, playerState, playlist, playlistDetail } from '@/test/fixtures.ts'
import type { SearchResult } from '@/types.ts'
import { GuildPage } from './GuildPage.tsx'

// The palette's two modes, wired from the playlist page (DESIGN.md "Search and command palette", add-to-playlist mode). The live session is faked.

const session = vi.hoisted(() => ({ value: null as unknown }))
vi.mock('@/hooks/useGuildSession.ts', () => ({ useGuildSession: () => session.value }))
vi.mock('@/ui/Toast.tsx', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/ui/Toast.tsx')>()),
  showToast: vi.fn(),
  toast: { message: vi.fn(), success: vi.fn(), error: vi.fn() },
}))

const hit: SearchResult = { id: 'r1', title: 'Fresh Song', url: 'https://example.test/fresh', durationMs: 200_000, channel: 'Chan' }
const swallowActNoise = (e: ErrorEvent) => /Should not already be working/.test(e.message) && e.preventDefault()
beforeAll(() => window.addEventListener('error', swallowActNoise))
afterAll(() => window.removeEventListener('error', swallowActNoise))

function setup(block: 'join-voice' | null = null) {
  const actions = { ...fakeActions(), search: vi.fn(async () => [hit]), play: vi.fn(async () => undefined), playPlaylist: vi.fn(), history: vi.fn(), playHistory: vi.fn() }
  session.value = {
    status: 'ready',
    error: undefined,
    guild: guild(1),
    features: { spotify: false },
    dj: true,
    player: { ...playerState({ current: null, queue: [] }), resumable: null },
    block,
    connection: 'connected',
    offlineReason: undefined,
    retry: vi.fn(),
    actions,
  }
  vi.spyOn(api, 'playlist').mockResolvedValue(playlistDetail(1, 0, { name: 'Lofi' }))
  vi.spyOn(api, 'playlists').mockResolvedValue({ playlists: [playlist(1, { name: 'Lofi', trackCount: 0 })], limits: { maxPlaylists: 100, maxPlaylistSize: 1000 } })
  const add = vi.spyOn(api, 'addPlaylistTracks').mockResolvedValue({ added: 1, skipped: 0, duplicates: 0, playlist: playlist(1, { name: 'Lofi' }) })
  render(
    <GuildPage
      guildId={guild(1).id}
      page="playlist"
      playlistId="1"
      me={{ id: 'u1', name: 'Mei' } as never}
      guilds={[guild(1)]}
      onNavigate={vi.fn()}
      onLogout={vi.fn()}
      onSettings={vi.fn()}
      onLost={vi.fn()}
      onSignedOut={vi.fn()}
    />,
  )
  return { actions, add, user: userEvent.setup() }
}

beforeEach(() => {
  vi.restoreAllMocks()
  resetPlaylistStore()
  localeStore.set('zh-TW')
  localStorage.clear()
})

describe('the palette opened from a playlist page', () => {
  it('opens in playlist mode from the empty state, adds to the playlist, and is a normal search again after closing', async () => {
    const { actions, add, user } = setup('join-voice')
    await screen.findByText('這個歌單還沒有歌曲')
    await user.click(screen.getAllByRole('button', { name: '搜尋歌曲' }).at(-1)!) // the header's search button comes first
    const palette = await screen.findByRole('dialog', { name: '搜尋歌曲' })
    expect(within(palette).getByText('加入到《Lofi》')).toBeInTheDocument()
    expect(within(palette).queryByText('加入語音頻道才能控制播放')).toBeNull() // no control needed

    const input = within(palette).getByRole('searchbox')
    await user.type(input, 'fresh')
    await user.keyboard('{Enter}')
    const option = await within(palette).findByRole('option', { name: /Fresh Song/ })
    expect(option.querySelector('[data-more]')).toBeNull()
    await user.keyboard('{Enter}')
    await waitFor(() => expect(add).toHaveBeenCalledExactlyOnceWith('1', { tracks: [{ title: 'Fresh Song', url: 'https://example.test/fresh', durationMs: 200_000, thumbnailUrl: '' }] }))
    expect(actions.play).not.toHaveBeenCalled()
    expect(screen.getByRole('dialog', { name: '搜尋歌曲' })).toBeInTheDocument() // stays open

    await user.keyboard('{Escape}{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '搜尋歌曲' })).toBeNull())

    await user.keyboard('/')
    const again = await screen.findByRole('dialog', { name: '搜尋歌曲' })
    expect(within(again).queryByText(/加入到《/)).toBeNull()
    expect(within(again).getByRole('searchbox')).toHaveAttribute('placeholder', '搜尋歌曲,或貼上網址')
  })

  it('the header menu opens it too', async () => {
    const { user } = setup()
    await screen.findByText('這個歌單還沒有歌曲')
    await user.click(screen.getByRole('button', { name: '歌單的更多操作' }))
    await user.click(await screen.findByRole('menuitem', { name: '搜尋並加入…' }))
    expect(within(await screen.findByRole('dialog', { name: '搜尋歌曲' })).getByText('加入到《Lofi》')).toBeInTheDocument()
  })
})
