import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { axe } from 'vitest-axe'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '@/api/client.ts'
import { localeStore } from '@/lib/locale.ts'
import { resetPlaylistStore } from '@/lib/playlistStore.ts'
import { playerState, playlist, track } from '@/test/fixtures.ts'
import { QueuePage } from './QueuePage.tsx'

const LONG = 'A very long track title that goes on and on and on and will certainly not fit on one line of the card'

function setup(overrides: Parameters<typeof playerState>[0] = {}, disabled = false) {
  return render(<QueuePage player={playerState(overrides)} disabled={disabled} onRemove={() => true} />)
}

describe('QueuePage', () => {
  it('shows the playing track, who requested it, and when the next one starts', () => {
    setup({ positionMs: 42_000 }) // 3:51 long: 3:09 left
    const card = screen.getByRole('region', { name: '正在播放' })
    expect(within(card).getByRole('heading', { name: 'Song 1' })).toBeInTheDocument()
    expect(within(card).getByText('Channel 1 · 由 Mei 點播')).toBeInTheDocument()
    expect(within(card).getByText('3:09 後播放下一首')).toBeInTheDocument()
    expect(within(card).getByText('Song 2')).toBeInTheDocument()
    expect(within(card).getByText('正在播放')).toBeInTheDocument()
    expect(card.querySelector('[role="progressbar"], [role="slider"]')).toBeNull()
  })

  it('counts down with the projected position', () => {
    const view = setup({ positionMs: 42_000 })
    view.rerender(<QueuePage player={playerState({ positionMs: 43_000 })} disabled={false} onRemove={() => true} />)
    expect(screen.getByText('3:08 後播放下一首')).toBeInTheDocument()
  })

  it('shows the time left and says nothing follows when the queue is empty', () => {
    setup({ queue: [], positionMs: 42_000 })
    const card = screen.getByRole('region', { name: '正在播放' })
    expect(within(card).getByText('剩 3:09')).toBeInTheDocument()
    expect(within(card).getByText('接下來沒有歌曲')).toBeInTheDocument()
  })

  it('does not know the time left of a track without a length', () => {
    setup({ current: track(1, { durationMs: 0 }) })
    expect(screen.getByText('時長不明')).toBeInTheDocument()
  })

  it('labels a paused track and runs the equalizer only while playing', () => {
    const view = setup({ paused: false })
    const bars = () => view.container.querySelectorAll('section[aria-label="正在播放"] span[aria-hidden] > span')
    expect(Array.from(bars()).every((b) => /animate-eq/.test(b.className))).toBe(true)
    view.rerender(<QueuePage player={playerState({ paused: true })} disabled={false} onRemove={() => true} />)
    expect(screen.getByText('已暫停')).toBeInTheDocument()
    expect(bars()).toHaveLength(3)
    expect(Array.from(bars()).some((b) => /animate-eq/.test(b.className))).toBe(false)
  })

  it('omits the card when nothing is playing', () => {
    setup({ current: null })
    expect(screen.queryByRole('region', { name: '正在播放' })).toBeNull()
    expect(screen.getByRole('grid', { name: '接下來' })).toBeInTheDocument()
  })

  it('keeps long titles on one line: truncated, with the full text in title', () => {
    setup({ current: track(1, { title: LONG }), queue: [track(2, { title: LONG })] })
    const card = screen.getByRole('heading', { name: LONG })
    const row = within(screen.getByRole('grid', { name: '接下來' })).getByTitle(LONG)
    for (const title of [card, row]) {
      expect(title).toHaveAttribute('title', LONG)
      expect(title.className).toContain('truncate')
    }
  })

  it('shows the empty state when nothing is upcoming', () => {
    setup({ queue: [] })
    expect(screen.getByRole('heading', { name: '接下來' })).toBeInTheDocument()
    expect(screen.getByText(/\/play/)).toBeInTheDocument()
  })

  it('clears the queue with one press and no confirmation, only when something is upcoming', async () => {
    const onClear = vi.fn()
    const view = render(<QueuePage player={playerState()} disabled={false} onRemove={() => true} onClear={onClear} />)
    await userEvent.click(screen.getByRole('button', { name: '清空佇列' }))
    expect(onClear).toHaveBeenCalledOnce()
    expect(screen.queryByRole('dialog')).toBeNull()
    view.rerender(<QueuePage player={playerState({ queue: [] })} disabled={false} onRemove={() => true} onClear={onClear} />)
    expect(screen.queryByRole('button', { name: '清空佇列' })).toBeNull()
  })

  it('has no clear button without a handler, and disables it while blocked', () => {
    const view = render(<QueuePage player={playerState()} disabled={false} onRemove={() => true} />)
    expect(screen.queryByRole('button', { name: '清空佇列' })).toBeNull()
    view.rerender(<QueuePage player={playerState()} disabled onRemove={() => true} onClear={() => {}} />)
    expect(screen.getByRole('button', { name: '清空佇列' })).toBeDisabled()
  })

  it('has no axe violations in playing, paused, empty and blocked states', async () => {
    const cases: [Parameters<typeof playerState>[0], boolean][] = [
      [{}, false],
      [{ paused: true }, false],
      [{ queue: [] }, false],
      [{ current: null, queue: [] }, false],
      [{}, true],
    ]
    for (const [overrides, disabled] of cases) {
      const view = setup(overrides, disabled)
      expect(await axe(view.container)).toHaveNoViolations()
      view.unmount()
    }
  })
})

describe('saving the queue as a playlist', () => {
  const monthDay = (locale: string) => new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric' }).format(new Date())

  it('has a "save as playlist" button in the up-next heading, left of "clear queue"', () => {
    render(<QueuePage player={playerState()} disabled={false} onRemove={() => true} onClear={() => {}} onSaveAsPlaylist={async () => true} />)
    const buttons = within(screen.getByRole('region', { name: '接下來' })).getAllByRole('button').map((b) => b.textContent)
    expect(buttons.slice(0, 2)).toEqual(['存成歌單', '清空佇列'])
  })

  it('is there for the playing song alone, and not when nothing plays or is queued, or without a handler', () => {
    const view = render(<QueuePage player={playerState({ queue: [] })} disabled={false} onRemove={() => true} onSaveAsPlaylist={async () => true} />)
    expect(screen.getByRole('button', { name: '存成歌單' })).toBeInTheDocument()
    view.rerender(<QueuePage player={playerState({ current: null, queue: [] })} disabled={false} onRemove={() => true} onSaveAsPlaylist={async () => true} />)
    expect(screen.queryByRole('button', { name: '存成歌單' })).toBeNull()
    view.rerender(<QueuePage player={playerState()} disabled={false} onRemove={() => true} />)
    expect(screen.queryByRole('button', { name: '存成歌單' })).toBeNull()
  })

  it('needs no control of the player: the button works while the viewer is blocked or not a DJ', async () => {
    render(<QueuePage player={playerState()} disabled djLocked onRemove={() => true} onSaveAsPlaylist={async () => true} />)
    expect(screen.getByRole('button', { name: '存成歌單' })).toBeEnabled()
    await userEvent.click(screen.getByRole('button', { name: '存成歌單' }))
    expect(await screen.findByRole('dialog', { name: '把佇列存成歌單' })).toBeInTheDocument()
  })

  it('asks for a name, suggesting the queue and today\'s date, and saves with the name typed', async () => {
    const onSave = vi.fn(async (_name: string) => true)
    render(<QueuePage player={playerState()} disabled={false} onRemove={() => true} onSaveAsPlaylist={onSave} />)
    await userEvent.click(screen.getByRole('button', { name: '存成歌單' }))
    const dialog = await screen.findByRole('dialog', { name: '把佇列存成歌單' })
    const name = within(dialog).getByRole('textbox', { name: '名稱' })
    expect(name).toHaveValue(`佇列 ${monthDay('zh-TW')}`)
    await userEvent.clear(name)
    await userEvent.type(name, '  通勤  ')
    await userEvent.click(within(dialog).getByRole('button', { name: '建立' }))
    await waitFor(() => expect(onSave).toHaveBeenCalledExactlyOnceWith('通勤'))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('suggests an English name in English', async () => {
    localeStore.set('en')
    render(<QueuePage player={playerState()} disabled={false} onRemove={() => true} onSaveAsPlaylist={async () => true} />)
    await userEvent.click(screen.getByRole('button', { name: 'Save as playlist' }))
    expect(await screen.findByRole('textbox', { name: 'Name' })).toHaveValue(`Queue ${monthDay('en')}`)
  })

  it('keeps the dialog open when saving fails', async () => {
    const onSave = vi.fn(async () => false)
    render(<QueuePage player={playerState()} disabled={false} onRemove={() => true} onSaveAsPlaylist={onSave} />)
    await userEvent.click(screen.getByRole('button', { name: '存成歌單' }))
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: '建立' }))
    await waitFor(() => expect(onSave).toHaveBeenCalled())
    expect(screen.getByRole('dialog', { name: '把佇列存成歌單' })).toBeInTheDocument()
  })

  it('has no axe violations with the dialog open', async () => {
    render(<QueuePage player={playerState()} disabled={false} onRemove={() => true} onSaveAsPlaylist={async () => true} />)
    await userEvent.click(screen.getByRole('button', { name: '存成歌單' }))
    await screen.findByRole('dialog')
    expect(await axe(document.body)).toHaveNoViolations()
  })
})

describe('the menu on the now-playing card', () => {
  const lists = { playlists: [playlist(1, { name: 'Lofi' })], limits: { maxPlaylists: 100, maxPlaylistSize: 1000 } }

  beforeEach(() => {
    vi.restoreAllMocks()
    resetPlaylistStore()
  })

  it('adds the song playing now to a playlist, without control of the player', async () => {
    vi.spyOn(api, 'playlists').mockResolvedValue(lists)
    const addTracks = vi.spyOn(api, 'addPlaylistTracks').mockResolvedValue({ added: 1, skipped: 0, duplicates: 0, playlist: playlist(1) })
    render(<QueuePage player={playerState()} disabled djLocked onRemove={() => true} />)
    const card = screen.getByRole('region', { name: '正在播放' })
    await userEvent.click(within(card).getByRole('button', { name: '正在播放的更多操作' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: '加入歌單' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: /Lofi/ }))
    await waitFor(() => expect(addTracks).toHaveBeenCalledExactlyOnceWith('1', { tracks: [{ title: 'Song 1', url: 'https://example.test/1', durationMs: 231_000, thumbnailUrl: '' }] }))
  })

  it('has no axe violations, closed and open', async () => {
    vi.spyOn(api, 'playlists').mockResolvedValue(lists)
    const { container } = render(<QueuePage player={playerState()} disabled={false} onRemove={() => true} />)
    expect(await axe(container)).toHaveNoViolations()
    await userEvent.click(screen.getByRole('button', { name: '正在播放的更多操作' }))
    expect(await axe(document.body)).toHaveNoViolations()
  })
})
