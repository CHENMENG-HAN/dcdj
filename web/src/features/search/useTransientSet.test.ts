import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ADDED_MARK_MS, useTransientSet } from './useTransientSet.ts'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('useTransientSet', () => {
  it('keeps an id for 3 seconds, then drops it', () => {
    const { result } = renderHook(() => useTransientSet())
    act(() => result.current.mark('a'))
    expect(result.current.ids.has('a')).toBe(true)
    act(() => void vi.advanceTimersByTime(ADDED_MARK_MS - 1))
    expect(result.current.ids.has('a')).toBe(true)
    act(() => void vi.advanceTimersByTime(1))
    expect(result.current.ids.has('a')).toBe(false)
  })

  it('times ids independently, and marking again restarts the clock', () => {
    const { result } = renderHook(() => useTransientSet())
    act(() => result.current.mark('a'))
    act(() => void vi.advanceTimersByTime(2000))
    act(() => result.current.mark('b'))
    act(() => result.current.mark('a'))
    act(() => void vi.advanceTimersByTime(2000))
    expect([...result.current.ids].sort()).toEqual(['a', 'b'])
    act(() => void vi.advanceTimersByTime(1000))
    expect(result.current.ids.size).toBe(0)
  })

  it('stops its timers on unmount', () => {
    const { result, unmount } = renderHook(() => useTransientSet())
    act(() => result.current.mark('a'))
    unmount()
    expect(vi.getTimerCount()).toBe(0)
  })
})
