import { act, renderHook, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/api/client.ts'
import { useRemote } from './useRemote.ts'

describe('useRemote', () => {
  it('loads once, then refreshes silently on focus and when the refresh key changes to a new value', async () => {
    const load = vi.fn(async () => 'a')
    const { result, rerender } = renderHook(({ k }: { k: string | null }) => useRemote(load, 'key', k), { initialProps: { k: 'x' as string | null } })
    expect(result.current.status).toBe('loading')
    await waitFor(() => expect(result.current.status).toBe('ready'))
    expect(result.current.data).toBe('a')

    load.mockResolvedValueOnce('b')
    act(() => void window.dispatchEvent(new Event('focus')))
    await waitFor(() => expect(result.current.data).toBe('b'))
    expect(result.current.status).toBe('ready') // never back to loading

    load.mockResolvedValueOnce('c')
    rerender({ k: 'y' })
    await waitFor(() => expect(result.current.data).toBe('c'))
    const calls = load.mock.calls.length
    rerender({ k: null }) // nothing playing: no fetch
    expect(load).toHaveBeenCalledTimes(calls)
  })

  it('keeps the data when a silent refresh fails, but shows a failed first load', async () => {
    const load = vi.fn<() => Promise<string>>().mockRejectedValueOnce(new ApiError(503, 'failed', '暫時無法使用')).mockResolvedValueOnce('a')
    const { result } = renderHook(() => useRemote(load, 'key'))
    await waitFor(() => expect(result.current.status).toBe('error'))
    expect(result.current.error).toBe('暫時無法使用')
    act(() => result.current.reload())
    expect(result.current.status).toBe('loading')
    await waitFor(() => expect(result.current.status).toBe('ready'))

    load.mockRejectedValueOnce(new ApiError(503, 'failed', 'x'))
    act(() => void window.dispatchEvent(new Event('focus')))
    await waitFor(() => expect(load).toHaveBeenCalledTimes(3))
    expect(result.current).toMatchObject({ status: 'ready', data: 'a' })
  })

  it('reports a 404 as its own state, also on a silent refresh', async () => {
    const load = vi.fn<() => Promise<string>>().mockResolvedValueOnce('a').mockRejectedValueOnce(new ApiError(404, 'not_found', 'x'))
    const { result } = renderHook(() => useRemote(load, 'key'))
    await waitFor(() => expect(result.current.status).toBe('ready'))
    act(() => void window.dispatchEvent(new Event('focus')))
    await waitFor(() => expect(result.current.status).toBe('not-found'))
  })

  it('starts over for a different key and drops an answer that belongs to the old one', async () => {
    let finishOld: (v: string) => void = () => {}
    const load = vi.fn((_signal: AbortSignal) => new Promise<string>((resolve) => (finishOld = resolve)))
    const { result, rerender } = renderHook(({ key }: { key: string }) => useRemote(load, key), { initialProps: { key: 'one' } })
    const oldFinish = finishOld
    load.mockImplementationOnce(async () => 'two-data')
    rerender({ key: 'two' })
    expect(result.current.status).toBe('loading')
    await waitFor(() => expect(result.current.data).toBe('two-data'))
    act(() => oldFinish('one-data'))
    expect(result.current.data).toBe('two-data')
  })
})
