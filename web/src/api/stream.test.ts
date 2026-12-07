import { describe, expect, it, vi } from 'vitest'
import { connectStream, READY_CLOSED, type EventSourceLike, type StreamHandlers } from './stream.ts'

class FakeSource implements EventSourceLike {
  readyState = 1
  onopen: ((ev: Event) => void) | null = null
  onerror: ((ev: Event) => void) | null = null
  closed = false
  private listeners = new Map<string, (ev: MessageEvent) => void>()
  readonly url: string
  constructor(url: string) {
    this.url = url
  }
  addEventListener(type: string, listener: (ev: MessageEvent) => void) {
    this.listeners.set(type, listener)
  }
  close() {
    this.closed = true
  }
  emit(type: string, data: string) {
    this.listeners.get(type)?.({ data } as MessageEvent)
  }
}

function setup() {
  const handlers: StreamHandlers = { onState: vi.fn(), onTick: vi.fn(), onAccess: vi.fn(), onListeners: vi.fn(), onActivity: vi.fn(), onNotice: vi.fn(), onOpen: vi.fn(), onReconnecting: vi.fn(), onClosed: vi.fn() }
  let source!: FakeSource
  const stop = connectStream('123', handlers, (url) => (source = new FakeSource(url)))
  return { handlers, source, stop }
}

describe('connectStream', () => {
  it('connects to the guild endpoint', () => {
    expect(setup().source.url).toBe('/api/g/123/events')
  })

  it('routes state, tick, listeners, activity and notice events to their handlers', () => {
    const { handlers, source } = setup()
    const activity = { id: 'a1', kind: 'join', actor: { id: 'u2', name: 'Aiko' }, at: '2026-11-24T06:00:00.000Z' }
    source.emit('state', JSON.stringify({ state: { volume: 100 }, block: null, serverTime: 1 }))
    source.emit('tick', JSON.stringify({ positionMs: 5, paused: false, serverTime: 2 }))
    source.emit('access', JSON.stringify({ block: 'other-channel' }))
    source.emit('listeners', JSON.stringify({ listeners: [{ id: 'u1', name: 'Mei', dj: false, inWeb: true }], voiceChannelName: 'Music Lounge' }))
    source.emit('activity', JSON.stringify({ activity }))
    source.emit('notice', JSON.stringify({ kind: 'trackError', title: 'Broken' }))
    expect(handlers.onState).toHaveBeenCalledWith({ state: { volume: 100 }, block: null, serverTime: 1 })
    expect(handlers.onTick).toHaveBeenCalledWith({ positionMs: 5, paused: false, serverTime: 2 })
    expect(handlers.onAccess).toHaveBeenCalledWith({ block: 'other-channel' })
    expect(handlers.onListeners).toHaveBeenCalledWith({ listeners: [{ id: 'u1', name: 'Mei', dj: false, inWeb: true }], voiceChannelName: 'Music Lounge' })
    expect(handlers.onActivity).toHaveBeenCalledWith({ activity })
    expect(handlers.onNotice).toHaveBeenCalledWith({ kind: 'trackError', title: 'Broken' })
  })

  it('ignores malformed events instead of breaking the stream', () => {
    const { handlers, source } = setup()
    expect(() => source.emit('state', '{not json')).not.toThrow()
    expect(handlers.onState).not.toHaveBeenCalled()
    source.emit('state', JSON.stringify({ state: {}, block: null, serverTime: 3 }))
    expect(handlers.onState).toHaveBeenCalledTimes(1)
  })

  it('reports the stream alive on open, on a ping and on any other event (even a malformed one)', () => {
    const { handlers, source } = setup()
    const onAlive = vi.fn()
    handlers.onAlive = onAlive
    source.onopen?.(new Event('open'))
    source.emit('ping', '{}')
    source.emit('state', '{not json')
    expect(onAlive).toHaveBeenCalledTimes(3)
    expect(handlers.onState).not.toHaveBeenCalled()
  })

  it('reports open, reconnecting and permanently closed', () => {
    const { handlers, source } = setup()
    source.onopen?.(new Event('open'))
    expect(handlers.onOpen).toHaveBeenCalled()

    source.readyState = 0 // CONNECTING: the browser is retrying
    source.onerror?.(new Event('error'))
    expect(handlers.onReconnecting).toHaveBeenCalledTimes(1)
    expect(handlers.onClosed).not.toHaveBeenCalled()

    source.readyState = READY_CLOSED
    source.onerror?.(new Event('error'))
    expect(handlers.onClosed).toHaveBeenCalledTimes(1)
  })

  it('closes the connection when asked', () => {
    const { source, stop } = setup()
    stop()
    expect(source.closed).toBe(true)
  })
})
