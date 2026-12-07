import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { axe } from 'vitest-axe'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { api } from '@/api/client.ts'
import { resetRadioStations } from '@/hooks/useRadioStations.ts'
import { fakeActions, playerState } from '@/test/fixtures.ts'
import type { LiveRoomActivity } from '@/types.ts'
import { PlayerBar } from './PlayerBar.tsx'

function setup(player = playerState(), disabled = false, onOpenListeners?: () => void, liveActivity?: LiveRoomActivity | null) {
  const actions = fakeActions()
  const onExpand = vi.fn()
  const view = render(<PlayerBar player={player} disabled={disabled} actions={actions} onExpand={onExpand} onOpenListeners={onOpenListeners} liveActivity={liveActivity} />)
  return { ...view, actions, onExpand }
}

describe('PlayerBar', () => {
  it('during a quiz game turns everything off: no transport, no like, no full screen', async () => {
    const actions = fakeActions()
    const onExpand = vi.fn()
    render(<PlayerBar player={playerState()} disabled={false} quizLock actions={actions} onExpand={onExpand} />)
    expect(screen.getByRole('button', { name: '暫停' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '下一首' })).toBeDisabled()
    expect(screen.queryByRole('button', { name: /喜歡/ })).toBeNull()
    expect(screen.getByRole('button', { name: '展開全螢幕' })).toBeDisabled()
  })

  it('shows the track, who requested it and the times', () => {
    setup()
    expect(screen.getByText('Song 1')).toBeInTheDocument()
    expect(screen.getByText('Mei 點播')).toBeInTheDocument()
    expect(screen.getByText('0:42')).toBeInTheDocument()
    expect(screen.getByText('3:51')).toBeInTheDocument()
  })

  it('describes progress for screen readers', () => {
    setup()
    expect(screen.getByRole('slider', { name: '播放進度' })).toHaveAttribute('aria-valuetext', '0 分 42 秒,共 3 分 51 秒')
  })

  it('wires the transport buttons to the actions', async () => {
    const { actions } = setup()
    await userEvent.click(screen.getByRole('button', { name: '暫停' }))
    expect(actions.togglePause).toHaveBeenCalledOnce()
    await userEvent.click(screen.getByRole('button', { name: '下一首' }))
    expect(actions.skip).toHaveBeenCalledOnce()
    await userEvent.click(screen.getByRole('button', { name: '上一首' }))
    expect(actions.previous).toHaveBeenCalledOnce()
    await userEvent.click(screen.getByRole('button', { name: '隨機排序' }))
    expect(actions.shuffle).toHaveBeenCalledOnce()
  })

  it('shows play when paused', () => {
    setup(playerState({ paused: true }))
    expect(screen.getByRole('button', { name: '播放' })).toBeInTheDocument()
  })

  it('has an autoplay toggle, whose pressed state follows the player', async () => {
    const { actions, rerender, onExpand } = setup(playerState({ autoplay: false }))
    const toggle = screen.getByRole('button', { name: '自動播放' })
    expect(toggle).toHaveAttribute('aria-pressed', 'false')
    await userEvent.click(toggle)
    expect(actions.setAutoplay).toHaveBeenLastCalledWith(true)
    rerender(<PlayerBar player={playerState({ autoplay: true })} disabled={false} actions={actions} onExpand={onExpand} />)
    expect(screen.getByRole('button', { name: '自動播放' })).toHaveAttribute('aria-pressed', 'true')
    await userEvent.click(screen.getByRole('button', { name: '自動播放' }))
    expect(actions.setAutoplay).toHaveBeenLastCalledWith(false)
  })

  it('turns the autoplay toggle off while blocked', () => {
    setup(playerState(), true)
    expect(screen.getByRole('button', { name: '自動播放' })).toBeDisabled()
  })

  it('cycles the loop mode and badges single-track loop', async () => {
    const { actions, rerender, onExpand } = setup(playerState({ loop: 'off' }))
    await userEvent.click(screen.getByRole('button', { name: '循環模式:關閉' }))
    expect(actions.setLoop).toHaveBeenLastCalledWith('track')
    rerender(<PlayerBar player={playerState({ loop: 'track' })} disabled={false} actions={actions} onExpand={onExpand} />)
    const loop = screen.getByRole('button', { name: '循環模式:單曲' })
    expect(loop).toHaveAttribute('aria-pressed', 'true')
    expect(loop).toHaveTextContent('1')
    await userEvent.click(loop)
    expect(actions.setLoop).toHaveBeenLastCalledWith('queue')
    rerender(<PlayerBar player={playerState({ loop: 'queue' })} disabled={false} actions={actions} onExpand={onExpand} />)
    expect(screen.getByRole('button', { name: '循環模式:整個佇列' })).not.toHaveTextContent('1')
  })

  it('has no volume control: the volume is the server setting, and each listener has their own in Discord', () => {
    setup()
    expect(screen.queryByRole('slider', { name: '音量' })).toBeNull()
  })

  it('expands from the cover and title and from the expand button', async () => {
    const { onExpand } = setup()
    await userEvent.click(screen.getByRole('button', { name: /^Song 1/ }))
    await userEvent.click(screen.getByRole('button', { name: '展開全螢幕' }))
    expect(onExpand).toHaveBeenCalledTimes(2)
  })

  describe('click anywhere to expand', () => {
    const bar = () => screen.getByRole('region', { name: '播放器' })

    it('expands from the bar background', async () => {
      const { onExpand } = setup()
      await userEvent.click(bar())
      expect(onExpand).toHaveBeenCalledOnce()
    })

    it('leaves the controls to themselves: play/pause and the progress bar', async () => {
      const { onExpand, actions } = setup()
      await userEvent.click(screen.getByRole('button', { name: '暫停' }))
      expect(actions.togglePause).toHaveBeenCalledOnce()
      // The slider's hidden input, its group and the thumb all sit inside the slider.
      const progress = screen.getByRole('slider', { name: '播放進度' })
      await userEvent.click(progress)
      await userEvent.click(progress.closest('[role="group"]')!)
      expect(onExpand).not.toHaveBeenCalled()
    })

    it('does nothing while idle', async () => {
      const { onExpand } = setup(playerState({ current: null, queue: [] }))
      await userEvent.click(bar())
      expect(onExpand).not.toHaveBeenCalled()
      expect(bar()).not.toHaveClass('cursor-pointer')
    })

    it('is not a button itself: the buttons stay the keyboard path', () => {
      setup()
      expect(bar()).not.toHaveAttribute('role')
      expect(bar()).not.toHaveAttribute('tabindex')
      expect(bar()).toHaveClass('cursor-pointer')
    })

    it('ignores a drag, even one that ends on the background', async () => {
      const { onExpand } = setup()
      const progress = screen.getByRole('slider', { name: '播放進度' })
      await userEvent.pointer([
        { keys: '[MouseLeft>]', target: bar(), coords: { clientX: 10, clientY: 10 } },
        { target: bar(), coords: { clientX: 80, clientY: 10 } },
        { keys: '[/MouseLeft]', target: bar(), coords: { clientX: 80, clientY: 10 } },
      ])
      expect(onExpand).not.toHaveBeenCalled()
      // Pressed on a slider, released on the background.
      await userEvent.pointer([
        { keys: '[MouseLeft>]', target: progress, coords: { clientX: 10, clientY: 10 } },
        { keys: '[/MouseLeft]', target: bar(), coords: { clientX: 12, clientY: 10 } },
      ])
      expect(onExpand).not.toHaveBeenCalled()
      // A press that barely moves is still a click.
      await userEvent.pointer([
        { keys: '[MouseLeft>]', target: bar(), coords: { clientX: 10, clientY: 10 } },
        { keys: '[/MouseLeft]', target: bar(), coords: { clientX: 12, clientY: 11 } },
      ])
      expect(onExpand).toHaveBeenCalledOnce()
    })

    it('does not expand while text is selected', async () => {
      const { onExpand } = setup()
      const range = document.createRange()
      range.selectNodeContents(screen.getByText('Song 1'))
      window.getSelection()!.removeAllRanges()
      window.getSelection()!.addRange(range)
      // A drag-select ends with its text still selected (a plain click would have cleared it first).
      fireEvent.click(bar())
      expect(onExpand).not.toHaveBeenCalled()
      window.getSelection()!.removeAllRanges()
    })
  })

  it('shows the nothing-playing state with the controls off', () => {
    setup(playerState({ current: null, queue: [] }))
    expect(screen.getByText('目前沒有播放')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '暫停' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '展開全螢幕' })).toBeDisabled()
  })

  it('disables every control while blocked', () => {
    setup(playerState(), true)
    for (const name of ['隨機排序', '上一首', '暫停', '下一首', '循環模式:關閉']) {
      expect(screen.getByRole('button', { name })).toBeDisabled()
    }
    expect(screen.getByRole('slider', { name: '播放進度' })).toBeDisabled()
  })

  it.each([
    ['playing', playerState()],
    ['nothing playing', playerState({ current: null })],
    ['blocked', playerState()],
  ])('has no axe violations (%s)', async (name, player) => {
    const { container } = setup(player, name === 'blocked')
    expect(await axe(container)).toHaveNoViolations()
  })

  describe('listeners avatar stack and tooltip (M22)', () => {
    const listeners = [
      { id: 'u1', name: 'Mei', dj: false, inWeb: true },
      { id: 'u2', name: 'Aiko', dj: true, inWeb: false },
    ]
    const sixListeners = [
      ...listeners,
      { id: 'u3', name: 'Marcus', dj: false, inWeb: false },
      { id: 'u4', name: 'Ken', dj: false, inWeb: true },
      { id: 'u5', name: 'Yuki', dj: false, inWeb: false },
      { id: 'u6', name: 'Sora', dj: false, inWeb: false },
    ]

    afterEach(() => {
      document.documentElement.removeAttribute('data-theme')
      vi.useRealTimers()
    })

    it('renders avatar stack (max 4 +N), keeps accessible name, and calls onOpenListeners', async () => {
      const onOpenListeners = vi.fn()
      const { container } = setup(playerState({ listeners: sixListeners }), false, onOpenListeners)
      const btn = screen.getByRole('button', { name: '查看聽眾名單（6 位）' })
      expect(btn).toHaveTextContent('6')
      expect(btn).toHaveTextContent('+2')
      expect(btn).toHaveClass('tabular-nums')
      expect(btn.querySelectorAll('[data-requester="true"]')).toHaveLength(1)
      const expand = screen.getByRole('button', { name: '展開全螢幕' })
      expect(btn.compareDocumentPosition(expand) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      await userEvent.click(btn)
      expect(onOpenListeners).toHaveBeenCalledOnce()
      expect(await axe(container)).toHaveNoViolations()
    })

    it('pulses on live activity without rendering any floating text bubble', () => {
      vi.useFakeTimers()
      const onOpenListeners = vi.fn()
      const p = playerState({ listeners })
      const { rerender, actions, onExpand } = setup(p, false, onOpenListeners, null)
      const btn = screen.getByRole('button', { name: '查看聽眾名單（2 位）' })
      expect(btn.querySelectorAll('[data-pulsing="true"]')).toHaveLength(0)

      rerender(
        <PlayerBar
          player={p}
          disabled={false}
          actions={actions}
          onExpand={onExpand}
          onOpenListeners={onOpenListeners}
          liveActivity={{ seq: 1, activity: { id: 'a1', kind: 'skip', title: 'Song 1', actor: { id: 'u2', name: 'Aiko' }, at: '2026-11-24T06:00:00.000Z' } }}
        />,
      )
      expect(btn.querySelectorAll('[data-pulsing="true"]')).toHaveLength(1)
      expect(screen.queryByText(/Aiko 跳過/)).toBeNull()
      act(() => void vi.advanceTimersByTime(1250))
      expect(btn.querySelectorAll('[data-pulsing="true"]')).toHaveLength(0)
    })

    it('shows voice channel, listener statuses, and latest activity in the focus tooltip', async () => {
      const onOpenListeners = vi.fn()
      setup(
        playerState({
          voiceChannelName: 'Music Lounge',
          listeners,
          roomActivities: [{ id: 'a1', kind: 'play', title: 'Lemon', actor: { id: 'u2', name: 'Aiko' }, at: '2026-11-24T06:00:00.000Z' }],
        }),
        false,
        onOpenListeners,
      )
      screen.getByRole('button', { name: '自動播放' }).focus()
      await userEvent.tab()
      const btn = screen.getByRole('button', { name: '查看聽眾名單（2 位）' })
      expect(btn).toHaveFocus()
      const tip = await screen.findByRole('tooltip')
      expect(tip).toHaveTextContent('Music Lounge')
      expect(tip).toHaveTextContent('2 位聽眾')
      expect(tip).toHaveTextContent('Mei')
      expect(tip).toHaveTextContent('網頁中')
      expect(tip).toHaveTextContent('Aiko')
      expect(tip).toHaveTextContent('語音中')
      expect(tip).toHaveTextContent('Aiko 點播了《Lemon》')
    })

    it('falls back to the generic voice channel label in the tooltip when voiceChannelName is null', async () => {
      setup(playerState({ voiceChannelName: null, listeners }), false, vi.fn())
      screen.getByRole('button', { name: '自動播放' }).focus()
      await userEvent.tab()
      const tip = await screen.findByRole('tooltip')
      expect(tip).toHaveTextContent('語音頻道')
      expect(tip).toHaveTextContent('2 位聽眾')
    })

    it.each(['dark', 'light'] as const)('has no axe violations with avatar stack in %s theme', async (theme) => {
      document.documentElement.setAttribute('data-theme', theme)
      const { container } = setup(playerState({ voiceChannelName: 'Music Lounge', listeners: sixListeners }), false, vi.fn())
      expect(await axe(container)).toHaveNoViolations()
    })

    it('is hidden when idle, when listeners is empty/missing, or when onOpenListeners is omitted', () => {
      const onOpenListeners = vi.fn()
      const { unmount } = setup(playerState({ current: null, listeners }), false, onOpenListeners)
      expect(screen.queryByRole('button', { name: /查看聽眾名單/ })).toBeNull()
      unmount()
      const empty = setup(playerState({ listeners: [] }), false, onOpenListeners)
      expect(screen.queryByRole('button', { name: /查看聽眾名單/ })).toBeNull()
      empty.unmount()
      setup(playerState({ listeners }), false, undefined)
      expect(screen.queryByRole('button', { name: /查看聽眾名單/ })).toBeNull()
    })
  })
})

describe('PlayerBar radio (M24)', () => {
  afterEach(() => {
    resetRadioStations()
    vi.restoreAllMocks()
  })
  const stations = [{ id: 'lofi', name: { en: 'Lo-fi', 'zh-TW': 'Lo-fi' }, colors: ['#7c6f9b', '#d8a48f'], icon: 'Coffee', available: true }]

  it('offers the stations while the radio is off, next to autoplay', async () => {
    vi.spyOn(api, 'radioStations').mockResolvedValue({ stations })
    const actions = { ...fakeActions(), setRadio: vi.fn() }
    render(<PlayerBar player={playerState()} disabled={false} actions={actions} onExpand={vi.fn()} />)
    await userEvent.click(await screen.findByRole('button', { name: '選擇電台' }))
    await userEvent.click(screen.getByRole('menuitem', { name: /Lo-fi/ }))
    expect(actions.setRadio).toHaveBeenCalledWith('lofi')
    expect(screen.getByRole('button', { name: '自動播放' })).toBeInTheDocument()
  })

  it('shows the on-air capsule instead of autoplay while the radio plays', async () => {
    vi.spyOn(api, 'radioStations').mockResolvedValue({ stations })
    const actions = { ...fakeActions(), setRadio: vi.fn() }
    const current = { id: '1', title: 'Song 1', url: 'https://y/1', durationMs: 231_000, requestedBy: { id: 'radio:lofi', name: 'Lo-fi' }, channel: 'Lofi Girl' }
    const player = playerState({ current, radio: { stationId: 'lofi' } })
    render(<PlayerBar player={player} disabled={false} actions={actions} onExpand={vi.fn()} />)
    expect(await screen.findByRole('button', { name: '電台:Lo-fi' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '自動播放' })).toBeNull()
    // The capsule names the station: the requester line shows the channel instead of repeating it.
    expect(screen.getByText('Lofi Girl')).toBeInTheDocument()
    expect(screen.queryByText('電台・Lo-fi')).toBeNull()
  })

  it('names the station with a radio icon, no separator dot, when a radio track plays with the radio off', async () => {
    vi.spyOn(api, 'radioStations').mockResolvedValue({ stations })
    const current = { id: '1', title: 'Song 1', url: 'https://y/1', durationMs: 231_000, requestedBy: { id: 'radio:lofi', name: 'Lo-fi' } }
    render(<PlayerBar player={playerState({ current })} disabled={false} actions={{ ...fakeActions(), setRadio: vi.fn() }} onExpand={vi.fn()} />)
    const line = (await screen.findAllByText('Lo-fi'))[0]!.closest('span.block')!
    expect(line).toHaveTextContent('電台Lo-fi') // the visually hidden word, then the name
    expect(line).not.toHaveTextContent('·')
  })
})
