import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MotionConfig } from 'motion/react'
import { useState } from 'react'
import { axe } from 'vitest-axe'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/api/client.ts'
import { fakeActions, playerState } from '@/test/fixtures.ts'
import type { LiveRoomActivity, RoomActivity } from '@/types.ts'
import { FullScreenPlayer } from './FullScreenPlayer.tsx'
import { clearLyricsCache } from './useLyrics.ts'

function Host({ player = playerState(), disabled = false, viewerId = 'u1', initialTab, liveActivity = null }: { player?: ReturnType<typeof playerState>; disabled?: boolean; viewerId?: string; initialTab?: 'lyrics' | 'queue' | 'listeners'; liveActivity?: LiveRoomActivity | null }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button onClick={() => setOpen(true)}>open</button>
      {open ? <FullScreenPlayer player={player} disabled={disabled} actions={fakeActions()} viewerId={viewerId} initialTab={initialTab} liveActivity={liveActivity} onClose={() => setOpen(false)} upNext={<p>up-next slot</p>} /> : null}
    </>
  )
}

const hide = () => screen.getByRole('button', { name: '收起接下來' })
const pill = () => screen.getByRole('button', { name: /^接下來 \d+ 首$/ })
const queueTabSelected = () => expect(screen.getByRole('tab', { name: '佇列' })).toHaveAttribute('aria-selected', 'true')
const panelGone = () => waitFor(() => expect(screen.queryByRole('tablist', { name: '面板分頁' })).toBeNull())

describe('FullScreenPlayer', () => {
  // The panel starts collapsed (DESIGN.md "Full-screen player"); most tests want it open, so they start from a stored "open".
  beforeEach(() => {
    window.localStorage.clear()
    window.localStorage.setItem('dcdj:up-next-open', 'true')
  })

  it('is a modal dialog showing the track and what comes next', async () => {
    render(<Host />)
    await userEvent.click(screen.getByRole('button', { name: 'open' }))
    const dialog = screen.getByRole('dialog', { name: '正在播放' })
    expect(dialog).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Song 1' })).toBeInTheDocument()
    // Channel and requester sit side by side, set apart by space (no separator dot).
    expect(screen.getByText('Channel 1')).toBeInTheDocument()
    expect(screen.getByText('Mei 點播')).toBeInTheDocument()
    expect(screen.queryByText(/·/)).toBeNull()
    queueTabSelected()
    expect(screen.getByText('up-next slot')).toBeInTheDocument()
  })

  it('moves focus into the dialog, closes on Escape and gives focus back', async () => {
    render(<Host />)
    const opener = screen.getByRole('button', { name: 'open' })
    await userEvent.click(opener)
    expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true)
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).toBeNull()
    // React Aria hands focus back on a later frame, not synchronously on close.
    await waitFor(() => expect(opener).toHaveFocus())
  })

  it('closes with the collapse button', async () => {
    render(<Host />)
    await userEvent.click(screen.getByRole('button', { name: 'open' }))
    await userEvent.click(screen.getByRole('button', { name: '收合' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('renders the up-next list it is given in the side panel', async () => {
    render(<Host />)
    await userEvent.click(screen.getByRole('button', { name: 'open' }))
    expect(screen.getByText('up-next slot')).toBeInTheDocument()
  })

  it('disables the controls while blocked', async () => {
    render(<Host disabled />)
    await userEvent.click(screen.getByRole('button', { name: 'open' }))
    expect(screen.getByRole('button', { name: '暫停' })).toBeDisabled()
    expect(screen.getByRole('slider', { name: '播放進度' })).toBeDisabled()
  })

  it('has no volume control: the volume is the server setting, and each listener has their own in Discord', async () => {
    render(<Host />)
    await userEvent.click(screen.getByRole('button', { name: 'open' }))
    expect(screen.queryByRole('slider', { name: '音量' })).toBeNull()
    expect(screen.queryByRole('button', { name: '靜音' })).toBeNull()
  })

  it('puts the autoplay toggle immediately before the shuffle button and toggles through the actions', async () => {
    const actions = fakeActions()
    render(<FullScreenPlayer player={playerState({ autoplay: true })} disabled={false} actions={actions} onClose={() => {}} upNext={null} />)
    const toggle = screen.getByRole('button', { name: '自動播放' })
    expect(toggle).toHaveAttribute('aria-pressed', 'true')
    const buttons = screen.getAllByRole('button')
    expect(buttons[buttons.indexOf(toggle) + 1]).toBe(screen.getByRole('button', { name: '隨機排序' }))
    await userEvent.click(toggle)
    expect(actions.setAutoplay).toHaveBeenCalledWith(false)
  })

  it('has no axe violations', async () => {
    render(<Host />)
    await userEvent.click(screen.getByRole('button', { name: 'open' }))
    expect(await axe(document.body)).toHaveNoViolations()
  })

  describe('exit button', () => {
    it('is labeled 收合 and hints at Esc', async () => {
      render(<Host />)
      await userEvent.click(screen.getByRole('button', { name: 'open' }))
      const button = screen.getByRole('button', { name: '收合' })
      expect(button).toHaveTextContent('收合')
      expect(button).toHaveTextContent('Esc')
    })
  })

  describe('up-next panel', () => {
    it('collapses with its button and comes back with the pill', async () => {
      render(<Host />)
      await userEvent.click(screen.getByRole('button', { name: 'open' }))
      expect(screen.queryByRole('button', { name: /^接下來 \d+ 首$/ })).toBeNull()
      await userEvent.click(hide())
      await panelGone()
      expect(screen.queryByText('up-next slot')).toBeNull()
      await userEvent.click(pill())
      queueTabSelected()
      expect(screen.getByText('up-next slot')).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: /^接下來 \d+ 首$/ })).toBeNull()
    })

    it('shows how many songs are upcoming on the pill, with tabular numbers', async () => {
      render(<Host />)
      await userEvent.click(screen.getByRole('button', { name: 'open' }))
      await userEvent.click(hide())
      await panelGone()
      expect(pill()).toHaveTextContent('接下來 2 首')
      expect(pill()).toHaveClass('tabular-nums')
    })

    it('toggles with Q', async () => {
      render(<Host />)
      await userEvent.click(screen.getByRole('button', { name: 'open' }))
      await userEvent.keyboard('q')
      await panelGone()
      expect(pill()).toBeInTheDocument()
      await userEvent.keyboard('q')
      await waitFor(() => queueTabSelected())
    })

    it('ignores Q outside full screen', async () => {
      render(<Host />)
      await userEvent.keyboard('q')
      const open = screen.getByRole('button', { name: 'open' })
      await userEvent.click(open)
      // Q before opening changed nothing: the panel is still expanded and the stored choice is untouched.
      queueTabSelected()
      expect(window.localStorage.getItem('dcdj:up-next-open')).toBe('true')
      await userEvent.keyboard('{Escape}')
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
      await userEvent.keyboard('q')
      expect(window.localStorage.getItem('dcdj:up-next-open')).toBe('true')
    })

    it('ignores Q typed in a text field and Q with a modifier', async () => {
      render(
        <>
          <Host />
          <input aria-label="field" />
        </>,
      )
      await userEvent.click(screen.getByRole('button', { name: 'open' }))
      await userEvent.keyboard('{Control>}q{/Control}')
      queueTabSelected()
      const field = document.createElement('input')
      screen.getByRole('dialog').append(field)
      field.focus()
      await userEvent.keyboard('q')
      queueTabSelected()
    })

    it('remembers the choice for the next full-screen open', async () => {
      render(<Host />)
      await userEvent.click(screen.getByRole('button', { name: 'open' }))
      await userEvent.click(hide())
      await panelGone()
      await userEvent.keyboard('{Escape}')
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
      await userEvent.click(screen.getByRole('button', { name: 'open' }))
      expect(screen.queryByRole('tablist', { name: '面板分頁' })).toBeNull()
      expect(pill()).toBeInTheDocument()
      await userEvent.click(pill())
      await userEvent.keyboard('{Escape}')
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
      await userEvent.click(screen.getByRole('button', { name: 'open' }))
      queueTabSelected()
    })

    it('starts collapsed when nothing is stored', async () => {
      window.localStorage.clear()
      render(<Host />)
      await userEvent.click(screen.getByRole('button', { name: 'open' }))
      expect(screen.queryByRole('tablist', { name: '面板分頁' })).toBeNull()
      expect(pill()).toBeInTheDocument()
      await userEvent.click(pill())
      queueTabSelected()
    })

    it('starts collapsed and survives storage that throws', async () => {
      vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
        throw new Error('blocked')
      })
      vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw new Error('blocked')
      })
      render(<Host />)
      await userEvent.click(screen.getByRole('button', { name: 'open' }))
      expect(screen.queryByRole('tablist', { name: '面板分頁' })).toBeNull()
      await userEvent.click(pill())
      queueTabSelected()
      await userEvent.click(hide())
      await panelGone()
      expect(pill()).toBeInTheDocument()
      vi.restoreAllMocks()
    })

    it('moves focus to the pill when it collapses under focus, and back when reopened', async () => {
      render(<Host />)
      await userEvent.click(screen.getByRole('button', { name: 'open' }))
      hide().focus()
      await userEvent.keyboard('{Enter}')
      await waitFor(() => expect(pill()).toHaveFocus())
      await userEvent.keyboard('{Enter}')
      await waitFor(() => expect(hide()).toHaveFocus())
    })

    it.each(['expanded', 'collapsed'])('has no axe violations (%s)', async (state) => {
      render(<Host />)
      await userEvent.click(screen.getByRole('button', { name: 'open' }))
      if (state === 'collapsed') {
        await userEvent.click(hide())
        await panelGone()
      }
      expect(await axe(document.body)).toHaveNoViolations()
    })
  })

  describe('lyrics tab', () => {
    const lyricsFor = (trackId: string) => ({ trackId, url: `https://example.test/${trackId.slice(1)}`, status: 'synced' as const, lines: [{ timeMs: 1000, text: 'la la' }, { timeMs: 60_000, text: 'later' }] })
    function setup(over: { disabled?: boolean; lyrics?: boolean; fetch?: (id: string) => Promise<unknown> } = {}) {
      const api = {
        lyrics: vi.fn(async (_g: string, id: string) => (over.fetch ? over.fetch(id) : lyricsFor(id))),
        reportLyrics: vi.fn(async () => undefined),
      }
      const actions = fakeActions()
      const ui = (
        <FullScreenPlayer
          player={playerState()}
          disabled={over.disabled ?? false}
          actions={actions}
          onClose={() => {}}
          upNext={<p>up-next slot</p>}
          lyrics={over.lyrics === false ? undefined : { guildId: 'g1', api: api as never }}
        />
      )
      return { api, actions, ...render(ui) }
    }
    const tabQueue = () => screen.getByRole('tab', { name: '佇列' })
    const tabLyrics = () => screen.getByRole('tab', { name: '歌詞' })

    beforeEach(() => clearLyricsCache())

    it('shows the lyrics, queue and listeners tabs, starting on the queue', async () => {
      const { api } = setup()
      const tabs = screen.getAllByRole('tab')
      expect(tabs.map((t) => t.textContent)).toEqual(['歌詞', '佇列', '聽眾'])
      expect(tabQueue()).toHaveAttribute('aria-selected', 'true')
      expect(screen.getByText('up-next slot')).toBeInTheDocument()
      expect(api.lyrics).not.toHaveBeenCalled() // only asked for once the lyrics tab shows
    })

    it('shows only queue and listeners tabs when lyrics are off', () => {
      setup({ lyrics: false })
      const tabs = screen.getAllByRole('tab')
      expect(tabs.map((t) => t.textContent)).toEqual(['佇列', '聽眾'])
      expect(tabQueue()).toHaveAttribute('aria-selected', 'true')
    })

    it('fetches on opening the lyrics tab, remembers the tab, and does not refetch when switching back and forth', async () => {
      const { api } = setup()
      await userEvent.click(tabLyrics())
      expect(await screen.findByText('la la')).toBeInTheDocument()
      expect(api.lyrics).toHaveBeenCalledTimes(1)
      expect(api.lyrics).toHaveBeenCalledWith('g1', 't1')
      expect(window.localStorage.getItem('dcdj:fullscreen-tab')).toBe('lyrics')
      await userEvent.click(tabQueue())
      await userEvent.click(tabLyrics())
      expect(await screen.findByText('la la')).toBeInTheDocument()
      expect(api.lyrics).toHaveBeenCalledTimes(1)
    })

    it('starts on the remembered tab', async () => {
      window.localStorage.setItem('dcdj:fullscreen-tab', 'lyrics')
      setup()
      expect(tabLyrics()).toHaveAttribute('aria-selected', 'true')
      expect(await screen.findByText('la la')).toBeInTheDocument()
    })

    it('seeks when a line is pressed, but only with permission', async () => {
      window.localStorage.setItem('dcdj:fullscreen-tab', 'lyrics')
      const { actions, unmount } = setup()
      await userEvent.click(await screen.findByRole('button', { name: 'later' }))
      expect(actions.seek).toHaveBeenCalledWith(60_000)
      unmount()
      setup({ disabled: true })
      await screen.findByText('later')
      expect(screen.queryByRole('button', { name: 'later' })).toBeNull()
    })

    it('opens to the queue with Q and to the lyrics with Shift+L, and closes when already on that tab', async () => {
      setup()
      await userEvent.keyboard('{Shift>}l{/Shift}')
      expect(tabLyrics()).toHaveAttribute('aria-selected', 'true')
      await userEvent.keyboard('q')
      expect(tabQueue()).toHaveAttribute('aria-selected', 'true')
      await userEvent.keyboard('q')
      await panelGone()
      await userEvent.keyboard('{Shift>}l{/Shift}')
      expect(await screen.findByRole('tab', { name: '歌詞', selected: true })).toBeInTheDocument()
      await userEvent.keyboard('{Shift>}l{/Shift}')
      await waitFor(() => expect(screen.queryByRole('tab')).toBeNull())
    })

    it('reopens the pill on the last tab', async () => {
      setup()
      await userEvent.click(tabLyrics())
      await userEvent.click(screen.getByRole('button', { name: '收起面板' }))
      await waitFor(() => expect(screen.queryByRole('tab')).toBeNull())
      await userEvent.click(pill())
      expect(await screen.findByRole('tab', { name: '歌詞', selected: true })).toBeInTheDocument()
    })

    it('ignores Shift+L when lyrics are off', async () => {
      setup({ lyrics: false })
      await userEvent.keyboard('{Shift>}l{/Shift}')
      expect(tabQueue()).toHaveAttribute('aria-selected', 'true')
    })

    it('turns into "not found" and tells the server when the lyrics are reported', async () => {
      window.localStorage.setItem('dcdj:fullscreen-tab', 'lyrics')
      const { api } = setup()
      await userEvent.click(await screen.findByRole('button', { name: '歌詞不對' }))
      expect(api.reportLyrics).toHaveBeenCalledWith('g1', 't1')
      expect(await screen.findByText('找不到歌詞')).toBeInTheDocument()
    })

    it('shows an error with a retry that asks again', async () => {
      window.localStorage.setItem('dcdj:fullscreen-tab', 'lyrics')
      let fail = true
      const { api } = setup({ fetch: async (id) => { if (fail) throw new ApiError(504, 'lyrics_timeout', 'slow'); return lyricsFor(id) } })
      expect(await screen.findByText('無法載入歌詞')).toBeInTheDocument()
      fail = false
      await userEvent.click(screen.getByRole('button', { name: '重試' }))
      expect(await screen.findByText('la la')).toBeInTheDocument()
      expect(api.lyrics).toHaveBeenCalledTimes(2)
    })

    it('keeps waiting on track_changed instead of showing an error', async () => {
      window.localStorage.setItem('dcdj:fullscreen-tab', 'lyrics')
      setup({ fetch: async () => { throw new ApiError(409, 'track_changed', 'x') } })
      await new Promise((r) => setTimeout(r, 20))
      expect(screen.queryByText('無法載入歌詞')).toBeNull()
      expect(document.querySelectorAll('[data-skeleton]')).toHaveLength(3)
    })

    it('has no axe violations on the lyrics tab', async () => {
      window.localStorage.setItem('dcdj:fullscreen-tab', 'lyrics')
      setup()
      await screen.findByText('la la')
      expect(await axe(document.body)).toHaveNoViolations()
    })
  })

  describe('listeners tab', () => {
    const withListeners = playerState({
      listeners: [
        { id: 'u2', name: 'Aiko', dj: true, inWeb: true },
        { id: 'u1', name: 'Mei', dj: false, inWeb: true },
      ],
    })

    it('switches to listeners with the tab or U shortcut, shows the count, and collapses with U when already open on listeners', async () => {
      render(<Host player={withListeners} />)
      await userEvent.click(screen.getByRole('button', { name: 'open' }))
      await userEvent.keyboard('u')
      expect(screen.getByRole('tab', { name: '聽眾' })).toHaveAttribute('aria-selected', 'true')
      expect(screen.getByText('2 位聽眾')).toBeInTheDocument()
      expect(screen.getByRole('list', { name: '聽眾名單' })).toBeInTheDocument()
      expect(window.localStorage.getItem('dcdj:fullscreen-tab')).toBe('listeners')
      expect(screen.getByRole('button', { name: '收起面板' })).toBeInTheDocument()

      await userEvent.keyboard('u')
      await panelGone()
      expect(pill()).toBeInTheDocument()
    })

    it('opens directly to listeners when initialTab="listeners" even if the panel starts collapsed', async () => {
      window.localStorage.clear()
      render(<Host player={withListeners} initialTab="listeners" />)
      await userEvent.click(screen.getByRole('button', { name: 'open' }))
      expect(screen.getByRole('tab', { name: '聽眾' })).toHaveAttribute('aria-selected', 'true')
      expect(screen.getByRole('list', { name: '聽眾名單' })).toBeInTheDocument()
    })

    it('has no axe violations on the listeners tab', async () => {
      render(<Host player={withListeners} initialTab="listeners" />)
      await userEvent.click(screen.getByRole('button', { name: 'open' }))
      expect(await axe(document.body)).toHaveNoViolations()
    })
  })

  describe('room presence pill and bottom-left whisper feed (M22)', () => {
    const manyListeners = [
      { id: 'u1', name: 'Mei', dj: false, inWeb: true },
      { id: 'u2', name: 'Aiko', dj: true, inWeb: true },
      { id: 'u3', name: 'Marcus', dj: false, inWeb: false },
      { id: 'u4', name: 'Ken', dj: false, inWeb: false },
      { id: 'u5', name: 'Yuki', dj: false, inWeb: false },
      { id: 'u6', name: 'Sora', dj: false, inWeb: true },
    ]
    const actItem = (id: string, actorId: string, actorName: string, over: Partial<RoomActivity> = {}): RoomActivity => ({
      id,
      kind: 'skip',
      title: `Track ${id}`,
      actor: { id: actorId, name: actorName },
      at: '2026-11-24T06:00:00.000Z',
      ...over,
    })

    afterEach(() => {
      document.documentElement.removeAttribute('data-theme')
      vi.useRealTimers()
      vi.restoreAllMocks()
    })

    it('hides the top room pill when there are no listeners', async () => {
      render(<Host player={playerState({ listeners: [], voiceChannelName: 'Music Lounge' })} />)
      await userEvent.click(screen.getByRole('button', { name: 'open' }))
      expect(screen.queryByRole('button', { name: /查看聽眾名單/ })).toBeNull()
    })

    it('renders the room pill with channel name, 4 avatars +N, requester ring, and toggles the listeners tab', async () => {
      render(
        <Host
          player={playerState({
            voiceChannelName: 'Music Lounge',
            listeners: manyListeners,
          })}
        />,
      )
      await userEvent.click(screen.getByRole('button', { name: 'open' }))
      const roomBtn = screen.getByRole('button', { name: 'Music Lounge，查看聽眾名單（6 位）' })
      expect(roomBtn).toBeInTheDocument()
      expect(roomBtn).toHaveTextContent('Music Lounge')
      expect(roomBtn).toHaveTextContent('+2')
      expect(roomBtn.querySelectorAll('[data-requester="true"]')).toHaveLength(1)

      await userEvent.click(roomBtn)
      expect(screen.getByRole('tab', { name: '聽眾' })).toHaveAttribute('aria-selected', 'true')

      const closeBtn = screen.getByRole('button', { name: 'Music Lounge，收起聽眾名單（6 位）' })
      await userEvent.click(closeBtn)
      await panelGone()
    })

    it('pulses the acting member avatar on live SSE activity and respects reduced motion', () => {
      vi.useFakeTimers()
      const p = playerState({ voiceChannelName: 'Lounge', listeners: manyListeners })
      const { rerender } = render(<FullScreenPlayer player={p} disabled={false} actions={fakeActions()} viewerId="u1" onClose={() => {}} upNext={null} liveActivity={null} />)
      const roomBtn = screen.getByRole('button', { name: /查看聽眾名單/ })
      expect(roomBtn.querySelectorAll('[data-pulsing="true"]')).toHaveLength(0)

      rerender(
        <FullScreenPlayer
          player={p}
          disabled={false}
          actions={fakeActions()}
          viewerId="u1"
          onClose={() => {}}
          upNext={null}
          liveActivity={{ seq: 1, activity: actItem('a1', 'u2', 'Aiko') }}
        />,
      )
      expect(roomBtn.querySelectorAll('[data-pulsing="true"]')).toHaveLength(1)
      act(() => void vi.advanceTimersByTime(1250))
      expect(roomBtn.querySelectorAll('[data-pulsing="true"]')).toHaveLength(0)

      // Reduced motion disables pulse animation.
      rerender(
        <MotionConfig reducedMotion="always">
          <FullScreenPlayer
            player={p}
            disabled={false}
            actions={fakeActions()}
            viewerId="u1"
            onClose={() => {}}
            upNext={null}
            liveActivity={{ seq: 2, activity: actItem('a2', 'u3', 'Marcus') }}
          />
        </MotionConfig>,
      )
      expect(screen.getByRole('button', { name: /查看聽眾名單/ }).querySelectorAll('[data-pulsing="true"]')).toHaveLength(0)
    })

    it('renders only other members live whispers, ignores snapshot and own actions, caps at 2, and auto-dismisses', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
      const snapshot = actItem('snap', 'u2', 'Aiko', { kind: 'join' })
      const p = playerState({ voiceChannelName: 'Lounge', listeners: manyListeners, roomActivities: [snapshot] })
      const { rerender } = render(
        <MotionConfig reducedMotion="always">
          <FullScreenPlayer player={p} disabled={false} actions={fakeActions()} viewerId="u1" onClose={() => {}} upNext={null} liveActivity={null} />
        </MotionConfig>,
      )

      // Initial snapshot entry must not appear as a whisper.
      expect(document.querySelectorAll('[data-whisper]')).toHaveLength(0)

      // Viewer's own live action must not appear as a whisper.
      rerender(
        <MotionConfig reducedMotion="always">
          <FullScreenPlayer player={p} disabled={false} actions={fakeActions()} viewerId="u1" onClose={() => {}} upNext={null} liveActivity={{ seq: 1, activity: actItem('mine', 'u1', 'Mei') }} />
        </MotionConfig>,
      )
      expect(document.querySelectorAll('[data-whisper]')).toHaveLength(0)

      // Other members' live events appear and cap at 2.
      rerender(
        <MotionConfig reducedMotion="always">
          <FullScreenPlayer player={p} disabled={false} actions={fakeActions()} viewerId="u1" onClose={() => {}} upNext={null} liveActivity={{ seq: 2, activity: actItem('w1', 'u2', 'Aiko') }} />
        </MotionConfig>,
      )
      rerender(
        <MotionConfig reducedMotion="always">
          <FullScreenPlayer player={p} disabled={false} actions={fakeActions()} viewerId="u1" onClose={() => {}} upNext={null} liveActivity={{ seq: 3, activity: actItem('w2', 'u3', 'Marcus', { kind: 'like' }) }} />
        </MotionConfig>,
      )
      rerender(
        <MotionConfig reducedMotion="always">
          <FullScreenPlayer player={p} disabled={false} actions={fakeActions()} viewerId="u1" onClose={() => {}} upNext={null} liveActivity={{ seq: 4, activity: actItem('w3', 'u4', 'Ken', { kind: 'join' }) }} />
        </MotionConfig>,
      )

      await waitFor(() => expect(document.querySelectorAll('[data-whisper]')).toHaveLength(2))
      const pills = document.querySelectorAll('[data-whisper]')
      expect(pills[0]).toHaveTextContent('Marcus 收藏了這首歌')
      expect(pills[1]).toHaveTextContent('Ken 加入語音頻道')

      act(() => void vi.advanceTimersByTime(4000))
      await waitFor(() => expect(document.querySelectorAll('[data-whisper]')).toHaveLength(0))
    })

    it.each(['dark', 'light'] as const)('has no axe violations with room pill and whispers in %s theme', async (theme) => {
      document.documentElement.setAttribute('data-theme', theme)
      const p = playerState({ voiceChannelName: 'Music Lounge', listeners: manyListeners })
      render(<FullScreenPlayer player={p} disabled={false} actions={fakeActions()} viewerId="u1" onClose={() => {}} upNext={null} liveActivity={{ seq: 1, activity: actItem('w1', 'u2', 'Aiko') }} />)
      expect(screen.getByText('Aiko 跳過《Track w1》')).toBeInTheDocument()
      expect(await axe(document.body)).toHaveNoViolations()
    })
  })
})

describe('FullScreenPlayer background (M17)', () => {
  beforeEach(() => window.localStorage.clear())

  it('draws the viewer\'s style on a canvas, aria-hidden (Liquid here; Classic is the default)', async () => {
    window.localStorage.setItem('dcdj:fx', JSON.stringify({ style: 'liquid', intensity: 80, speed: 100 }))
    render(<Host />)
    await userEvent.click(screen.getByRole('button', { name: 'open' }))
    const dialog = screen.getByRole('dialog', { name: '正在播放' })
    expect(dialog.querySelector('[data-cover-fx="liquid"]')).toHaveAttribute('aria-hidden', 'true')
    expect(dialog).not.toHaveAttribute('data-scheme')
  })

  it('uses the old wash for Classic and the dark scope (data-scheme) for Neon', async () => {
    window.localStorage.setItem('dcdj:fx', JSON.stringify({ style: 'classic', intensity: 80, speed: 100 }))
    const classic = render(<Host />)
    await userEvent.click(screen.getByRole('button', { name: 'open' }))
    expect(screen.getByRole('dialog').querySelector('[data-cover-wash]')).toBeInTheDocument()
    expect(screen.getByRole('dialog').querySelector('canvas')).toBeNull()
    classic.unmount()

    window.localStorage.setItem('dcdj:fx', JSON.stringify({ style: 'neon', intensity: 80, speed: 100 }))
    render(<Host />)
    await userEvent.click(screen.getByRole('button', { name: 'open' }))
    expect(screen.getByRole('dialog')).toHaveAttribute('data-scheme', 'dark')
  })

  it('has no axe violations with a canvas background', async () => {
    render(<Host />)
    await userEvent.click(screen.getByRole('button', { name: 'open' }))
    expect(await axe(document.body)).toHaveNoViolations()
  })
})
