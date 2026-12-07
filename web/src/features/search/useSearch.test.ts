import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/api/client.ts'
import type { SearchResult } from '@/types.ts'
import { createSearchCache, CACHE_TTL_MS } from './searchCache.ts'
import { DEBOUNCE_MS, isSearchable, useSearch } from './useSearch.ts'

const hit = (n: number): SearchResult => ({ id: `r${n}`, title: `Result ${n}`, url: `https://example.test/${n}`, durationMs: 1000, channel: 'Ch' })

interface Call {
  query: string
  signal: AbortSignal
  resolve: (r: SearchResult[]) => void
  reject: (e: unknown) => void
}

function setup() {
  const calls: Call[] = []
  const search = vi.fn(
    (query: string, signal: AbortSignal) =>
      new Promise<SearchResult[]>((resolve, reject) => {
        calls.push({ query, signal, resolve, reject })
        signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
      }),
  )
  const onResults = vi.fn()
  const cache = createSearchCache()
  const hook = renderHook(() => useSearch({ search, cache, onResults }))
  return { ...hook, search, calls, onResults, cache }
}

const flush = () => act(async () => void (await Promise.resolve()))

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('isSearchable', () => {
  it('needs two characters after trimming, and is not a link', () => {
    expect(isSearchable('a')).toBe(false)
    expect(isSearchable('  a ')).toBe(false)
    expect(isSearchable('ab')).toBe(true)
    expect(isSearchable('歌')).toBe(false)
    expect(isSearchable('祈り')).toBe(true)
    expect(isSearchable('https://youtu.be/testvideo01')).toBe(false)
  })
})

describe('debounce', () => {
  it('waits 400ms after the last keystroke, then searches the trimmed text once', async () => {
    const s = setup()
    act(() => s.result.current.setText('lo'))
    act(() => void vi.advanceTimersByTime(DEBOUNCE_MS - 1))
    act(() => s.result.current.setText('lofi '))
    act(() => void vi.advanceTimersByTime(DEBOUNCE_MS - 1))
    expect(s.search).not.toHaveBeenCalled()
    act(() => void vi.advanceTimersByTime(1))
    expect(s.search).toHaveBeenCalledTimes(1)
    expect(s.search).toHaveBeenCalledWith('lofi', expect.any(AbortSignal))
    expect(s.result.current.state).toEqual({ status: 'loading', query: 'lofi' })
  })

  it('does not search fewer than 2 trimmed characters, and goes back to idle', async () => {
    const s = setup()
    act(() => s.result.current.setText(' a '))
    act(() => void vi.advanceTimersByTime(DEBOUNCE_MS * 2))
    expect(s.search).not.toHaveBeenCalled()
    expect(s.result.current.state).toEqual({ status: 'idle' })
  })

  it('does not search a link', () => {
    const s = setup()
    act(() => s.result.current.setText('https://youtu.be/testvideo01'))
    act(() => void vi.advanceTimersByTime(DEBOUNCE_MS * 2))
    expect(s.search).not.toHaveBeenCalled()
    expect(s.result.current.state).toEqual({ status: 'idle' })
    expect(s.result.current.stale).toBe(false)
  })

  it('Enter (submit) searches at once and cancels the pending debounce', () => {
    const s = setup()
    act(() => s.result.current.setText('lofi'))
    expect(s.result.current.stale).toBe(true)
    act(() => s.result.current.submit())
    expect(s.search).toHaveBeenCalledTimes(1)
    act(() => void vi.advanceTimersByTime(DEBOUNCE_MS * 2))
    expect(s.search).toHaveBeenCalledTimes(1)
  })

  it('does not restart a request that is already fetching the same query', () => {
    const s = setup()
    act(() => s.result.current.submit('lofi'))
    act(() => s.result.current.submit())
    expect(s.search).toHaveBeenCalledTimes(1)
  })

  it('defers while composing, and searches once the composed text is committed', () => {
    const s = setup()
    act(() => s.result.current.setText('ni', { defer: true }))
    act(() => void vi.advanceTimersByTime(DEBOUNCE_MS * 2))
    expect(s.search).not.toHaveBeenCalled()
    act(() => s.result.current.setText('你好'))
    act(() => void vi.advanceTimersByTime(DEBOUNCE_MS))
    expect(s.search).toHaveBeenCalledWith('你好', expect.any(AbortSignal))
  })
})

describe('results and abort', () => {
  it('shows the results, remembers the query and reports it', async () => {
    const s = setup()
    act(() => s.result.current.submit('lofi'))
    await act(async () => s.calls[0]!.resolve([hit(1), hit(2)]))
    expect(s.result.current.state).toMatchObject({ status: 'ready', query: 'lofi' })
    expect((s.result.current.state as { results: SearchResult[] }).results).toHaveLength(2)
    expect(s.onResults).toHaveBeenCalledWith('lofi')
    expect(s.result.current.stale).toBe(false)
  })

  it('aborts the previous request when a new one starts, and never shows that as an error', async () => {
    const s = setup()
    act(() => s.result.current.submit('lofi'))
    const first = s.calls[0]!
    act(() => s.result.current.submit('jazz'))
    expect(first.signal.aborted).toBe(true)
    await flush()
    expect(s.result.current.state).toEqual({ status: 'loading', query: 'jazz' })
    await act(async () => s.calls[1]!.resolve([hit(9)]))
    expect(s.result.current.state).toMatchObject({ status: 'ready', query: 'jazz' })
  })

  it('ignores an answer that arrives after it was superseded (no out-of-order results)', async () => {
    const s = setup()
    act(() => s.result.current.submit('lofi'))
    const first = s.calls[0]!
    act(() => s.result.current.submit('jazz'))
    await act(async () => s.calls[1]!.resolve([hit(2)]))
    await act(async () => first.resolve([hit(1)]))
    expect(s.result.current.state).toMatchObject({ status: 'ready', query: 'jazz' })
    expect(s.onResults).toHaveBeenCalledTimes(1)
  })

  it('aborts and goes idle when the input is cleared mid-request', async () => {
    const s = setup()
    act(() => s.result.current.submit('lofi'))
    act(() => s.result.current.setText(''))
    expect(s.calls[0]!.signal.aborted).toBe(true)
    await flush()
    expect(s.result.current.state).toEqual({ status: 'idle' })
  })

  it('aborts the request when it unmounts', () => {
    const s = setup()
    act(() => s.result.current.submit('lofi'))
    s.unmount()
    expect(s.calls[0]!.signal.aborted).toBe(true)
  })

  it('shows other failures with their message, and retries on submit', async () => {
    const s = setup()
    act(() => s.result.current.submit('lofi'))
    await act(async () => s.calls[0]!.reject(new ApiError(502, 'failed', '搜尋服務暫時無法使用。')))
    expect(s.result.current.state).toEqual({ status: 'error', query: 'lofi', message: '搜尋服務暫時無法使用。' })
    act(() => s.result.current.submit())
    expect(s.search).toHaveBeenCalledTimes(2)
    expect(s.result.current.state).toEqual({ status: 'loading', query: 'lofi' })
  })
})

describe('cache', () => {
  it('serves a repeated query (any case or padding) without a request, reporting it again', async () => {
    const s = setup()
    act(() => s.result.current.submit('Lofi'))
    await act(async () => s.calls[0]!.resolve([hit(1)]))
    act(() => s.result.current.setText('jazz'))
    act(() => s.result.current.setText(' lofi '))
    // cached: no debounce wait, no new request
    expect(s.result.current.state).toMatchObject({ status: 'ready', query: 'lofi' })
    expect(s.search).toHaveBeenCalledTimes(1)
    expect(s.onResults).toHaveBeenCalledTimes(2)
  })

  it('returns the very same results array, so selection state can tell nothing changed', async () => {
    const s = setup()
    act(() => s.result.current.submit('lofi'))
    await act(async () => s.calls[0]!.resolve([hit(1)]))
    const first = (s.result.current.state as { results: SearchResult[] }).results
    act(() => s.result.current.submit('lofi '))
    expect((s.result.current.state as { results: SearchResult[] }).results).toBe(first)
  })

  it('asks again after 5 minutes', async () => {
    const s = setup()
    act(() => s.result.current.submit('lofi'))
    await act(async () => s.calls[0]!.resolve([hit(1)]))
    act(() => void vi.advanceTimersByTime(CACHE_TTL_MS + 1))
    act(() => s.result.current.submit('lofi'))
    expect(s.search).toHaveBeenCalledTimes(2)
  })
})

describe('429', () => {
  const limited = (sec?: number) => new ApiError(429, 'rate_limited', '操作太頻繁，請稍後再試。', undefined, sec)

  it('counts down from Retry-After, without any toast, then searches again by itself', async () => {
    const s = setup()
    act(() => s.result.current.submit('lofi'))
    await act(async () => s.calls[0]!.reject(limited(3)))
    expect(s.result.current.state).toMatchObject({ status: 'rate-limited', query: 'lofi' })
    expect(s.result.current.secondsLeft).toBe(3)
    act(() => void vi.advanceTimersByTime(1000))
    expect(s.result.current.secondsLeft).toBe(2)
    act(() => void vi.advanceTimersByTime(1000))
    expect(s.result.current.secondsLeft).toBe(1)
    expect(s.search).toHaveBeenCalledTimes(1)
    act(() => void vi.advanceTimersByTime(1000))
    expect(s.search).toHaveBeenCalledTimes(2)
    expect(s.result.current.state).toEqual({ status: 'loading', query: 'lofi' })
    await act(async () => s.calls[1]!.resolve([hit(1)]))
    expect(s.result.current.state).toMatchObject({ status: 'ready', query: 'lofi' })
  })

  it('does not send new queries while waiting, and runs the latest text when the wait is over', async () => {
    const s = setup()
    act(() => s.result.current.submit('lofi'))
    await act(async () => s.calls[0]!.reject(limited(2)))
    act(() => s.result.current.setText('jazz'))
    act(() => void vi.advanceTimersByTime(DEBOUNCE_MS))
    expect(s.search).toHaveBeenCalledTimes(1)
    expect(s.result.current.state).toMatchObject({ status: 'rate-limited', query: 'jazz' })
    act(() => void vi.advanceTimersByTime(2000))
    expect(s.search).toHaveBeenCalledTimes(2)
    expect(s.search).toHaveBeenLastCalledWith('jazz', expect.any(AbortSignal))
  })

  it('falls back to a default wait without Retry-After, and goes idle if the input was cleared meanwhile', async () => {
    const s = setup()
    act(() => s.result.current.submit('lofi'))
    await act(async () => s.calls[0]!.reject(limited()))
    expect(s.result.current.secondsLeft).toBe(10)
    act(() => s.result.current.setText(''))
    act(() => void vi.advanceTimersByTime(10_000))
    expect(s.search).toHaveBeenCalledTimes(1)
    expect(s.result.current.state).toEqual({ status: 'idle' })
  })
})
