import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { showToast, toast } from '@/ui/Toast.tsx'
import { ApiError, type GuildView } from '@/api/client.ts'
import type { StreamHandlers } from '@/api/stream.ts'
import type { PlayerState, QuizState, RoomActivity, Track } from '@/types.ts'
import { OFFLINE_AFTER_MS, QUIZ_STALE_GRACE_MS, RETRY_MAX_MS, retryDelay, STALE_AFTER_MS, STALE_ON_VISIBLE_MS, useGuildSession, type SessionDeps } from './useGuildSession.ts'

vi.mock('@/ui/Toast.tsx', () => ({ toast: { error: vi.fn(), success: vi.fn(), message: vi.fn() }, showToast: vi.fn() }))

const track = (id: string, durationMs = 60_000): Track => ({ id, title: `Song ${id}`, url: `https://x/${id}`, durationMs, requestedBy: { id: '1', name: 'Mei' } })
const state = (over: Partial<PlayerState> = {}): PlayerState => ({ current: track('1'), positionMs: 10_000, paused: false, loop: 'off', volume: 100, queue: [track('2')], ...over })
const view = (over: Partial<GuildView> = {}): GuildView => ({ guild: { id: '1', name: 'Lab' }, block: null, state: state(), ...over })

function setup(initial: GuildView | Error = view()) {
  let t = 1_000_000
  let handlers!: StreamHandlers
  const stop = vi.fn()
  const api = {
    guild: vi.fn(async () => {
      if (initial instanceof Error) throw initial
      return initial
    }),
    play: vi.fn(async () => ({ track: track('9'), position: 0, added: 1, skipped: 0 })),
    pause: vi.fn(async () => undefined),
    resume: vi.fn(async () => undefined),
    skip: vi.fn(async () => undefined),
    stop: vi.fn(async () => undefined),
    shuffle: vi.fn(async () => undefined),
    setLoop: vi.fn(async () => undefined),
    setAutoplay: vi.fn(async (_id: string, enabled: boolean) => ({ autoplay: enabled })),
    startRadio: vi.fn(async (_id: string, stationId: string) => ({ stationId })),
    stopRadio: vi.fn(async (_id: string) => undefined),
    seek: vi.fn(async () => undefined),
    remove: vi.fn(async () => undefined),
    move: vi.fn(async () => undefined),
    jump: vi.fn(async () => undefined),
    clear: vi.fn(async (): Promise<{ cleared: number; undoToken: string | null }> => ({ cleared: 3, undoToken: 'tok' })),
    clearUndo: vi.fn(async () => ({ restored: 3 })),
    search: vi.fn(async () => []),
    previous: vi.fn(async () => ({ restarted: false })),
    resumeSaved: vi.fn(async () => ({ restored: 4 })),
    discardSaved: vi.fn(async () => undefined),
    history: vi.fn(async () => ({ items: [], nextBefore: null })),
    historyPlay: vi.fn(async () => ({ track: track('9'), position: 2, added: 1, skipped: 0 })),
    favoritesPlay: vi.fn(async () => ({ track: track('9'), position: 0, added: 3, skipped: 0, playlistTitle: '喜歡的歌曲' })),
    quiz: vi.fn(async (): Promise<{ quiz: QuizState | null; myAnswer: number | null; serverTime: number }> => ({ quiz: null, myAnswer: null, serverTime: 1_000_000 })),
    answerQuiz: vi.fn(async (_id: string, _round: number, _choice: number) => undefined),
  }
  const connect = vi.fn((_id: string, h: StreamHandlers) => {
    handlers = h
    return stop
  })
  const deps = { api, connect, now: () => t } as unknown as Partial<SessionDeps>
  const hook = renderHook(() => useGuildSession('1', deps))
  return { ...hook, api, connect, stop, handlers: () => handlers, advance: (ms: number) => void (t += ms) }
}

beforeEach(() => vi.clearAllMocks())

describe('loading and access', () => {
  it('loads the snapshot, then opens the live stream', async () => {
    const s = setup()
    expect(s.result.current.status).toBe('loading')
    await waitFor(() => expect(s.result.current.status).toBe('ready'))
    expect(s.result.current.guild?.name).toBe('Lab')
    expect(s.result.current.player.current?.title).toBe('Song 1')
    expect(s.connect).toHaveBeenCalledWith('1', expect.any(Object))
  })

  it('reports a signed-out viewer and a guild they cannot access, without opening a stream', async () => {
    const out = setup(new ApiError(401, 'unauthenticated', 'x'))
    await waitFor(() => expect(out.result.current.status).toBe('unauthenticated'))
    const gone = setup(new ApiError(404, 'not_found', 'x'))
    await waitFor(() => expect(gone.result.current.status).toBe('not-found'))
    expect(out.connect).not.toHaveBeenCalled()
    expect(gone.connect).not.toHaveBeenCalled()
  })

  it('surfaces other failures with a retry', async () => {
    const s = setup(new ApiError(503, 'failed', '音樂服務暫時無法使用'))
    await waitFor(() => expect(s.result.current.status).toBe('error'))
    expect(s.result.current.error).toContain('音樂服務')
    s.result.current.retry()
    await waitFor(() => expect(s.api.guild).toHaveBeenCalledTimes(2))
  })

  it('closes the stream on unmount', async () => {
    const s = setup()
    await waitFor(() => expect(s.connect).toHaveBeenCalled())
    s.unmount()
    expect(s.stop).toHaveBeenCalled()
  })
})

describe('live updates', () => {
  it('replaces the player and the block reason from pushed state', async () => {
    const s = setup(view({ block: 'join-voice' }))
    await waitFor(() => expect(s.result.current.status).toBe('ready'))
    expect(s.result.current.block).toBe('join-voice')
    act(() => s.handlers().onState({ state: state({ paused: true, volume: 40 }), block: null, serverTime: 1 }))
    expect(s.result.current.player).toMatchObject({ paused: true, volume: 40 })
    expect(s.result.current.block).toBeNull()
  })

  it('keeps the previous block reason when a state push carries none (never treats it as blocked)', async () => {
    const s = setup(view({ block: null }))
    await waitFor(() => expect(s.result.current.status).toBe('ready'))
    act(() => s.handlers().onState({ state: state(), serverTime: 1 } as never))
    expect(s.result.current.block).toBeNull()
  })

  it('updates only the block reason on an access push, and handles being removed from the server', async () => {
    const s = setup(view({ block: null }))
    await waitFor(() => expect(s.result.current.status).toBe('ready'))
    act(() => s.handlers().onAccess({ block: 'other-channel' }))
    expect(s.result.current.block).toBe('other-channel')
    expect(s.result.current.player.current?.id).toBe('1')
    act(() => s.handlers().onNotice({ kind: 'revoked' }))
    expect(s.result.current.status).toBe('not-found')
  })

  it('updates only player.listeners (and voiceChannelName when present) when a listeners event arrives', async () => {
    const s = setup(view({ block: null, state: state({ voiceChannelName: 'General' }) }))
    await waitFor(() => expect(s.result.current.status).toBe('ready'))
    const listeners = [
      { id: 'u1', name: 'Mei', dj: true, inWeb: true },
      { id: 'u2', name: 'Aiko', dj: false, inWeb: false },
    ]
    act(() => s.handlers().onListeners?.({ listeners }))
    expect(s.result.current.player.listeners).toEqual(listeners)
    expect(s.result.current.player.voiceChannelName).toBe('General')
    expect(s.result.current.player.current?.id).toBe('1')

    act(() => s.handlers().onListeners?.({ listeners, voiceChannelName: 'Music Lounge' }))
    expect(s.result.current.player.voiceChannelName).toBe('Music Lounge')

    act(() => s.handlers().onListeners?.({ listeners: [], voiceChannelName: null }))
    expect(s.result.current.player.voiceChannelName).toBeNull()
  })

  it('tracks live SSE activities separately from initial snapshot and state history, dedupes by id and caps at 20', async () => {
    const snapActivity: RoomActivity = { id: 'snap-1', kind: 'join', actor: { id: 'u2', name: 'Aiko' }, at: '2026-11-24T05:00:00.000Z' }
    const s = setup(view({ state: state({ roomActivities: [snapActivity] }) }))
    await waitFor(() => expect(s.result.current.status).toBe('ready'))
    expect(s.result.current.player.roomActivities).toEqual([snapActivity])
    expect(s.result.current.liveActivity).toBeNull()

    // Reconnect / SSE state snapshot must NOT trigger liveActivity.
    act(() => s.handlers().onState({ state: state({ roomActivities: [snapActivity] }), block: null, serverTime: 1 }))
    expect(s.result.current.liveActivity).toBeNull()

    // Live SSE activity prepends, dedupes by id, caps at 20, and bumps monotonic liveActivity.seq.
    for (let i = 1; i <= 22; i++) {
      const a: RoomActivity = { id: `live-${i}`, kind: 'play', title: `Track ${i}`, actor: { id: 'u2', name: 'Aiko' }, at: '2026-11-24T06:00:00.000Z' }
      act(() => s.handlers().onActivity?.({ activity: a }))
    }
    expect(s.result.current.liveActivity?.seq).toBe(22)
    expect(s.result.current.liveActivity?.activity.id).toBe('live-22')
    expect(s.result.current.player.roomActivities).toHaveLength(20)
    expect(s.result.current.player.roomActivities?.[0]?.id).toBe('live-22')

    // Dedupe: sending live-20 again moves it to the front without increasing length.
    const dup: RoomActivity = { id: 'live-20', kind: 'play', title: 'Track 20', actor: { id: 'u2', name: 'Aiko' }, at: '2026-11-24T06:01:00.000Z' }
    act(() => s.handlers().onActivity?.({ activity: dup }))
    expect(s.result.current.player.roomActivities).toHaveLength(20)
    expect(s.result.current.player.roomActivities?.[0]?.id).toBe('live-20')
    expect(s.result.current.player.roomActivities?.filter((a) => a.id === 'live-20')).toHaveLength(1)
    expect(s.result.current.liveActivity?.seq).toBe(23)
  })

  it('advances the position with the clock and freezes it when paused', async () => {
    const s = setup()
    await waitFor(() => expect(s.result.current.status).toBe('ready'))
    act(() => {
      s.advance(5_000)
      s.handlers().onTick({ positionMs: 10_000, paused: false, serverTime: 1 })
    })
    expect(s.result.current.player.positionMs).toBe(10_000) // re-anchored at "now"
    act(() => s.handlers().onTick({ positionMs: 30_000, paused: true, serverTime: 2 }))
    act(() => s.advance(60_000))
    expect(s.result.current.player.positionMs).toBe(30_000)
  })

  it('shows a toast when a track fails to play', async () => {
    const s = setup()
    await waitFor(() => expect(s.result.current.status).toBe('ready'))
    act(() => s.handlers().onNotice({ kind: 'trackError', title: 'Broken' }))
    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('Broken'))
  })

  it('says why a quiz lobby closed for want of songs', async () => {
    const s = setup()
    await waitFor(() => expect(s.result.current.status).toBe('ready'))
    act(() => s.handlers().onNotice({ kind: 'quizNotEnough', questionType: 'artist' }))
    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('猜歌手'))
  })
})

describe('connection health', () => {
  it('goes reconnecting, then offline after a while, and disables controls when offline', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      const s = setup()
      await waitFor(() => expect(s.result.current.status).toBe('ready'))
      act(() => s.handlers().onReconnecting())
      expect(s.result.current.connection).toBe('reconnecting')
      expect(s.result.current.block).toBeNull() // still usable while a quick retry is under way

      act(() => void vi.advanceTimersByTime(OFFLINE_AFTER_MS + 1))
      expect(s.result.current.connection).toBe('offline')
      expect(s.result.current.block).toBe('disconnected')

      act(() => s.handlers().onOpen())
      expect(s.result.current.connection).toBe('connected')
    } finally {
      vi.useRealTimers()
    }
  })

  it('re-checks access when the browser gives up on the stream', async () => {
    const s = setup()
    await waitFor(() => expect(s.result.current.status).toBe('ready'))
    s.api.guild.mockRejectedValueOnce(new ApiError(401, 'unauthenticated', 'x'))
    act(() => s.handlers().onClosed())
    await waitFor(() => expect(s.result.current.status).toBe('unauthenticated'))
  })
})

describe('stream reconnect', () => {
  const closed = async (s: ReturnType<typeof setup>) => {
    await act(async () => {
      s.handlers().onClosed()
    })
    await waitFor(() => expect(s.result.current.connection).toBe('offline'))
  }

  it('retryDelay doubles from 1 s up to the cap, with jitter between 50% and 100%', () => {
    expect([0, 1, 2, 3].map((n) => retryDelay(n, () => 1))).toEqual([1000, 2000, 4000, 8000])
    expect(retryDelay(20, () => 1)).toBe(RETRY_MAX_MS)
    expect(retryDelay(0, () => 0)).toBe(500)
  })

  it('a replaced notice goes offline with that reason and never reconnects by itself', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      const s = setup()
      await waitFor(() => expect(s.result.current.status).toBe('ready'))
      act(() => s.handlers().onNotice({ kind: 'replaced' }))
      expect(s.result.current.connection).toBe('offline')
      expect(s.result.current.offlineReason).toBe('replaced')
      expect(s.stop).toHaveBeenCalled()
      act(() => void vi.advanceTimersByTime(10 * RETRY_MAX_MS))
      expect(s.connect).toHaveBeenCalledTimes(1)
      // the manual retry still works and clears the reason
      act(() => s.result.current.retry())
      await waitFor(() => expect(s.connect).toHaveBeenCalledTimes(2))
      expect(s.result.current.offlineReason).toBeUndefined()
    } finally {
      vi.useRealTimers()
    }
  })

  it('retries with exponential backoff after the stream closes for good, never in a tight loop', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    vi.spyOn(Math, 'random').mockReturnValue(1) // no jitter reduction
    try {
      const s = setup()
      await waitFor(() => expect(s.result.current.status).toBe('ready'))
      expect(s.connect).toHaveBeenCalledTimes(1)

      await closed(s)
      act(() => void vi.advanceTimersByTime(900))
      expect(s.connect).toHaveBeenCalledTimes(1) // not before 1 s
      act(() => void vi.advanceTimersByTime(200))
      expect(s.connect).toHaveBeenCalledTimes(2)

      await closed(s) // fails again: 2 s
      act(() => void vi.advanceTimersByTime(1900))
      expect(s.connect).toHaveBeenCalledTimes(2)
      act(() => void vi.advanceTimersByTime(200))
      expect(s.connect).toHaveBeenCalledTimes(3)

      await closed(s) // 4 s
      act(() => void vi.advanceTimersByTime(3900))
      expect(s.connect).toHaveBeenCalledTimes(3)
      act(() => void vi.advanceTimersByTime(200))
      expect(s.connect).toHaveBeenCalledTimes(4)
    } finally {
      vi.restoreAllMocks()
      vi.useRealTimers()
    }
  })

  it('a successful open resets the backoff to 1 s', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    vi.spyOn(Math, 'random').mockReturnValue(1)
    try {
      const s = setup()
      await waitFor(() => expect(s.result.current.status).toBe('ready'))
      await closed(s)
      act(() => void vi.advanceTimersByTime(1001))
      await closed(s)
      act(() => void vi.advanceTimersByTime(2001))
      expect(s.connect).toHaveBeenCalledTimes(3)

      act(() => s.handlers().onOpen())
      expect(s.result.current.connection).toBe('connected')
      await closed(s)
      act(() => void vi.advanceTimersByTime(1001)) // back to 1 s, not 4 s
      expect(s.connect).toHaveBeenCalledTimes(4)
    } finally {
      vi.restoreAllMocks()
      vi.useRealTimers()
    }
  })

  it('stops retrying when the session is signed out', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      const s = setup()
      await waitFor(() => expect(s.result.current.status).toBe('ready'))
      s.api.guild.mockRejectedValueOnce(new ApiError(401, 'unauthenticated', 'x'))
      act(() => s.handlers().onClosed())
      await waitFor(() => expect(s.result.current.status).toBe('unauthenticated'))
      act(() => void vi.advanceTimersByTime(2 * RETRY_MAX_MS))
      expect(s.connect).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('actions', () => {
  it('toggles pause or resume depending on the state the server last reported', async () => {
    const s = setup()
    await waitFor(() => expect(s.result.current.status).toBe('ready'))
    await act(() => s.result.current.actions.togglePause())
    expect(s.api.pause).toHaveBeenCalledWith('1')
    act(() => s.handlers().onState({ state: state({ paused: true }), block: null, serverTime: 1 }))
    await act(() => s.result.current.actions.togglePause())
    expect(s.api.resume).toHaveBeenCalledWith('1')
  })

  it('does not change the screen optimistically: only the server decides', async () => {
    const s = setup()
    await waitFor(() => expect(s.result.current.status).toBe('ready'))
    await act(() => s.result.current.actions.skip())
    expect(s.result.current.player.current?.id).toBe('1') // unchanged until the stream says so
  })

  it('shows the server message as a toast and learns the block reason from a refusal', async () => {
    const s = setup(view({ block: null }))
    await waitFor(() => expect(s.result.current.status).toBe('ready'))
    s.api.skip.mockRejectedValueOnce(new ApiError(403, 'blocked', '你必須和我在同一個語音頻道才能使用這個指令。', 'other-channel'))
    await act(() => s.result.current.actions.skip())
    expect(toast.error).toHaveBeenCalledWith('你必須和我在同一個語音頻道才能使用這個指令。')
    expect(s.result.current.block).toBe('other-channel')
  })

  it('returns the play result without toasting, so the caller words the confirmation once', async () => {
    const s = setup()
    await waitFor(() => expect(s.result.current.status).toBe('ready'))
    const r = await act(() => s.result.current.actions.play('lofi'))
    expect(s.api.play).toHaveBeenCalledWith('1', 'lofi')
    expect(r?.track.id).toBe('9')
    expect(toast.success).not.toHaveBeenCalled()
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('toasts a failed play and resolves undefined', async () => {
    const s = setup()
    await waitFor(() => expect(s.result.current.status).toBe('ready'))
    s.api.play.mockRejectedValueOnce(new ApiError(502, 'failed', '找不到這首歌。'))
    expect(await act(() => s.result.current.actions.play('x'))).toBeUndefined()
    expect(toast.error).toHaveBeenCalledWith('找不到這首歌。')
  })

  it('searches with the abort signal and without toasting errors', async () => {
    const s = setup()
    await waitFor(() => expect(s.result.current.status).toBe('ready'))
    const controller = new AbortController()
    await act(() => s.result.current.actions.search('lofi', controller.signal))
    expect(s.api.search).toHaveBeenCalledWith('1', 'lofi', controller.signal)
    s.api.search.mockRejectedValueOnce(new ApiError(429, 'rate_limited', 'slow', undefined, 7))
    await expect(s.result.current.actions.search('lofi')).rejects.toMatchObject({ retryAfterSec: 7 })
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('removes by position: true on success without a toast, undefined with a toast on failure', async () => {
    const s = setup(view({ block: null }))
    await waitFor(() => expect(s.result.current.status).toBe('ready'))
    expect(await act(() => s.result.current.actions.remove(2))).toBe(true)
    expect(s.api.remove).toHaveBeenCalledWith('1', 2, undefined)
    expect(toast.error).not.toHaveBeenCalled()
    s.api.remove.mockRejectedValueOnce(new ApiError(500, 'failed', '出錯了。'))
    expect(await act(() => s.result.current.actions.remove(2))).toBeUndefined()
    expect(toast.error).toHaveBeenCalledWith('出錯了。')
  })

  it('passes the track id through, and toasts the server message when the queue changed under it', async () => {
    const s = setup(view({ block: null }))
    await waitFor(() => expect(s.result.current.status).toBe('ready'))
    expect(await act(() => s.result.current.actions.remove(2, 't9'))).toBe(true)
    expect(s.api.remove).toHaveBeenCalledWith('1', 2, 't9')
    s.api.remove.mockRejectedValueOnce(new ApiError(409, 'queue_changed', '佇列剛剛變動了，請再試一次'))
    expect(await act(() => s.result.current.actions.remove(2, 't9'))).toBeUndefined()
    expect(toast.error).toHaveBeenCalledWith('佇列剛剛變動了，請再試一次')
  })

  it('exposes the server features, and treats a missing field as off', async () => {
    const on = setup(view({ features: { spotify: true, lyrics: true } }))
    await waitFor(() => expect(on.result.current.status).toBe('ready'))
    expect(on.result.current.features).toEqual({ spotify: true, lyrics: true })
    const off = setup(view())
    await waitFor(() => expect(off.result.current.status).toBe('ready'))
    expect(off.result.current.features).toEqual({ spotify: false, lyrics: false })
  })

  it('passes a placement to play only when given', async () => {
    const s = setup(view({ block: null }))
    await waitFor(() => expect(s.result.current.status).toBe('ready'))
    await act(() => s.result.current.actions.play('q'))
    await act(() => s.result.current.actions.play('q', 'next'))
    expect(s.api.play).toHaveBeenNthCalledWith(1, '1', 'q')
    expect(s.api.play).toHaveBeenNthCalledWith(2, '1', 'q', 'next')
  })

  it('jumps: true on success, undefined with the server message when the queue changed', async () => {
    const s = setup(view({ block: null }))
    await waitFor(() => expect(s.result.current.status).toBe('ready'))
    expect(await act(() => s.result.current.actions.jump(2, 't9'))).toBe(true)
    expect(s.api.jump).toHaveBeenCalledWith('1', 2, 't9')
    expect(toast.error).not.toHaveBeenCalled()
    s.api.jump.mockRejectedValueOnce(new ApiError(409, 'queue_changed', '佇列剛剛變動了，請再試一次'))
    expect(await act(() => s.result.current.actions.jump(2, 't9'))).toBeUndefined()
    expect(toast.error).toHaveBeenCalledWith('佇列剛剛變動了，請再試一次')
  })

  it('clears with an undo toast that lasts 5 seconds; the undo restores and says how many', async () => {
    const s = setup(view({ block: null }))
    await waitFor(() => expect(s.result.current.status).toBe('ready'))
    expect(await act(() => s.result.current.actions.clear())).toBe(3)
    expect(showToast).toHaveBeenCalledOnce()
    const [content, timeout] = vi.mocked(showToast).mock.calls[0]!
    expect(content).toMatchObject({ message: '已清空 3 首', tone: 'success', action: { label: '復原' } })
    expect(timeout).toBe(5000)
    await act(async () => content.action!.onAction())
    expect(s.api.clearUndo).toHaveBeenCalledWith('1', 'tok')
    expect(toast.success).toHaveBeenCalledWith('已復原 3 首')
  })

  it('says it is too late when the undo comes back 410', async () => {
    const s = setup(view({ block: null }))
    await waitFor(() => expect(s.result.current.status).toBe('ready'))
    await act(() => s.result.current.actions.clear())
    s.api.clearUndo.mockRejectedValueOnce(new ApiError(410, 'undo_expired', '已超過時間'))
    await act(async () => vi.mocked(showToast).mock.calls[0]![0].action!.onAction())
    expect(toast.error).toHaveBeenCalledWith('已超過可復原的時間')
    expect(toast.success).not.toHaveBeenCalled()
  })

  it('toasts other undo failures with the server message', async () => {
    const s = setup(view({ block: null }))
    await waitFor(() => expect(s.result.current.status).toBe('ready'))
    await act(() => s.result.current.actions.clear())
    s.api.clearUndo.mockRejectedValueOnce(new ApiError(500, 'failed', '出錯了。'))
    await act(async () => vi.mocked(showToast).mock.calls[0]![0].action!.onAction())
    expect(toast.error).toHaveBeenCalledWith('出錯了。')
  })

  it('offers no undo without a token, and no toast at all when nothing was cleared; a failure is toasted', async () => {
    const s = setup(view({ block: null }))
    await waitFor(() => expect(s.result.current.status).toBe('ready'))
    s.api.clear.mockResolvedValueOnce({ cleared: 2, undoToken: null })
    await act(() => s.result.current.actions.clear())
    expect(vi.mocked(showToast).mock.calls[0]![0].action).toBeUndefined()
    vi.mocked(showToast).mockClear()
    s.api.clear.mockResolvedValueOnce({ cleared: 0, undoToken: null })
    await act(() => s.result.current.actions.clear())
    expect(showToast).not.toHaveBeenCalled()
    s.api.clear.mockRejectedValueOnce(new ApiError(403, 'forbidden', '沒有權限'))
    expect(await act(() => s.result.current.actions.clear())).toBeUndefined()
    expect(toast.error).toHaveBeenCalledWith('沒有權限')
  })

  it('moves: true on success without a toast, undefined with the server message on failure, no local state change', async () => {
    const s = setup(view({ block: null }))
    await waitFor(() => expect(s.result.current.status).toBe('ready'))
    const before = s.result.current.player
    expect(await act(() => s.result.current.actions.move(3, 1, 't9'))).toBe(true)
    expect(s.api.move).toHaveBeenCalledWith('1', 3, 1, 't9')
    expect(toast.error).not.toHaveBeenCalled()
    expect(s.result.current.player).toBe(before)
    s.api.move.mockRejectedValueOnce(new ApiError(409, 'queue_changed', '佇列剛剛變動了，請再試一次'))
    expect(await act(() => s.result.current.actions.move(3, 1, 't9'))).toBeUndefined()
    expect(toast.error).toHaveBeenCalledWith('佇列剛剛變動了，請再試一次')
  })
})

describe('previous, saved queue and history', () => {
  const saved = { count: 4, title: 'Old', thumbnailUrl: null, savedAt: '2026-11-21T10:00:00Z' }
  const idle = (resumable = saved) => view({ state: state({ current: null, queue: [], resumable }) })

  it('asks the server for the previous track', async () => {
    const s = setup()
    await waitFor(() => expect(s.result.current.status).toBe('ready'))
    await act(async () => void (await s.result.current.actions.previous()))
    expect(s.api.previous).toHaveBeenCalledWith('1')
  })

  it('treats a missing resumable as none, and passes a saved one through', async () => {
    const none = setup()
    await waitFor(() => expect(none.result.current.status).toBe('ready'))
    expect(none.result.current.player.resumable).toBeNull()
    const some = setup(idle())
    await waitFor(() => expect(some.result.current.player.resumable).toEqual(saved))
  })

  it('resumes, toasts the count and hides the banner until the server reports another save', async () => {
    const s = setup(idle())
    await waitFor(() => expect(s.result.current.player.resumable).not.toBeNull())
    await act(async () => void (await s.result.current.actions.resumeSaved(saved.savedAt)))
    expect(s.api.resumeSaved).toHaveBeenCalledWith('1')
    expect(toast.success).toHaveBeenCalledWith('已繼續播放，恢復 4 首')
    expect(s.result.current.player.resumable).toBeNull()
    act(() => s.handlers().onState({ state: idle({ ...saved, savedAt: '2026-11-21T12:00:00Z' }).state, block: null, serverTime: 1 }))
    expect(s.result.current.player.resumable?.savedAt).toBe('2026-11-21T12:00:00Z')
  })

  it('hides the banner with a short note when the save is already gone (409)', async () => {
    const s = setup(idle())
    await waitFor(() => expect(s.result.current.player.resumable).not.toBeNull())
    s.api.resumeSaved.mockRejectedValueOnce(new ApiError(409, 'nothing_saved', 'x'))
    await act(async () => void (await s.result.current.actions.resumeSaved(saved.savedAt)))
    expect(toast.message).toHaveBeenCalledWith('已儲存的佇列不見了')
    expect(toast.error).not.toHaveBeenCalled()
    expect(s.result.current.player.resumable).toBeNull()
  })

  it('keeps the banner and marks the viewer blocked when resuming is refused (403)', async () => {
    const s = setup(idle())
    await waitFor(() => expect(s.result.current.player.resumable).not.toBeNull())
    s.api.resumeSaved.mockRejectedValueOnce(new ApiError(403, 'blocked', '先加入語音頻道', 'join-voice'))
    await act(async () => void (await s.result.current.actions.resumeSaved(saved.savedAt)))
    expect(toast.error).toHaveBeenCalledWith('先加入語音頻道')
    expect(s.result.current.block).toBe('join-voice')
    expect(s.result.current.player.resumable).not.toBeNull()
  })

  it('discards the saved queue and hides the banner', async () => {
    const s = setup(idle())
    await waitFor(() => expect(s.result.current.player.resumable).not.toBeNull())
    await act(async () => void (await s.result.current.actions.discardSaved(saved.savedAt)))
    expect(s.api.discardSaved).toHaveBeenCalledWith('1')
    expect(s.result.current.player.resumable).toBeNull()
  })

  it('fetches history pages and replays an entry with a placement', async () => {
    const s = setup()
    await waitFor(() => expect(s.result.current.status).toBe('ready'))
    await s.result.current.actions.history('mine', 'h5')
    expect(s.api.history).toHaveBeenCalledWith('1', { scope: 'mine', before: 'h5', limit: 30 }, undefined)
    await act(async () => void (await s.result.current.actions.playHistory('h5', 'next')))
    expect(s.api.historyPlay).toHaveBeenCalledWith('1', 'h5', 'next')
  })
})

describe('DJ access', () => {
  it('is a DJ until told otherwise (an older server sends no dj field)', async () => {
    const s = setup(view())
    await waitFor(() => expect(s.result.current.status).toBe('ready'))
    expect(s.result.current.dj).toBe(true)
  })

  it('takes the initial dj flag from the snapshot', async () => {
    const s = setup(view({ dj: false }))
    await waitFor(() => expect(s.result.current.status).toBe('ready'))
    expect(s.result.current.dj).toBe(false)
  })

  it('follows live access pushes and state pushes, and ignores a push that carries no dj', async () => {
    const s = setup(view({ dj: true }))
    await waitFor(() => expect(s.result.current.status).toBe('ready'))
    act(() => s.handlers().onAccess({ block: null, dj: false }))
    expect(s.result.current.dj).toBe(false)
    act(() => s.handlers().onAccess({ block: 'join-voice' }))
    expect(s.result.current.dj).toBe(false)
    act(() => s.handlers().onState({ state: state(), block: null, dj: true, serverTime: 1 }))
    expect(s.result.current.dj).toBe(true)
    act(() => s.handlers().onState({ state: state(), block: null, serverTime: 2 }))
    expect(s.result.current.dj).toBe(true)
  })

  it('flips autoplay at once, follows the stream, and rolls back with a toast when refused', async () => {
    const s = setup(view({ state: state({ autoplay: false }) }))
    await waitFor(() => expect(s.result.current.status).toBe('ready'))
    await act(async () => void (await s.result.current.actions.setAutoplay(true)))
    expect(s.api.setAutoplay).toHaveBeenCalledWith('1', true)
    expect(s.result.current.player.autoplay).toBe(true)
    act(() => s.handlers().onState({ state: state({ autoplay: false }), serverTime: 1, block: null }))
    expect(s.result.current.player.autoplay).toBe(false)

    s.api.setAutoplay.mockRejectedValueOnce(new ApiError(403, 'dj_required', '只有 DJ 可以使用這個操作。'))
    await act(async () => void (await s.result.current.actions.setAutoplay(true)))
    expect(s.result.current.player.autoplay).toBe(false)
    expect(toast.error).toHaveBeenCalledWith('只有 DJ 可以使用這個操作。')
  })

  it('switches the radio at once, and goes back to the station on air with a toast when refused', async () => {
    const s = setup(view({ state: state({ radio: { stationId: 'lofi' } }) }))
    await waitFor(() => expect(s.result.current.status).toBe('ready'))
    await act(async () => void (await s.result.current.actions.setRadio('jazz')))
    expect(s.api.startRadio).toHaveBeenCalledWith('1', 'jazz')
    expect(s.result.current.player.radio).toEqual({ stationId: 'jazz' })

    s.api.startRadio.mockRejectedValueOnce(new ApiError(409, 'radio_unavailable', '這個電台還在準備中,請稍後再試。'))
    await act(async () => void (await s.result.current.actions.setRadio('anime')))
    expect(s.result.current.player.radio).toEqual({ stationId: 'jazz' })
    expect(toast.error).toHaveBeenCalledWith('這個電台還在準備中,請稍後再試。')

    await act(async () => void (await s.result.current.actions.setRadio(null)))
    expect(s.api.stopRadio).toHaveBeenCalledWith('1')
    expect(s.result.current.player.radio).toBeNull()
  })

  it('locks the viewer out and toasts the server message when an action is refused with dj_required (a race with DJ mode being switched on)', async () => {
    const s = setup(view({ block: null, dj: true }))
    await waitFor(() => expect(s.result.current.status).toBe('ready'))
    s.api.shuffle.mockRejectedValueOnce(new ApiError(403, 'dj_required', '只有 DJ 可以使用這個操作。'))
    await act(() => s.result.current.actions.shuffle())
    expect(toast.error).toHaveBeenCalledWith('只有 DJ 可以使用這個操作。')
    expect(s.result.current.dj).toBe(false)
    expect(s.result.current.block).toBeNull() // not a voice-channel problem
  })
})

describe('favorites', () => {
  it('queues favorites via api.favoritesPlay and passes errors cleanly', async () => {
    const s = setup()
    await waitFor(() => expect(s.result.current.status).toBe('ready'))
    let result: unknown
    await act(async () => void (result = await s.result.current.actions.playFavorites({ shuffle: true })))
    expect(s.api.favoritesPlay).toHaveBeenCalledWith('1', { shuffle: true })
    expect(result).toEqual({ track: track('9'), position: 0, added: 3, skipped: 0, playlistTitle: '喜歡的歌曲' })
  })
})

describe('music quiz', () => {
  const quiz = (over: Partial<QuizState> = {}): QuizState => ({
    id: 'q',
    phase: 'guessing',
    hostId: '1',
    settings: { rounds: 10, answerSeconds: 15, mode: 'mixed' },
    sourceLabel: 'Mix',
    total: 10,
    ready: 10,
    canStart: true,
    round: 2,
    countdownEndsAt: null,
    question: { choices: [], startedAt: 1, endsAt: 2, answered: 0, eligible: 1 },
    reveal: null,
    results: null,
    players: [],
    ...over,
  })

  it("syncs the game (and the viewer's answer) when the stream opens, then follows the quiz events and the server clock", async () => {
    const s = setup()
    s.api.quiz.mockResolvedValueOnce({ quiz: quiz(), myAnswer: 3, serverTime: 1_000_500 })
    await waitFor(() => expect(s.result.current.status).toBe('ready'))
    act(() => s.handlers().onOpen())
    await waitFor(() => expect(s.result.current.quiz?.round).toBe(2))
    expect(s.result.current.myQuizAnswer).toBe(3)
    expect(s.result.current.serverOffset).toBe(500)

    act(() => s.handlers().onQuiz!({ quiz: quiz({ round: 3 }), serverTime: 999_000 }))
    expect(s.result.current.quiz?.round).toBe(3)
    expect(s.result.current.myQuizAnswer).toBeNull() // that answer was for round 2
    expect(s.result.current.serverOffset).toBe(-1_000)
    act(() => s.handlers().onQuiz!({ quiz: null, serverTime: 999_000 }))
    expect(s.result.current.quiz).toBeNull()
  })

  it('shows an answer at once and takes it back when the server refuses it', async () => {
    const s = setup()
    await waitFor(() => expect(s.result.current.status).toBe('ready'))
    act(() => s.handlers().onQuiz!({ quiz: quiz(), serverTime: 1_000_000 }))
    let pending!: Promise<unknown>
    s.api.answerQuiz.mockImplementationOnce(() => new Promise((_, reject) => setTimeout(() => reject(new ApiError(409, 'quiz_wrong_phase', 'too late')), 0)))
    act(() => {
      pending = s.result.current.actions.answerQuiz(2, 1)
    })
    expect(s.result.current.myQuizAnswer).toBe(1)
    await act(() => pending)
    expect(s.result.current.myQuizAnswer).toBeNull()
    expect(toast.error).toHaveBeenCalledWith('too late')

    await act(() => s.result.current.actions.answerQuiz(2, 0))
    expect(s.api.answerQuiz).toHaveBeenLastCalledWith('1', 2, 0)
    expect(s.result.current.myQuizAnswer).toBe(0)
  })

  it("reopens the stream when a round's result is late (once per round), and re-syncs the game", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      const s = setup()
      await waitFor(() => expect(s.result.current.status).toBe('ready'))
      act(() => s.handlers().onQuiz!({ quiz: quiz({ question: { choices: [], startedAt: 1_000_000, endsAt: 1_001_000, answered: 0, eligible: 1 } }), serverTime: 1_000_000 }))

      s.advance(1000 + QUIZ_STALE_GRACE_MS - 100)
      act(() => s.handlers().onAlive!()) // pings still arrive: only the missing result can trigger it
      act(() => void vi.advanceTimersByTime(1000))
      expect(s.connect).toHaveBeenCalledTimes(1)

      s.advance(200)
      act(() => s.handlers().onAlive!())
      act(() => void vi.advanceTimersByTime(1000))
      expect(s.stop).toHaveBeenCalledTimes(1)
      expect(s.connect).toHaveBeenCalledTimes(2)
      expect(s.result.current.connection).toBe('reconnecting')

      s.api.quiz.mockResolvedValueOnce({ quiz: quiz({ question: { choices: [], startedAt: 1_000_000, endsAt: 1_001_000, answered: 0, eligible: 1 } }), myAnswer: null, serverTime: 1_010_000 })
      await act(async () => s.handlers().onOpen())
      expect(s.api.quiz).toHaveBeenCalledTimes(1) // the reopened stream re-syncs the game
      expect(s.result.current.connection).toBe('connected')

      s.advance(5000) // the server still has the round open (it is slow): no reconnect loop
      act(() => s.handlers().onAlive!())
      act(() => void vi.advanceTimersByTime(1000))
      expect(s.connect).toHaveBeenCalledTimes(2) // not again for the same round
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('stale stream watchdog', () => {
  it('reopens a stream that stopped delivering, and a ping or any event keeps it alive', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      const s = setup()
      await waitFor(() => expect(s.result.current.status).toBe('ready'))

      s.advance(STALE_AFTER_MS - 1000)
      act(() => s.handlers().onAlive!())
      s.advance(STALE_AFTER_MS - 1000)
      act(() => void vi.advanceTimersByTime(1000))
      expect(s.connect).toHaveBeenCalledTimes(1)

      s.advance(2000)
      act(() => void vi.advanceTimersByTime(1000))
      expect(s.stop).toHaveBeenCalledTimes(1)
      expect(s.connect).toHaveBeenCalledTimes(2)
      expect(s.result.current.connection).toBe('reconnecting')
    } finally {
      vi.useRealTimers()
    }
  })

  it('checks right away when the page comes back to the front', async () => {
    const s = setup()
    await waitFor(() => expect(s.result.current.status).toBe('ready'))
    s.advance(STALE_ON_VISIBLE_MS - 1000)
    act(() => void document.dispatchEvent(new Event('visibilitychange')))
    expect(s.connect).toHaveBeenCalledTimes(1)

    s.advance(2000)
    act(() => void document.dispatchEvent(new Event('visibilitychange')))
    expect(s.connect).toHaveBeenCalledTimes(2)
  })

  it('stops watching once the hook unmounts', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      const s = setup()
      await waitFor(() => expect(s.result.current.status).toBe('ready'))
      s.unmount()
      s.advance(STALE_AFTER_MS * 2)
      act(() => void vi.advanceTimersByTime(2000))
      act(() => void document.dispatchEvent(new Event('visibilitychange')))
      expect(s.connect).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })
})
