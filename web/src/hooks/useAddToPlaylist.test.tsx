import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { axe } from 'vitest-axe'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { api, ApiError, type TrackInput } from '@/api/client.ts'
import { localeStore } from '@/lib/locale.ts'
import { resetPlaylistStore } from '@/lib/playlistStore.ts'
import { playlist } from '@/test/fixtures.ts'
import { Button } from '@/ui/Button.tsx'
import { Menu } from '@/ui/Menu.tsx'
import { useAddToPlaylist } from './useAddToPlaylist.tsx'

vi.mock('@/ui/Toast.tsx', async (orig) => {
  const real = await orig<typeof import('@/ui/Toast.tsx')>()
  return { ...real, toast: { message: vi.fn(), success: vi.fn(), error: vi.fn() } }
})
const { toast } = await import('@/ui/Toast.tsx')

const song = (n: number): TrackInput => ({ title: `Song ${n}`, url: `https://example.test/${n}`, durationMs: 200_000, thumbnailUrl: '' })
const lists = { playlists: [playlist(1, { name: 'Lofi', trackCount: 6 }), playlist(2, { name: 'Anime', trackCount: 1 })], limits: { maxPlaylists: 100, maxPlaylistSize: 1000 } }
const added = (over = {}) => ({ added: 1, skipped: 0, duplicates: 0, playlist: playlist(1), ...over })

function Harness({ tracks }: { tracks: TrackInput[] }) {
  const a = useAddToPlaylist()
  return (
    <>
      <Menu aria-label="Row" trigger={<Button>Open</Button>} onOpenChange={a.onMenuOpen} items={[{ id: 'x', label: 'Other' }, a.item(tracks, { separatorBefore: true })]} />
      {a.dialog}
    </>
  )
}

async function openSubmenu() {
  await userEvent.click(screen.getByRole('button', { name: 'Open' }))
  await userEvent.click(screen.getByRole('menuitem', { name: '加入歌單' }))
  return screen.findByRole('menuitem', { name: '新增歌單…' })
}

beforeEach(() => {
  vi.restoreAllMocks()
  vi.clearAllMocks()
  resetPlaylistStore()
  localeStore.set('zh-TW')
})

describe('add to playlist', () => {
  it('asks for the playlists only when the menu opens, and lists them (newest first, as the server sends them) under "new playlist"', async () => {
    const spy = vi.spyOn(api, 'playlists').mockResolvedValue(lists)
    render(<Harness tracks={[song(1)]} />)
    expect(spy).not.toHaveBeenCalled()
    await openSubmenu()
    expect(spy).toHaveBeenCalledTimes(1)
    const sub = screen.getByRole('menu', { name: '加入歌單' })
    await waitFor(() => expect(within(sub).getAllByRole('menuitem').map((i) => i.textContent)).toEqual(['新增歌單…', 'Lofi6 首', 'Anime1 首']))
  })

  it('puts one song in the picked playlist and says so', async () => {
    vi.spyOn(api, 'playlists').mockResolvedValue(lists)
    const add = vi.spyOn(api, 'addPlaylistTracks').mockResolvedValue(added())
    render(<Harness tracks={[song(1)]} />)
    await openSubmenu()
    await userEvent.click(await screen.findByRole('menuitem', { name: /Anime/ }))
    expect(add).toHaveBeenCalledExactlyOnceWith('2', { tracks: [song(1)] })
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('已加入《Anime》'))
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('says "already in" when the song was a duplicate', async () => {
    vi.spyOn(api, 'playlists').mockResolvedValue(lists)
    vi.spyOn(api, 'addPlaylistTracks').mockResolvedValue(added({ added: 0, duplicates: 1 }))
    render(<Harness tracks={[song(1)]} />)
    await openSubmenu()
    await userEvent.click(await screen.findByRole('menuitem', { name: /Lofi/ }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('已在《Lofi》中'))
  })

  it('sends all the songs at once and reports the counts', async () => {
    vi.spyOn(api, 'playlists').mockResolvedValue(lists)
    const add = vi.spyOn(api, 'addPlaylistTracks').mockResolvedValue(added({ added: 2, duplicates: 1 }))
    render(<Harness tracks={[song(1), song(2), song(3)]} />)
    await openSubmenu()
    await userEvent.click(await screen.findByRole('menuitem', { name: /Lofi/ }))
    expect(add).toHaveBeenCalledExactlyOnceWith('1', { tracks: [song(1), song(2), song(3)] })
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('已加入 2 首到《Lofi》,略過 1 首'))
  })

  it('shows the server\'s message and no success when it is refused (the playlist is full)', async () => {
    vi.spyOn(api, 'playlists').mockResolvedValue(lists)
    vi.spyOn(api, 'addPlaylistTracks').mockRejectedValue(new ApiError(409, 'playlist_full', '這個歌單已滿'))
    render(<Harness tracks={[song(1)]} />)
    await openSubmenu()
    await userEvent.click(await screen.findByRole('menuitem', { name: /Lofi/ }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('這個歌單已滿'))
    expect(toast.success).not.toHaveBeenCalled()
  })

  it('creates a new playlist from a dialog and puts the songs in it', async () => {
    vi.spyOn(api, 'playlists').mockResolvedValue(lists)
    const create = vi.spyOn(api, 'createPlaylist').mockResolvedValue(playlist(3, { name: 'Fresh' }))
    const add = vi.spyOn(api, 'addPlaylistTracks').mockResolvedValue(added({ playlist: playlist(3, { name: 'Fresh' }) }))
    render(<Harness tracks={[song(1)]} />)
    await userEvent.click(await openSubmenu())
    const dialog = await screen.findByRole('dialog', { name: '新增歌單' })
    expect(within(dialog).getByText('會把 1 首歌加進新歌單。')).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: '建立' })).toBeDisabled() // a name is required
    await userEvent.type(within(dialog).getByRole('textbox', { name: '名稱' }), '  Fresh  ')
    await userEvent.click(within(dialog).getByRole('button', { name: '建立' }))
    await waitFor(() => expect(create).toHaveBeenCalledWith('Fresh', undefined))
    expect(add).toHaveBeenCalledWith('3', { tracks: [song(1)] })
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('已加入《Fresh》'))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('submits the new-playlist dialog with Enter, and keeps it open when the server refuses', async () => {
    vi.spyOn(api, 'playlists').mockResolvedValue(lists)
    vi.spyOn(api, 'createPlaylist').mockRejectedValue(new ApiError(409, 'playlist_limit', '歌單數量已達上限'))
    render(<Harness tracks={[song(1)]} />)
    await userEvent.click(await openSubmenu())
    await userEvent.type(await screen.findByRole('textbox', { name: '名稱' }), 'Fresh{Enter}')
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('歌單數量已達上限'))
    expect(screen.getByRole('dialog', { name: '新增歌單' })).toBeInTheDocument()
  })

  it('Escape closes the dialog without creating anything', async () => {
    vi.spyOn(api, 'playlists').mockResolvedValue(lists)
    const create = vi.spyOn(api, 'createPlaylist')
    render(<Harness tracks={[song(1)]} />)
    await userEvent.click(await openSubmenu())
    await screen.findByRole('dialog', { name: '新增歌單' })
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(create).not.toHaveBeenCalled()
  })

  it('says it could not load the playlists, with "new playlist" still on offer', async () => {
    vi.spyOn(api, 'playlists').mockRejectedValue(new ApiError(503, 'failed', 'x'))
    render(<Harness tracks={[song(1)]} />)
    await openSubmenu()
    const failed = await screen.findByRole('menuitem', { name: '無法載入歌單' })
    expect(failed).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByRole('menuitem', { name: '新增歌單…' })).toBeInTheDocument()
  })

  it('speaks English, with plurals', async () => {
    localeStore.set('en')
    vi.spyOn(api, 'playlists').mockResolvedValue(lists)
    vi.spyOn(api, 'addPlaylistTracks').mockResolvedValue(added({ added: 2 }))
    render(<Harness tracks={[song(1), song(2)]} />)
    await userEvent.click(screen.getByRole('button', { name: 'Open' }))
    await userEvent.click(screen.getByRole('menuitem', { name: 'Add to playlist' }))
    const sub = await screen.findByRole('menu', { name: 'Add to playlist' })
    await waitFor(() => expect(within(sub).getAllByRole('menuitem').map((i) => i.textContent)).toEqual(['New playlist…', 'Lofi6 songs', 'Anime1 song']))
    await userEvent.click(within(sub).getByRole('menuitem', { name: /Lofi/ }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Added 2 songs to "Lofi"'))
  })

  it('has no axe violations with the submenu open', async () => {
    vi.spyOn(api, 'playlists').mockResolvedValue(lists)
    render(<Harness tracks={[song(1)]} />)
    await openSubmenu()
    // React Aria's live announcer (kept on the page by an earlier test's busy button) is not part of what the user sees.
    document.querySelector('[data-live-announcer]')?.remove()
    expect(await axe(document.body)).toHaveNoViolations()
  })
})
